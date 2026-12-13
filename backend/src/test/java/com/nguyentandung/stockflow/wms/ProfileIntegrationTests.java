package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import java.util.*;
import java.util.concurrent.*;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ProfileIntegrationTests {
    private static final String PATH = "/api/v1/me/profile";
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JsonMapper json;
    @Autowired PasswordEncoder passwords;
    long id;
    String bearer;
    String password;
    String username;

    @BeforeEach void account() throws Exception {
        username = "profile-" + UUID.randomUUID();
        password = UUID.randomUUID().toString();
        id = jdbc.queryForObject("insert into users(username,password_hash) values (?,?) returning id",
                Long.class, username, passwords.encode(password));
        bearer = data(send(post("/api/v1/auth/login"), null, Map.of("username", username, "password", password)))
                .path("accessToken").asText();
    }

    @Test void defaultsFirstSaveResetAndStaleRequests() throws Exception {
        JsonNode initial = data(send(get(PATH + "?browserLanguage=vi"), bearer, null));
        assertThat(initial.path("version").asLong()).isZero();
        assertThat(initial.path("overrides").path("language").isNull()).isTrue();
        assertThat(initial.path("effective").path("language").asText()).isEqualTo("vi");
        assertThat(initial.path("effective").path("displayName").asText()).isEqualTo(username);
        var before = jdbc.queryForMap("select username,password_hash,security_version from users where id=?", id);
        JsonNode saved = data(send(put(PATH), bearer, update(0, "  Demo Name  ", "vi", "UTC")));
        assertThat(saved.path("version").asLong()).isEqualTo(1);
        assertThat(saved.path("overrides").path("displayName").asText()).isEqualTo("Demo Name");
        assertThat(saved.path("effective").path("timeZone").asText()).isEqualTo("UTC");
        send(put(PATH), bearer, update(0, "Stale", "en", "UTC")).andExpect(status().isConflict());
        send(post(PATH + "/reset"), bearer, Map.of("version", 0)).andExpect(status().isConflict());
        JsonNode reset = data(send(post(PATH + "/reset?browserLanguage=vi"), bearer, Map.of("version", 1)));
        assertThat(reset.path("version").asLong()).isEqualTo(2);
        assertThat(reset.path("overrides").path("displayName").isNull()).isTrue();
        assertThat(reset.path("effective").path("language").asText()).isEqualTo("vi");
        assertThat(reset.path("effective").path("timeZone").asText()).isEqualTo("Asia/Ho_Chi_Minh");
        send(put(PATH), bearer, update(1, "Stale after reset", "en", "UTC")).andExpect(status().isConflict());
        assertThat(jdbc.queryForMap("select username,password_hash,security_version from users where id=?", id)).isEqualTo(before);
        String audit = jdbc.queryForObject("select string_agg(after_values::text,' ') from audit_logs where entity_type='USER_PREFERENCES' and entity_id=?", String.class, Long.toString(id));
        assertThat(audit).contains("changedFields").doesNotContain("Demo Name", password, "UTC");
    }

    @Test void authenticationIsolationAndStrictAllowlist() throws Exception {
        send(get(PATH), null, null).andExpect(status().isUnauthorized());
        var forbidden = new HashMap<>(update(0, "Name", "en", "UTC"));
        forbidden.put("userId", id + 1);
        send(put(PATH), bearer, forbidden).andExpect(status().isBadRequest());
        forbidden.remove("userId"); forbidden.put("roles", List.of("ADMIN"));
        send(put(PATH), bearer, forbidden).andExpect(status().isBadRequest());
        send(put(PATH), bearer, update(0, "<script>", "en", "UTC")).andExpect(status().isBadRequest());
        send(put(PATH), bearer, update(0, "Name", "fr", "UTC")).andExpect(status().isBadRequest());
        send(put(PATH), bearer, update(0, "Name", "en", "Europe/Paris")).andExpect(status().isBadRequest());
        send(get(PATH + "?browserLanguage=fr"), bearer, null).andExpect(status().isBadRequest());
        send(put(PATH), bearer, Map.of("version", "0")).andExpect(status().isBadRequest());
        data(send(put(PATH), bearer, update(0, "First", "en", "UTC")));
        long first = id;
        account();
        assertThat(data(send(get(PATH), bearer, null)).path("version").asLong()).isZero();
        data(send(put(PATH), bearer, update(0, "Second", "vi", "UTC")));
        assertThat(jdbc.queryForObject("select display_name from user_preferences where user_id=?", String.class, first)).isEqualTo("First");
        assertThat(jdbc.queryForObject("select count(*) from user_roles where user_id=?", Long.class, id)).isZero();
    }

    @Test void concurrentFirstWritesAndResetHaveExactlyOneWinner() throws Exception {
        race(false, 0);
        race(true, 1);
        assertThat(data(send(get(PATH), bearer, null)).path("version").asLong()).isEqualTo(2);
    }

    private void race(boolean reset, long version) throws Exception {
        var gate = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            Callable<Integer> save = () -> { gate.await(); return send(put(PATH), bearer,
                    update(version, "Concurrent", "vi", "UTC")).andReturn().getResponse().getStatus(); };
            Callable<Integer> other = reset ? () -> { gate.await(); return send(post(PATH + "/reset"), bearer,
                    Map.of("version", version)).andReturn().getResponse().getStatus(); } : save;
            var a = workers.submit(save); var b = workers.submit(other); gate.countDown();
            assertThat(List.of(a.get(20, TimeUnit.SECONDS), b.get(20, TimeUnit.SECONDS))).containsExactlyInAnyOrder(200, 409);
        }
    }

    private Map<String, Object> update(long version, String name, String language, String zone) {
        return Map.of("version", version, "displayName", name, "language", language, "timeZone", zone);
    }
    private JsonNode data(ResultActions result) throws Exception {
        return json.readTree(result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }
    private ResultActions send(MockHttpServletRequestBuilder request, String token, Map<String, ?> body) throws Exception {
        if (token != null) request.header("Authorization", "Bearer " + token);
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        return mvc.perform(request);
    }
}
