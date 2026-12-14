package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import jakarta.servlet.http.Cookie;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = {"stockflow.security.browser-origin=https://localhost:5173", "stockflow.email.local-capture=true"})
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class MfaIntegrationTests {
    private static final String API = "/api/v1/auth";
    private static final String BROWSER = API + "/browser";
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired JsonMapper json;

    @DynamicPropertySource
    static void testKeys(DynamicPropertyRegistry props) throws Exception {
        Path dir = Files.createTempDirectory("stockflow-mfa-test");
        dir.toFile().deleteOnExit();
        for (String purpose : new String[] {"seed", "recovery"}) {
            Path file = dir.resolve(purpose);
            byte[] key = new byte[32];
            new SecureRandom().nextBytes(key);
            Files.writeString(file, Base64.getEncoder().encodeToString(key));
            file.toFile().deleteOnExit();
            props.add("stockflow.mfa." + purpose + "-key-file", file::toString);
        }
        props.add("stockflow.mfa.key-id", () -> "test-key");
    }

    @Test void enableAndDisableRejectEveryOldTargetTokenWithoutAffectingAnotherAccount() throws Exception {
        Account target = account();
        Account other = account();
        Cookie csrf = csrf();
        JsonNode first = data(login(target, null));
        JsonNode second = data(login(target, null));
        JsonNode unrelated = data(login(other, null));
        var enrolled = enable(target, first, csrf);
        rejects(first);
        rejects(second);
        accepts(unrelated);

        var challenge = data(login(target, null).andExpect(jsonPath("$.data.accessToken").doesNotExist())
                .andExpect(jsonPath("$.data.refreshToken").doesNotExist()));
        String pending = challenge.path("challenge").asText();
        verify(pending, enrolled.enrollmentCode(), null).andExpect(status().isUnauthorized());
        JsonNode live = data(verify(pending, enrolled.codes().get(0).asText(), null));
        verify(pending, enrolled.codes().get(1).asText(), null).andExpect(status().isUnauthorized());

        Cookie browser = csrf();
        var browserLogin = login(target, browser).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.data.accessToken").doesNotExist());
        String browserChallenge = data(browserLogin).path("challenge").asText();
        verify(browserChallenge, enrolled.codes().get(1).asText(), csrf()).andExpect(status().isUnauthorized());
        verify(browserChallenge, enrolled.codes().get(1).asText(), null).andExpect(status().isUnauthorized());
        var verifiedBrowser = verify(browserChallenge, enrolled.codes().get(1).asText(), browser)
                .andExpect(status().isOk()).andExpect(header().exists("Set-Cookie")).andReturn().getResponse();
        JsonNode browserSession = json.readTree(verifiedBrowser.getContentAsString()).path("data");
        Cookie browserRefresh = verifiedBrowser.getCookie("__Secure-StockFlowRefresh");
        assertThat(browserRefresh != null).isTrue();
        accepts(browserSession);

        String unfinished = data(login(target, null)).path("challenge").asText();
        disable(target, live, csrf, totp(enrolled.seed(), step() + 1)).andExpect(status().isOk());
        rejects(live);
        mvc.perform(get(API + "/me").header("Authorization", auth(browserSession))).andExpect(status().isUnauthorized());
        mvc.perform(post(BROWSER + "/refresh").cookie(browser, browserRefresh)
                .header("Origin", "https://localhost:5173").header("Sec-Fetch-Site", "same-origin")
                .header("X-StockFlow-CSRF", browser.getValue())).andExpect(status().isUnauthorized());
        verify(unfinished, enrolled.codes().get(2).asText(), null).andExpect(status().isUnauthorized());
        accepts(unrelated);
        data(send(post(API + "/refresh"), null, null,
                Map.of("refreshToken", unrelated.path("refreshToken").asText())));
        data(login(target, null).andExpect(jsonPath("$.data.accessToken").exists()));
        assertThat(jdbc.queryForObject("select count(*) from mfa_login_challenge where user_id=?",
                Integer.class, target.id())).isZero();
    }

    @Test void expiryAndAttemptLimitsPersistAndRecoveryCodeReplacementConsumesTotpStep() throws Exception {
        Account user = account();
        Cookie csrf = csrf();
        JsonNode original = data(login(user, null));
        String seed = start(user, original, csrf);
        jdbc.update("update mfa_pending_enrollment set expires_at=now()-interval '1 second' where user_id=?", user.id());
        confirm(original, csrf, totp(seed, step())).andExpect(status().isUnauthorized());
        String fresh = start(user, original, csrf);
        for (int n = 0; n < 5; n++) confirm(original, csrf, "invalid").andExpect(status().isUnauthorized());
        confirm(original, csrf, totp(fresh, step())).andExpect(status().isUnauthorized());
        assertThat(jdbc.queryForObject("select failed_attempts from mfa_pending_enrollment where user_id=?",
                Integer.class, user.id())).isEqualTo(5);
        // Advance the disposable budget window rather than changing runtime limits.
        jdbc.update("update mfa_budget_event set occurred_at=now()-interval '16 minutes' where user_id=?", user.id());
        var enrollment = enable(user, original, csrf);
        String expired = data(login(user, null)).path("challenge").asText();
        jdbc.update("update mfa_login_challenge set expires_at=now()-interval '1 second' where user_id=?", user.id());
        verify(expired, enrollment.codes().get(0).asText(), null).andExpect(status().isUnauthorized());
        String spent = data(login(user, null)).path("challenge").asText();
        for (int n = 0; n < 5; n++) verify(spent, "invalid", null).andExpect(status().isUnauthorized());
        verify(spent, enrollment.codes().get(0).asText(), null).andExpect(status().isUnauthorized());
        String usable = data(login(user, null)).path("challenge").asText();
        JsonNode active = data(verify(usable, enrollment.codes().get(0).asText(), null));
        String proof = totp(enrollment.seed(), step() + 1);
        var replacement = data(send(post(BROWSER + "/mfa/recovery-codes"), csrf, active,
                Map.of("password", user.password(), "code", proof))).path("codes");
        assertThat(replacement.size()).isEqualTo(10);
        disable(user, active, csrf, proof).andExpect(status().isUnauthorized());
        jdbc.update("update mfa_budget_event set occurred_at=now()-interval '16 minutes' where user_id=?", user.id());
        String challenge = data(login(user, null)).path("challenge").asText();
        verify(challenge, enrollment.codes().get(1).asText(), null).andExpect(status().isUnauthorized());
        data(verify(challenge, replacement.get(0).asText(), null));
    }

    @Test void captureOnlyPasswordResetPreservesEnrollmentAndUnusedRecoveryCodes() throws Exception {
        Account user = account();
        Cookie csrf = csrf();
        JsonNode original = data(login(user, null));
        var e = enable(user, original, csrf);
        String address = user.name() + "@example.invalid";
        jdbc.update("insert into account_email(user_id, verified_address) values (?,?)", user.id(), address);
        data(send(post(BROWSER + "/recovery/request"), csrf, null, Map.of("address", address)));
        String code = jdbc.queryForObject("""
                select right(body,8) from local_mail_capture where user_id=? and purpose='PASSWORD_RECOVERY'
                """, String.class, user.id());
        String grant = data(send(post(BROWSER + "/recovery/check"), csrf, null, Map.of("address", address, "code", code)))
                .path("grant").asText();
        String newPassword = UUID.randomUUID().toString();
        send(post(BROWSER + "/recovery/reset"), csrf, null, Map.of("grant", grant, "password", newPassword))
                .andExpect(status().isOk()).andExpect(header().doesNotExist("Set-Cookie"));
        data(login(new Account(user.id(), user.name(), newPassword), null)
                .andExpect(jsonPath("$.data.challenge").exists()).andExpect(jsonPath("$.data.accessToken").doesNotExist()));
        assertThat(jdbc.queryForObject("select count(*) from mfa_recovery_code where user_id=?", Integer.class, user.id()))
                .isEqualTo(e.codes().size());
    }

    private Account account() {
        String user = "mfa-" + UUID.randomUUID();
        String password = UUID.randomUUID().toString();
        return new Account(jdbc.queryForObject("insert into users(username,password_hash) values (?,?) returning id",
                Long.class, user, passwords.encode(password)), user, password);
    }

    private Cookie csrf() throws Exception {
        JsonNode body = data(mvc.perform(get(BROWSER + "/csrf").header("Sec-Fetch-Site", "same-origin")));
        return new Cookie("__Secure-StockFlowCSRF", body.path("csrfToken").asText());
    }

    private ResultActions login(Account a, Cookie csrf) throws Exception {
        return send(post((csrf == null ? API : BROWSER) + "/login"), csrf, null,
                Map.of("username", a.name(), "password", a.password()));
    }

    private ResultActions verify(String challenge, String proof, Cookie csrf) throws Exception {
        return send(post((csrf == null ? API : BROWSER) + "/mfa/verify"), csrf, null,
                Map.of("challenge", challenge, "proof", proof));
    }

    private String start(Account a, JsonNode session, Cookie csrf) throws Exception {
        return data(send(post(BROWSER + "/mfa/enroll"), csrf, session, Map.of("password", a.password())))
                .path("manualKey").asText();
    }

    private ResultActions confirm(JsonNode session, Cookie csrf, String code) throws Exception {
        return send(post(BROWSER + "/mfa/confirm"), csrf, session, Map.of("code", code));
    }

    private Enrolled enable(Account a, JsonNode session, Cookie csrf) throws Exception {
        String seed = start(a, session, csrf);
        String code = totp(seed, step() - 1);
        JsonNode codes = data(confirm(session, csrf, code)).path("codes");
        assertThat(codes.size()).isEqualTo(10);
        return new Enrolled(seed, code, codes);
    }

    private ResultActions disable(Account a, JsonNode session, Cookie csrf, String code) throws Exception {
        return send(post(BROWSER + "/mfa/disable"), csrf, session, Map.of("password", a.password(), "code", code));
    }

    private void accepts(JsonNode session) throws Exception {
        mvc.perform(get(API + "/me").header("Authorization", auth(session))).andExpect(status().isOk());
    }

    private void rejects(JsonNode session) throws Exception {
        mvc.perform(get(API + "/me").header("Authorization", auth(session))).andExpect(status().isUnauthorized());
        send(post(API + "/refresh"), null, null, Map.of("refreshToken", session.path("refreshToken").asText()))
                .andExpect(status().isUnauthorized());
    }

    private ResultActions send(MockHttpServletRequestBuilder request, Cookie csrf, JsonNode session, Object body) throws Exception {
        if (csrf != null) request.cookie(csrf).header("Origin", "https://localhost:5173")
                .header("Sec-Fetch-Site", "same-origin").header("X-StockFlow-CSRF", csrf.getValue());
        if (session != null) request.header("Authorization", auth(session));
        return mvc.perform(request.contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(body)));
    }

    private JsonNode data(ResultActions result) throws Exception {
        return json.readTree(result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }

    private String auth(JsonNode session) { return "Bearer " + session.path("accessToken").asText(); }

    private long step() {
        return jdbc.queryForObject("select floor(extract(epoch from clock_timestamp())/30)::bigint", Long.class);
    }

    private String totp(String seed, long step) throws Exception {
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        ByteBuffer key = ByteBuffer.allocate(seed.length()*5/8);
        int bits=0, buffer=0;
        for (char ch : seed.toCharArray()) {
            buffer=(buffer<<5)|alphabet.indexOf(ch);
            bits+=5;
            if (bits>=8) { bits-=8; key.put((byte)(buffer>>bits)); }
        }
        var mac=Mac.getInstance("HmacSHA1");
        mac.init(new SecretKeySpec(key.array(), "HmacSHA1"));
        byte[] digest=mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
        int offset=digest[digest.length-1]&15;
        return String.format(Locale.ROOT,"%06d",(ByteBuffer.wrap(digest,offset,4).getInt()&0x7fffffff)%1_000_000);
    }

    private record Account(long id, String name, String password) {}
    private record Enrolled(String seed, String enrollmentCode, JsonNode codes) {}
}
