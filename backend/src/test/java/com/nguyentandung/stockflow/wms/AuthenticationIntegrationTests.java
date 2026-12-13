package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.http.Cookie;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = "stockflow.security.browser-origin=https://localhost:5173")
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AuthenticationIntegrationTests {
    private static final String AUTH = "/api/v1/auth";
    private static final String PASSWORD = "fixture-current-password";
    private static final String NEW_PASSWORD = "fixture-new-password";
    private static final AtomicInteger CLIENTS = new AtomicInteger();

    private static final String BROWSER = AUTH + "/browser";
    private static final String ORIGIN = "https://localhost:5173";
    private static final String REFRESH_COOKIE = "__Secure-StockFlowRefresh";
    private static final String CSRF_COOKIE = "__Secure-StockFlowCSRF";

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JsonMapper json;
    @Autowired PasswordEncoder passwords;
    @Autowired JwtDecoder decoder;
    String username;
    long userId;
    String client;

    @BeforeEach
    void createAccount() {
        username = "test-" + UUID.randomUUID();
        client = "192.0.2." + CLIENTS.incrementAndGet();
        userId = jdbc.queryForObject("INSERT INTO users(username,password_hash) VALUES (?,?) RETURNING id",
                Long.class, username, passwords.encode(PASSWORD));
    }

    @Test
    void browserCsrfRejectsCrossOriginAndMissingProof() throws Exception {
        mvc.perform(get(BROWSER + "/csrf").header("Sec-Fetch-Site", "cross-site"))
                .andExpect(status().isForbidden()).andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
        Cookie csrf = browserCsrf();
        var request = browserPost("/login", csrf).header(HttpHeaders.ORIGIN, "https://other.example")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(
                        Map.of("username", username, "password", PASSWORD)));
        mvc.perform(request).andExpect(status().isForbidden());
        mvc.perform(post(BROWSER + "/refresh").header(HttpHeaders.ORIGIN, ORIGIN)
                .header("Sec-Fetch-Site", "same-origin").cookie(csrf)).andExpect(status().isForbidden());
        mvc.perform(browserPost("/refresh", csrf)).andExpect(status().isUnauthorized());
    }

    @Test
    void browserLoginRotatesCookieAndRejectsReplayWithoutReturningRefreshSecrets() throws Exception {
        Cookie csrf = browserCsrf();
        mvc.perform(browserLogin(csrf, "incorrect")).andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
        var first = mvc.perform(browserLogin(csrf, PASSWORD)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.refreshToken").doesNotExist())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn().getResponse();
        String setCookie = first.getHeader(HttpHeaders.SET_COOKIE);
        assertThat(setCookie).contains("Secure", "HttpOnly", "SameSite=Strict", "Path=" + BROWSER, "Max-Age=")
                .doesNotContain("Domain=");
        Cookie old = cookie(setCookie);
        var rotated = mvc.perform(browserPost("/refresh", csrf).cookie(old)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.refreshToken").doesNotExist()).andReturn().getResponse();
        Cookie replacement = cookie(rotated.getHeader(HttpHeaders.SET_COOKIE));
        assertThat(replacement.getValue()).isNotEqualTo(old.getValue());
        var access = access(json.readTree(rotated.getContentAsString()).path("data"));
        me(access).andExpect(status().isOk());
        mvc.perform(browserPost("/refresh", csrf).cookie(old)).andExpect(status().isUnauthorized());
        me(access).andExpect(status().isUnauthorized());
        assertThat(audits("AUTH_REFRESH_REUSE")).isEqualTo(1);
    }

    @Test
    void browserLogoutWorksWithoutBearerAndLogoutAllRequiresMatchingCookie() throws Exception {
        Cookie csrf = browserCsrf();
        var first = mvc.perform(browserLogin(csrf, PASSWORD)).andExpect(status().isOk()).andReturn().getResponse();
        var firstAccess = access(json.readTree(first.getContentAsString()).path("data"));
        var firstRefresh = cookie(first.getHeader(HttpHeaders.SET_COOKIE));
        var second = mvc.perform(browserLogin(csrf, PASSWORD)).andExpect(status().isOk()).andReturn().getResponse();
        var secondAccess = access(json.readTree(second.getContentAsString()).path("data"));
        var secondRefresh = cookie(second.getHeader(HttpHeaders.SET_COOKIE));
        mvc.perform(browserPost("/logout-all", csrf).cookie(firstRefresh)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + secondAccess)).andExpect(status().isUnauthorized());
        mvc.perform(browserPost("/logout", csrf).cookie(firstRefresh)).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, org.hamcrest.Matchers.containsString("Max-Age=0")));
        me(firstAccess).andExpect(status().isUnauthorized());
        me(secondAccess).andExpect(status().isOk());
        var legacy = login();
        mvc.perform(browserPost("/logout-all", csrf).cookie(secondRefresh)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + secondAccess)).andExpect(status().isOk());
        me(secondAccess).andExpect(status().isUnauthorized());
        me(access(legacy)).andExpect(status().isUnauthorized());
    }

    @Test
    void browserPasswordChangeRevokesBrowserAndLegacySessions() throws Exception {
        Cookie csrf = browserCsrf();
        var browser = mvc.perform(browserLogin(csrf, PASSWORD)).andExpect(status().isOk()).andReturn().getResponse();
        var bearer = access(json.readTree(browser.getContentAsString()).path("data"));
        var legacy = login();
        long version = jdbc.queryForObject("select security_version from users where id=?", Long.class, userId);
        for (var rejected : java.util.List.of(
                Map.of("currentPassword", "wrong-current-fixture", "newPassword", NEW_PASSWORD),
                Map.of("currentPassword", PASSWORD, "newPassword", "é".repeat(37)))) {
            mvc.perform(browserPost("/change-password", csrf).cookie(cookie(browser.getHeader(HttpHeaders.SET_COOKIE)))
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + bearer)
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(rejected)))
                    .andExpect(status().is(rejected.get("currentPassword").equals(PASSWORD) ? 400 : 401));
            me(bearer).andExpect(status().isOk());
            me(access(legacy)).andExpect(status().isOk());
            assertThat(jdbc.queryForObject("select security_version from users where id=?", Long.class, userId))
                    .isEqualTo(version);
            assertThat(jdbc.queryForObject("select count(*) from refresh_tokens where user_id=? and revoked_at is not null",
                    Integer.class, userId)).isZero();
        }
        mvc.perform(browserPost("/change-password", csrf).cookie(cookie(browser.getHeader(HttpHeaders.SET_COOKIE)))
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + bearer)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(
                        Map.of("currentPassword", PASSWORD, "newPassword", "é".repeat(36)))))
                .andExpect(status().isOk());
        me(bearer).andExpect(status().isUnauthorized());
        me(access(legacy)).andExpect(status().isUnauthorized());
        mvc.perform(browserPost("/refresh", csrf).cookie(cookie(browser.getHeader(HttpHeaders.SET_COOKIE))))
                .andExpect(status().isUnauthorized());
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
        loginWith(username, "é".repeat(36)).andExpect(status().isOk());
    }

    private Cookie browserCsrf() throws Exception {
        var response = mvc.perform(get(BROWSER + "/csrf").header("Sec-Fetch-Site", "same-origin"))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn().getResponse();
        Cookie csrf = cookie(response.getHeader(HttpHeaders.SET_COOKIE));
        assertThat(csrf.getName()).isEqualTo(CSRF_COOKIE);
        assertThat(json.readTree(response.getContentAsString()).path("data").path("csrfToken").asText())
                .isEqualTo(csrf.getValue());
        return csrf;
    }

    private MockHttpServletRequestBuilder browserPost(String route, Cookie csrf) {
        return post(BROWSER + route).with(request -> { request.setRemoteAddr(client); return request; })
                .header(HttpHeaders.ORIGIN, ORIGIN).header("Sec-Fetch-Site", "same-origin")
                .header("X-StockFlow-CSRF", csrf.getValue()).cookie(csrf);
    }

    private MockHttpServletRequestBuilder browserLogin(Cookie csrf, String password) {
        return browserPost("/login", csrf).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("username", username, "password", password)));
    }

    private Cookie cookie(String setCookie) {
        String[] pair = setCookie.split(";", 2)[0].split("=", 2);
        return new Cookie(pair[0], pair[1]);
    }

    @Test
    void loginIssuesTokensAndMeReturnsAssignedRolesAndPermissions() throws Exception {
        long role = jdbc.queryForObject("INSERT INTO roles(code,name) VALUES ('TEST_ROLE','Role') RETURNING id", Long.class);
        long permission = jdbc.queryForObject(
                "INSERT INTO permissions(code,name) VALUES ('TEST_READ','Read') RETURNING id", Long.class);
        jdbc.update("INSERT INTO user_roles(user_id,role_id) VALUES (?,?)", userId, role);
        jdbc.update("INSERT INTO role_permissions(role_id,permission_id) VALUES (?,?)", role, permission);

        var session = login();
        assertThat(decoder.decode(access(session)).getSubject()).isEqualTo(Long.toString(userId));
        assertThat(session.path("user").path("roles").get(0).asText()).isEqualTo("TEST_ROLE");
        assertThat(session.path("user").path("permissions").get(0).asText()).isEqualTo("TEST_READ");
        me(access(session)).andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(userId))
                .andExpect(jsonPath("$.data.permissions[0]").value("TEST_READ"))
                .andExpect(jsonPath("$.data.passwordHash").doesNotExist());
        mvc.perform(get(AUTH + "/me")).andExpect(status().isUnauthorized());
        assertThat(audits("AUTH_LOGIN_SUCCESS")).isEqualTo(1);
    }

    @Test
    void unknownAndWrongPasswordUseSameResponseAndPersistFailedAttempt() throws Exception {
        int unknownAuditsBefore = jdbc.queryForObject("""
                SELECT count(*) FROM audit_logs WHERE actor_id IS NULL AND action='AUTH_LOGIN_FAILURE'
                """, Integer.class);
        loginWith(username, "wrong").andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Unauthorized"));
        loginWith("missing-" + username, PASSWORD).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Unauthorized"));
        assertThat(jdbc.queryForObject("SELECT failed_login_attempts FROM users WHERE id=?", Integer.class, userId))
                .isEqualTo(1);
        assertThat(audits("AUTH_LOGIN_FAILURE")).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM audit_logs WHERE actor_id IS NULL AND action='AUTH_LOGIN_FAILURE'
                """, Integer.class)).isEqualTo(unknownAuditsBefore + 1);
        login();
        assertThat(jdbc.queryForObject("SELECT failed_login_attempts FROM users WHERE id=?", Integer.class, userId))
                .isZero();
    }

    @Test
    void temporaryLockRevokesSessionsAndExpires() throws Exception {
        var session = login();
        for (int i = 0; i < 5; i++) {
            loginWith(username, "wrong").andExpect(status().isUnauthorized());
        }
        assertThat(jdbc.queryForObject("SELECT locked_until > now() FROM users WHERE id=?", Boolean.class, userId))
                .isTrue();
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
        refresh(refreshValue(session)).andExpect(status().isUnauthorized());
        me(access(session)).andExpect(status().isUnauthorized());
        assertThat(audits("AUTH_ACCOUNT_LOCKED")).isEqualTo(1);
        jdbc.update("UPDATE users SET locked_until=now()-interval '1 second' WHERE id=?", userId);
        login();
        me(access(session)).andExpect(status().isUnauthorized());
    }

    @Test
    void disabledAccountRejectsLoginAndInvalidatesPreviouslyIssuedTokensAfterReactivation() throws Exception {
        var session = login();
        jdbc.update("UPDATE users SET status='INACTIVE' WHERE id=?", userId);
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
        me(access(session)).andExpect(status().isUnauthorized());
        refresh(refreshValue(session)).andExpect(status().isUnauthorized());
        jdbc.update("UPDATE users SET status='ACTIVE' WHERE id=?", userId);
        me(access(session)).andExpect(status().isUnauthorized());
        refresh(refreshValue(session)).andExpect(status().isUnauthorized());
    }

    @Test
    void manuallyLockedAndSoftDeletedAccountsCannotLogIn() throws Exception {
        jdbc.update("UPDATE users SET status='LOCKED' WHERE id=?", userId);
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
        jdbc.update("UPDATE users SET status='ACTIVE', deleted_at=now() WHERE id=?", userId);
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
    }

    @Test
    void rotatesWithoutExtendingFamilyLifetimeAndRevokesFamilyOnReuse() throws Exception {
        var first = login();
        var independent = login();
        var replacement = data(refresh(refreshValue(first)));
        assertThat(refreshValue(replacement)).isNotEqualTo(refreshValue(first));
        assertThat(replacement.path("refreshTokenExpiresAt").asText())
                .isEqualTo(first.path("refreshTokenExpiresAt").asText());
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM refresh_tokens WHERE user_id=? AND token_hash ~ '^[0-9a-f]{64}$'
                """, Integer.class, userId)).isEqualTo(3);
        me(access(replacement)).andExpect(status().isOk());
        refresh(refreshValue(first)).andExpect(status().isUnauthorized());
        refresh(refreshValue(replacement)).andExpect(status().isUnauthorized());
        me(access(replacement)).andExpect(status().isUnauthorized());
        me(access(independent)).andExpect(status().isOk());
        assertThat(audits("AUTH_REFRESH_REUSE")).isEqualTo(1);
    }

    @Test
    void concurrentRotationAllowsOneResponseAndRevokesItsReplacementOnReplay() throws Exception {
        var first = login();
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> rotate = () -> {
                ready.countDown();
                if (!go.await(10, TimeUnit.SECONDS)) {
                    throw new IllegalStateException("Concurrent refresh did not start");
                }
                return refresh(refreshValue(first)).andReturn().getResponse().getStatus();
            };
            var request1 = executor.submit(rotate);
            var request2 = executor.submit(rotate);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            assertThat(java.util.List.of(request1.get(15, TimeUnit.SECONDS), request2.get(15, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 401);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM refresh_tokens WHERE user_id=? AND revoked_at IS NULL",
                Integer.class, userId)).isZero();
        assertThat(audits("AUTH_REFRESH_REUSE")).isEqualTo(1);
    }

    @Test
    void expiredAndExplicitlyRevokedRefreshTokensAreRejected() throws Exception {
        var expired = login();
        jdbc.update("""
                UPDATE refresh_tokens SET created_at=now()-interval '2 days', expires_at=now()-interval '1 day'
                WHERE user_id=?
                """, userId);
        refresh(refreshValue(expired)).andExpect(status().isUnauthorized());
        var revoked = login();
        jdbc.update("UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=?", userId);
        refresh(refreshValue(revoked)).andExpect(status().isUnauthorized());
        assertThat(audits("AUTH_REFRESH_REUSE")).isZero();
    }

    @Test
    void logoutRevokesOnlyCurrentFamilyAndLogoutAllRevokesEveryFamily() throws Exception {
        var first = login();
        var second = login();
        var third = login();
        mvc.perform(bearer(post(AUTH + "/logout"), access(first))).andExpect(status().isOk());
        me(access(first)).andExpect(status().isUnauthorized());
        refresh(refreshValue(first)).andExpect(status().isUnauthorized());
        me(access(second)).andExpect(status().isOk());
        mvc.perform(bearer(post(AUTH + "/logout-all"), access(second))).andExpect(status().isOk());
        me(access(second)).andExpect(status().isUnauthorized());
        me(access(third)).andExpect(status().isUnauthorized());
        refresh(refreshValue(third)).andExpect(status().isUnauthorized());
        assertThat(audits("AUTH_LOGOUT")).isEqualTo(1);
        assertThat(audits("AUTH_LOGOUT_ALL")).isEqualTo(1);
    }

    @Test
    void passwordChangeChecksCurrentPasswordAndInvalidatesAllSessions() throws Exception {
        var session = login();
        var second = login();
        change(access(session), "wrong", NEW_PASSWORD).andExpect(status().isUnauthorized());
        change(access(session), PASSWORD, "é".repeat(37)).andExpect(status().isBadRequest());
        change(access(session), PASSWORD, NEW_PASSWORD).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT security_version FROM users WHERE id=?", Long.class, userId)).isEqualTo(1);
        me(access(session)).andExpect(status().isUnauthorized());
        me(access(second)).andExpect(status().isUnauthorized());
        refresh(refreshValue(second)).andExpect(status().isUnauthorized());
        loginWith(username, PASSWORD).andExpect(status().isUnauthorized());
        loginWith(username, NEW_PASSWORD).andExpect(status().isOk());
        assertThat(audits("AUTH_PASSWORD_CHANGED")).isEqualTo(1);
    }

    @Test
    void excessiveLoginRequestsReturnTooManyRequests() throws Exception {
        for (int i = 0; i < 20; i++) {
            loginWith(username, "wrong").andExpect(status().isUnauthorized());
        }
        loginWith(username, PASSWORD).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.success").value(false));
    }

    @Test
    void refreshRateLimitIsIndependentFromLogin() throws Exception {
        for (int i = 0; i < 60; i++) {
            refresh("x".repeat(43)).andExpect(status().isUnauthorized());
        }
        refresh("x".repeat(43)).andExpect(status().isTooManyRequests());
        login();
    }

    private JsonNode login() throws Exception {
        var result = loginWith(username, PASSWORD)
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
        return data(result);
    }

    private ResultActions loginWith(String name, String password) throws Exception {
        return mvc.perform(body("/login", Map.of("username", name, "password", password)));
    }

    private ResultActions refresh(String refreshToken) throws Exception {
        return mvc.perform(body("/refresh", Map.of("refreshToken", refreshToken)));
    }

    private ResultActions change(String token, String currentPassword, String newPassword) throws Exception {
        return mvc.perform(bearer(body("/change-password", Map.of(
                "currentPassword", currentPassword, "newPassword", newPassword)), token));
    }

    private ResultActions me(String token) throws Exception {
        return mvc.perform(bearer(get(AUTH + "/me"), token));
    }

    private MockHttpServletRequestBuilder body(String endpoint, Map<String, String> values) {
        return post(AUTH + endpoint).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(values)).with(request -> {
                    request.setRemoteAddr(client);
                    return request;
                });
    }

    private MockHttpServletRequestBuilder bearer(MockHttpServletRequestBuilder request, String token) {
        return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
    }

    private JsonNode data(ResultActions result) throws Exception {
        return json.readTree(result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }

    private String access(JsonNode session) {
        return session.path("accessToken").asText();
    }

    private String refreshValue(JsonNode session) {
        return session.path("refreshToken").asText();
    }

    private int audits(String action) {
        return jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE actor_id=? AND action=?",
                Integer.class, userId, action);
    }
}
