package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import jakarta.servlet.http.Cookie;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = {"stockflow.email.local-capture=true",
        "stockflow.security.browser-origin=https://localhost:5173"})
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class PasswordRecoveryIntegrationTests {
    private static final String BROWSER = "/api/v1/auth/browser";
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JsonMapper json;
    @Autowired PasswordEncoder passwords;
    private Cookie csrf;

    @BeforeEach void setup() throws Exception {
        jdbc.update("delete from recovery_budget_event");
        var response = mvc.perform(get(BROWSER + "/csrf").header("Sec-Fetch-Site", "same-origin"))
                .andExpect(status().isOk()).andReturn().getResponse();
        String token = json.readTree(response.getContentAsString()).path("data").path("csrfToken").asText();
        csrf = new Cookie("__Secure-StockFlowCSRF", token);
    }

    @Test void expiryReuseAndTargetOnlyRevocation() throws Exception {
        var target = account();
        var other = account();
        String first = login(target, target.password());
        String second = login(target, target.password());
        String unrelated = login(other, other.password());
        request(target.address());
        String code = code(target);
        jdbc.update("update password_recovery set code_expires_at=now()-interval '1 second' where user_id=?", target.id());
        check(target, code).andExpect(status().isBadRequest());
        cooldown(target);
        request(target.address());
        String expiredGrant = grant(target);
        jdbc.update("update password_recovery set grant_expires_at=now()-interval '1 second' where user_id=?", target.id());
        String next = UUID.randomUUID().toString();
        reset(expiredGrant, next).andExpect(status().isBadRequest());
        cooldown(target);
        request(target.address());
        code = code(target);
        String grant = grant(target);
        check(target, code).andExpect(status().isBadRequest());
        reset(grant, "too short").andExpect(status().isBadRequest());
        access(first).andExpect(status().isOk());
        access(second).andExpect(status().isOk());
        reset(grant, next).andExpect(status().isOk()).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.data.accessToken").doesNotExist());
        reset(grant, UUID.randomUUID().toString()).andExpect(status().isBadRequest());
        access(first).andExpect(status().isUnauthorized());
        access(second).andExpect(status().isUnauthorized());
        access(unrelated).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select count(*) from refresh_tokens where user_id=? and revoked_at is null",
                Integer.class, target.id())).isZero();
        login(target, next);
    }

    @Test void resendCooldownAndFailureBudgetAcrossResends() throws Exception {
        var target = account();
        request(target.address());
        String original = code(target);
        request(target.address());
        assertThat(code(target).equals(original)).isTrue();

        for (int i = 0; i < 5; i++) check(target, wrong(original)).andExpect(status().isBadRequest());
        check(target, original).andExpect(status().isBadRequest());
        cooldown(target);
        request(target.address());
        String latest = code(target);
        assertThat(latest.equals(original)).isFalse();
        check(target, original).andExpect(status().isBadRequest());
        for (int i = 0; i < 3; i++) check(target, wrong(latest)).andExpect(status().isBadRequest());
        // First generation contributed six failed checks. This generation contributes four.
        check(target, latest).andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("select failed_attempts from password_recovery where user_id=?",
                Integer.class, target.id())).isEqualTo(4);
        cooldown(target);
        request(target.address().toUpperCase(java.util.Locale.ROOT));
        assertThat(code(target).equals(latest)).isTrue();
        login(target, target.password());
    }

    @Test void captureFailureRollsBackProofAndKeepsGenericResponseAndLogin() throws Exception {
        var target = account();
        request(target.address());
        String previous = code(target);
        cooldown(target);
        String unknown = request("unknown@example.invalid");
        jdbc.execute("""
            create function fail_recovery_test_capture() returns trigger language plpgsql as $$
            begin
                raise exception 'Synthetic capture unavailable';
            end;
            $$
            """);
        jdbc.execute("""
            create trigger fail_recovery_test_capture before insert on local_mail_capture
            for each statement execute function fail_recovery_test_capture()
            """);
        try {
            String failed = request(target.address());
            assertThat(failed).isEqualTo(unknown);
            assertThat(jdbc.queryForObject("select count(*) from password_recovery where user_id=?", Integer.class,
                    target.id())).isZero();
            assertThat(jdbc.queryForObject("select count(*) from recovery_budget_event where account_id=? and kind='request'",
                    Integer.class, target.id())).isEqualTo(2);
            check(target, previous).andExpect(status().isBadRequest());
            login(target, target.password());
        } finally {
            jdbc.execute("drop trigger fail_recovery_test_capture on local_mail_capture");
            jdbc.execute("drop function fail_recovery_test_capture()");
        }
    }

    @Test void instanceAndIpLimitsRejectBeforeIssuingProof() throws Exception {
        var target = account();
        jdbc.update("""
            insert into recovery_budget_event(kind,remote_key,occurred_at)
            select 'request','127.0.0.1',now() from generate_series(1,10)
            """);
        request(target.address());
        assertNoChallenge(target);
        jdbc.update("delete from recovery_budget_event");
        jdbc.update("""
            insert into recovery_budget_event(kind,remote_key,occurred_at)
            select 'request','192.0.2.1',now() from generate_series(1,100)
            """);
        request(target.address());
        assertNoChallenge(target);
        jdbc.update("update recovery_budget_event set occurred_at=now()-interval '16 minutes'");
        request(target.address());
        String code = code(target);
        jdbc.update("""
            insert into recovery_budget_event(kind,remote_key,occurred_at)
            select 'failure','127.0.0.1',now() from generate_series(1,30)
            """);
        check(target, code).andExpect(status().isBadRequest());
        jdbc.update("delete from recovery_budget_event where kind='failure'");
        jdbc.update("""
            insert into recovery_budget_event(kind,remote_key,occurred_at)
            select 'check','192.0.2.1',now() from generate_series(1,300)
            """);
        check(target, code).andExpect(status().isBadRequest());
        login(target, target.password());
    }

    private void assertNoChallenge(Account account) {
        assertThat(jdbc.queryForObject("select count(*) from password_recovery where user_id=?",
                Integer.class, account.id())).isZero();
    }
    private Account account() {
        String username = "recovery-" + UUID.randomUUID();
        String password = UUID.randomUUID().toString();
        String address = username + "@example.invalid";
        long id = jdbc.queryForObject("insert into users(username,password_hash) values (?,?) returning id",
                Long.class, username, passwords.encode(password));
        jdbc.update("insert into account_email(user_id,verified_address) values (?,?)", id, address);
        return new Account(id, username, address, password);
    }
    private String login(Account account, String password) throws Exception {
        var response = mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                .with(r -> { r.setRemoteAddr("192.0.2." + Math.floorMod(account.id(), 200)); return r; })
                .content(json.writeValueAsBytes(Map.of("username", account.username(), "password", password))))
                .andExpect(status().isOk()).andReturn().getResponse();
        return json.readTree(response.getContentAsString()).path("data").path("accessToken").asText();
    }
    private ResultActions access(String token) throws Exception {
        return mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token));
    }
    private String request(String address) throws Exception {
        var response = send("request", Map.of("address", address, "language", "en"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data").doesNotExist()).andReturn().getResponse();
        return json.readTree(response.getContentAsString()).path("message").asText();
    }
    private ResultActions check(Account account, String code) throws Exception {
        return send("check", Map.of("address", account.address(), "code", code));
    }
    private ResultActions reset(String grant, String password) throws Exception {
        return send("reset", Map.of("grant", grant, "password", password));
    }
    private String grant(Account account) throws Exception {
        var response = check(account, code(account)).andExpect(status().isOk())
                .andExpect(header().doesNotExist("Set-Cookie")).andExpect(header().string("Cache-Control", "no-store"))
                .andReturn().getResponse();
        return json.readTree(response.getContentAsString()).path("data").path("grant").asText();
    }
    private ResultActions send(String route, Map<String, String> body) throws Exception {
        return mvc.perform(post(BROWSER + "/recovery/" + route).cookie(csrf)
                .header("Origin", "https://localhost:5173").header("Sec-Fetch-Site", "same-origin")
                .header("X-StockFlow-CSRF", csrf.getValue()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(body)));
    }
    private String code(Account account) {
        return jdbc.queryForObject("""
            select right(body,8) from local_mail_capture where user_id=? and purpose='PASSWORD_RECOVERY'
            """, String.class, account.id());
    }
    private void cooldown(Account account) {
        jdbc.update("update password_recovery set issued_at=now()-interval '61 seconds' where user_id=?", account.id());
    }
    private String wrong(String code) {
        return "00000000".equals(code) ? "11111111" : "00000000";
    }
    private record Account(long id, String username, String address, String password) {}
}
