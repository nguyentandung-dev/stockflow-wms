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
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(properties = "stockflow.email.local-capture=true")
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class AccountEmailIntegrationTests {
    private static final String PATH = "/api/v1/me/email";
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JsonMapper json;
    @Autowired PasswordEncoder passwords;

    @Test void proofIsAccountBoundSingleUseAndReplacementPreservesOldAddress() throws Exception {
        Account first = account();
        Account other = account();
        String address = "First.Tag+" + UUID.randomUUID() + "@Example.invalid";
        send(get(PATH), null, null).andExpect(status().isUnauthorized());
        send(get(PATH), first, null).andExpect(jsonPath("$.data.verifiedAddress").doesNotExist());
        request(first, "  " + address + "  ").andExpect(jsonPath("$.data.pendingAddress").value(address));
        assertThat(jdbc.queryForObject("select recipient from local_mail_capture where user_id=?", String.class,
                first.id())).isEqualTo(address);
        request(other, address.toUpperCase(java.util.Locale.ROOT)).andExpect(status().isOk());
        String proof = code(first);
        verify(other, proof).andExpect(status().isBadRequest());
        verify(first, proof).andExpect(jsonPath("$.data.verifiedAddress").value(address));
        verify(first, proof).andExpect(status().isBadRequest());
        verify(other, code(other)).andExpect(status().isConflict());
        String next = "replacement-" + UUID.randomUUID() + "@example.invalid";
        request(first, next).andExpect(jsonPath("$.data.verifiedAddress").value(address));
        String stale = code(first);
        request(first, next).andExpect(status().isOk());
        verify(first, stale).andExpect(status().isBadRequest());
        String fresh = code(first);
        jdbc.update("update email_verification set expires_at=now()-interval '1 second' where user_id=?", first.id());
        verify(first, fresh).andExpect(status().isBadRequest());
        request(first, next).andExpect(status().isOk());
        String limited = code(first);
        for (int attempt = 0; attempt < 8; attempt++) {
            verify(first, "0".repeat(43)).andExpect(status().isBadRequest());
        }
        verify(first, limited).andExpect(status().isBadRequest());
        send(get(PATH), first, null).andExpect(jsonPath("$.data.verifiedAddress").value(address));
        request(first, next).andExpect(status().isOk());
        verify(first, code(first)).andExpect(jsonPath("$.data.verifiedAddress").value(next));
        verify(other, code(other)).andExpect(status().isOk());
        request(first, "outside@example.com").andExpect(status().isBadRequest());
    }

    private Account account() throws Exception {
        String username = "email-" + UUID.randomUUID();
        String password = UUID.randomUUID().toString();
        long id = jdbc.queryForObject("insert into users(username,password_hash) values (?,?) returning id",
                Long.class, username, passwords.encode(password));
        var result = send(post("/api/v1/auth/login"), null, Map.of("username", username, "password", password))
                .andExpect(status().isOk()).andReturn();
        String token = json.readTree(result.getResponse().getContentAsString()).path("data").path("accessToken").asText();
        return new Account(id, token);
    }

    private String code(Account account) {
        String body = jdbc.queryForObject("select body from local_mail_capture where user_id=?", String.class, account.id());
        return body.substring(body.lastIndexOf(' ') + 1);
    }

    private ResultActions request(Account account, String address) throws Exception {
        return send(post(PATH + "/request"), account, Map.of("address", address, "language", "vi"));
    }

    private ResultActions verify(Account account, String code) throws Exception {
        return send(post(PATH + "/verify"), account, Map.of("code", code));
    }

    private ResultActions send(MockHttpServletRequestBuilder request, Account account, Object body) throws Exception {
        if (account != null) request.header("Authorization", "Bearer " + account.token());
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body));
        return mvc.perform(request);
    }

    private record Account(long id, String token) {}
}
