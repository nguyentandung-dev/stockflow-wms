package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AccountSessionsIntegrationTests {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired JsonMapper json;

    @Test void listsOwnFamiliesAndRevokesOnlyTheSelectedFamily() throws Exception {
        var owner = account();
        var unrelated = account();
        JsonNode first = login(owner);
        JsonNode second = login(owner);
        JsonNode other = login(unrelated);
        var inventory = mvc.perform(get("/api/v1/me/sessions").header("Authorization", bearer(first)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].current").value(true))
                .andExpect(jsonPath("$.data[0].tokenHash").doesNotExist())
                .andReturn().getResponse();
        String target = json.readTree(inventory.getContentAsString()).path("data").get(1).path("id").asText();
        assertThat(UUID.fromString(target)).isNotNull();
        mvc.perform(delete("/api/v1/me/sessions/" + target).header("Authorization", bearer(other)))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", bearer(second))).andExpect(status().isOk());
        mvc.perform(delete("/api/v1/me/sessions/" + target).header("Authorization", bearer(first)))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", bearer(second))).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("refreshToken", second.path("refreshToken").asText()))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", bearer(first))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", bearer(other))).andExpect(status().isOk());
    }

    private Map<String,String> account() {
        String name = "session-" + UUID.randomUUID();
        String password = UUID.randomUUID().toString();
        jdbc.update("insert into users(username,password_hash) values (?,?)", name, passwords.encode(password));
        return Map.of("username", name, "password", password);
    }

    private JsonNode login(Map<String,String> input) throws Exception {
        return json.readTree(mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(input))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data");
    }

    private String bearer(JsonNode session) {
        return "Bearer " + session.path("accessToken").asText();
    }
}
