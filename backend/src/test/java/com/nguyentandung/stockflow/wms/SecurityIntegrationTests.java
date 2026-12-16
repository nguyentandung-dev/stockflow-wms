package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.security.KeyPair;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;

import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.auth.infrastructure.security.AccessTokenIssuer;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, SecurityIntegrationTests.ProbeConfiguration.class})
class SecurityIntegrationTests {

    @Autowired MockMvc mvc;
    @Autowired AccessTokenIssuer issuer;
    @Autowired JwtEncoder encoder;
    @Autowired PasswordEncoder passwords;
    @Autowired WebApplicationContext context;
    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings;
    SessionPrincipal session;

    @BeforeEach
    void createSession() {
        long id = jdbc.queryForObject("INSERT INTO users(username, password_hash) VALUES (?, 'fixture') RETURNING id",
                Long.class, UUID.randomUUID().toString());
        UUID family = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO refresh_tokens(user_id, token_hash, family_id, expires_at)
                VALUES (?, ?, ?, now() + interval '1 day')
                """, id, UUID.randomUUID().toString(), family);
        session = new SessionPrincipal(id, family, 0);
    }

    @Test
    void exposesHealthAndDoesNotCreateDefaultUser() throws Exception {
        mvc.perform(get("/actuator/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        assertThat(context.getBeansOfType(InMemoryUserDetailsManager.class)).isEmpty();
    }

    @Test
    void requiresBearerCredentialsAndNeverCreatesASession() throws Exception {
        mvc.perform(get("/test/protected"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"))
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE))
                .andExpect(jsonPath("$.success").value(false));
        mvc.perform(get("/test/protected").header(HttpHeaders.AUTHORIZATION, "Basic dGVzdDp0ZXN0"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void acceptsSignedTokenWithMinimalClaimsAndFifteenMinuteLifetime() throws Exception {
        var token = issuer.issue(session);
        assertThat(token.getClaims().keySet()).containsExactlyInAnyOrder(
                "sub", "iss", "aud", "iat", "exp", "jti", "sid", "ver");
        assertThat(token.getHeaders()).containsEntry("alg", SignatureAlgorithm.RS256);
        assertThat(Duration.between(token.getIssuedAt(), token.getExpiresAt())).isEqualTo(Duration.ofMinutes(15));
        assertThat(token.getId()).isNotEqualTo(issuer.issue(session).getId());
        mvc.perform(get("/test/protected").header(HttpHeaders.AUTHORIZATION, "Bearer " + token.getTokenValue()))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
    }

    @ParameterizedTest
    @ValueSource(strings = {"signature", "algorithm", "issuer", "audience", "expired", "missing-expiration"})
    void rejectsInvalidTokensWithGenericJson(String defect) throws Exception {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().subject(session.getName())
                .issuer(defect.equals("issuer") ? "urn:other" : "urn:stockflow:test")
                .audience(List.of(defect.equals("audience") ? "other" : "stockflow-api-test"))
                .issuedAt(now.minusSeconds(120))
                .id(UUID.randomUUID().toString())
                .claim("sid", session.familyId().toString()).claim("ver", session.securityVersion());
        if (!defect.equals("missing-expiration")) {
            claims.expiresAt(defect.equals("expired") ? now.minusSeconds(60) : now.plusSeconds(60));
        }
        SignatureAlgorithm algorithm = defect.equals("algorithm") ? SignatureAlgorithm.RS512 : SignatureAlgorithm.RS256;
        JwtEncoder signer = encoder;
        if (defect.equals("signature") || defect.equals("algorithm")) {
            var keyPair = defect.equals("signature") ? TestcontainersConfiguration.generateKeyPair()
                    : context.getBean(KeyPair.class);
            signer = NimbusJwtEncoder.withKeyPair((RSAPublicKey) keyPair.getPublic(),
                    (RSAPrivateKey) keyPair.getPrivate()).algorithm(algorithm).build();
        }
        var token = signer.encode(JwtEncoderParameters.from(JwsHeader.with(algorithm).build(), claims.build()));
        mvc.perform(get("/test/protected").header(HttpHeaders.AUTHORIZATION, "Bearer " + token.getTokenValue()))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"))
                .andExpect(jsonPath("$.message").value("Authentication required"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"missing-iat", "missing-jti", "numeric-jti", "future-iat", "excessive-lifetime", "fractional-version"})
    void rejectsInvalidRequiredClaimValues(String defect) throws Exception {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().subject(session.getName()).issuer("urn:stockflow:test")
                .audience(List.of("stockflow-api-test")).expiresAt(now.plusSeconds(
                        defect.equals("excessive-lifetime") ? 1200 : 60))
                .claim("sid", session.familyId().toString())
                .claim("ver", defect.equals("fractional-version") ? (Object) 0.5 : session.securityVersion());
        if (!defect.equals("missing-iat")) {
            claims.issuedAt(defect.equals("future-iat") ? now.plusSeconds(20) : now.minusSeconds(1));
        }
        if (defect.equals("numeric-jti")) {
            claims.claim("jti", 42);
        } else if (!defect.equals("missing-jti")) {
            claims.id(UUID.randomUUID().toString());
        }
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(SignatureAlgorithm.RS256).build(),
                claims.build()));
        mvc.perform(get("/test/protected").header(HttpHeaders.AUTHORIZATION, "Bearer " + token.getTokenValue()))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("Authentication required"));
    }

    @Test
    void rejectsMalformedAndUnsignedTokens() throws Exception {
        var claims = new JWTClaimsSet.Builder().subject(session.getName()).issuer("urn:stockflow:test")
                .audience("stockflow-api-test").issueTime(Date.from(Instant.now()))
                .expirationTime(Date.from(Instant.now().plusSeconds(60))).jwtID(UUID.randomUUID().toString())
                .claim("sid", session.familyId().toString()).claim("ver", session.securityVersion()).build();
        for (String credential : List.of("invalid.jwt", new PlainJWT(claims).serialize())) {
            mvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + credential))
                    .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.success").value(false));
        }
    }

    @Test
    void tokenClaimsCannotIntroduceAdministrativePermissions() throws Exception {
        var issued = issuer.issue(session);
        var claims = JwtClaimsSet.builder().claims(values -> values.putAll(issued.getClaims()))
                .claim("scope", "USER_READ").claim("permissions", List.of("USER_READ")).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(SignatureAlgorithm.RS256).build(), claims));
        String bearer = "Bearer " + token.getTokenValue();
        mvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.permissions").isEmpty());
        mvc.perform(get("/api/v1/users").header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isForbidden());
        mvc.perform(get("/actuator/env").header(HttpHeaders.AUTHORIZATION, bearer)).andExpect(status().isNotFound());
    }

    @Test
    void alternateMethodsAndMalformedBodiesDoNotAuthenticateOrEchoInput() throws Exception {
        mvc.perform(get("/api/v1/auth/login")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/refresh")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\": invalidFixtureToken}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").value("Bad Request"));
    }

    @Test
    void productionApiHandlersDependOnApplicationServicesAndExposeTheExpectedRoutes() {
        var handlers = mappings.getHandlerMethods().entrySet().stream()
                .filter(entry -> entry.getKey().getPatternValues().stream().anyMatch(path -> path.startsWith("/api/v1/")))
                .toList();
        assertThat(handlers).hasSize(179).allSatisfy(entry -> {
            Class<?> controller = entry.getValue().getBeanType();
            assertThat(controller.getPackageName()).isIn(
                    "com.nguyentandung.stockflow.wms.auth.api", "com.nguyentandung.stockflow.wms.catalog.api",
                    "com.nguyentandung.stockflow.wms.warehouse.api", "com.nguyentandung.stockflow.wms.inventory.api",
                    "com.nguyentandung.stockflow.wms.purchasing.api", "com.nguyentandung.stockflow.wms.receiving.api",
                    "com.nguyentandung.stockflow.wms.sales.api", "com.nguyentandung.stockflow.wms.issuing.api",
                    "com.nguyentandung.stockflow.wms.transfer.api", "com.nguyentandung.stockflow.wms.adjustment.api",
                    "com.nguyentandung.stockflow.wms.stocktaking.api", "com.nguyentandung.stockflow.wms.system.api",
                    "com.nguyentandung.stockflow.wms.reporting.api");
            assertThat(Arrays.stream(controller.getDeclaredFields()).map(Field::getType).toList())
                    .noneMatch(type -> type.getPackageName().contains(".infrastructure")
                            || type.getName().startsWith("org.springframework.jdbc")
                            || type.getName().equals("jakarta.persistence.EntityManager"));
        });
        assertThat(handlers.stream().filter(entry ->
                entry.getValue().getBeanType().getPackageName().endsWith(".auth.api"))).hasSize(45);
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getSimpleName().equals("ProfileController"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList()).containsExactlyInAnyOrder("GET /api/v1/me/profile", "PUT /api/v1/me/profile",
                        "POST /api/v1/me/profile/reset");
        var reportingPaths = handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".reporting.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList();
        assertThat(reportingPaths).containsExactlyInAnyOrder(
                "GET /api/v1/reports/inventory/quantities", "GET /api/v1/reports/inventory/valuations",
                "GET /api/v1/reports/inventory/movements", "GET /api/v1/reports/purchasing",
                "GET /api/v1/reports/sales", "GET /api/v1/reports/warehouses", "GET /api/v1/reports/batches",
                "GET /api/v1/reports/stocktaking", "GET /api/v1/reports/dashboard", "GET /api/v1/reports/exports/{report}");
        long business = handlers.stream()
                .filter(entry -> !entry.getValue().getBeanType().getPackageName().endsWith(".auth.api")).count();
        System.out.printf("PHASE118 mapping inventory: %d business endpoints, %d v1 handlers, %d reporting mappings%n",
                business, handlers.size(), reportingPaths.size());

        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".sales.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("GET /api/v1/sales-orders", "GET /api/v1/sales-orders/{id}",
                        "GET /api/v1/sales-orders/{id}/fulfillment",
                        "POST /api/v1/sales-orders", "PATCH /api/v1/sales-orders/{id}",
                        "POST /api/v1/sales-orders/{id}/submit", "POST /api/v1/sales-orders/{id}/approve",
                        "POST /api/v1/sales-orders/{id}/cancel",
                        "GET /api/v1/sales-orders/{id}/reservations", "POST /api/v1/sales-orders/{id}/reservations",
                        "POST /api/v1/sales-orders/{id}/reservations/{reservationId}/release");
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".issuing.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("GET /api/v1/goods-issues", "GET /api/v1/goods-issues/{id}",
                        "POST /api/v1/goods-issues", "PATCH /api/v1/goods-issues/{id}",
                        "POST /api/v1/goods-issues/{id}/submit", "POST /api/v1/goods-issues/{id}/approve",
                        "POST /api/v1/goods-issues/{id}/cancel",
                        "POST /api/v1/goods-issues/{id}/post",
                        "POST /api/v1/sales-orders/{orderId}/reservations/{reservationId}/preselection");
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".transfer.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("GET /api/v1/stock-transfers", "GET /api/v1/stock-transfers/{id}",
                        "POST /api/v1/stock-transfers", "PATCH /api/v1/stock-transfers/{id}",
                        "POST /api/v1/stock-transfers/{id}/submit", "POST /api/v1/stock-transfers/{id}/approve",
                        "POST /api/v1/stock-transfers/{id}/cancel", "POST /api/v1/stock-transfers/{id}/post",
                        "GET /api/v1/stock-transfers/{id}/reconciliation");
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".adjustment.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("GET /api/v1/stock-adjustments", "GET /api/v1/stock-adjustments/{id}",
                        "POST /api/v1/stock-adjustments", "PATCH /api/v1/stock-adjustments/{id}",
                        "POST /api/v1/stock-adjustments/{id}/submit", "POST /api/v1/stock-adjustments/{id}/approve",
                        "POST /api/v1/stock-adjustments/{id}/cancel", "POST /api/v1/stock-adjustments/{id}/post",
                        "GET /api/v1/stock-adjustments/{id}/reconciliation");
        var inventory = handlers.stream().filter(entry ->
                entry.getValue().getBeanType().getPackageName().endsWith(".inventory.api")
                && entry.getKey().getMethodsCondition().getMethods()
                        .contains(org.springframework.web.bind.annotation.RequestMethod.GET)).toList();
        assertThat(inventory).hasSize(8).allSatisfy(entry ->
                assertThat(entry.getKey().getMethodsCondition().getMethods())
                        .containsExactly(org.springframework.web.bind.annotation.RequestMethod.GET));
        assertThat(inventory.stream().flatMap(entry -> entry.getKey().getPatternValues().stream()).toList())
                .containsExactlyInAnyOrder("/api/v1/inventory/balances", "/api/v1/inventory/balances/{id}",
                        "/api/v1/inventory/availability", "/api/v1/inventory/batches",
                        "/api/v1/inventory/batches/{id}", "/api/v1/inventory/movements",
                        "/api/v1/inventory/movements/{id}", "/api/v1/inventory/valuations");
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".purchasing.api"))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("GET /api/v1/purchase-orders", "GET /api/v1/purchase-orders/{id}",
                        "POST /api/v1/purchase-orders", "PATCH /api/v1/purchase-orders/{id}",
                        "POST /api/v1/purchase-orders/{id}/submit", "POST /api/v1/purchase-orders/{id}/approve",
                        "POST /api/v1/purchase-orders/{id}/cancel", "GET /api/v1/purchase-orders/{id}/fulfillment");
        assertThat(handlers.stream()
                .filter(entry -> entry.getValue().getBeanType().getPackageName().endsWith(".receiving.api")
                        || (entry.getKey().getPatternValues().contains("/api/v1/inventory/batches")
                            && entry.getKey().getMethodsCondition().getMethods()
                                    .contains(org.springframework.web.bind.annotation.RequestMethod.POST)))
                .flatMap(entry -> entry.getKey().getMethodsCondition().getMethods().stream()
                        .flatMap(method -> entry.getKey().getPatternValues().stream().map(path -> method + " " + path)))
                .toList())
                .containsExactlyInAnyOrder("POST /api/v1/inventory/batches", "GET /api/v1/goods-receipts",
                        "GET /api/v1/goods-receipts/{id}", "POST /api/v1/goods-receipts",
                        "PATCH /api/v1/goods-receipts/{id}", "POST /api/v1/goods-receipts/{id}/submit",
                        "POST /api/v1/goods-receipts/{id}/approve", "POST /api/v1/goods-receipts/{id}/cancel",
                        "POST /api/v1/goods-receipts/{id}/post");
    }

    @Test
    void returnsJsonForMethodDenialAndMvcNotFound() throws Exception {
        String bearer = "Bearer " + issuer.issue(session).getTokenValue();
        mvc.perform(get("/test/denied").header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.message").value("Access denied"));
        mvc.perform(get("/test/missing").header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.success").value(false));
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 409, 429})
    void returnsGenericJsonForMvcClientErrors(int statusCode) throws Exception {
        String bearer = "Bearer " + issuer.issue(session).getTokenValue();
        mvc.perform(get("/test/error/{status}", statusCode).header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().is(statusCode))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value(HttpStatus.valueOf(statusCode).getReasonPhrase()));
    }

    @Test
    void allowsOnlyConfiguredCorsOrigins() throws Exception {
        mvc.perform(options("/test/protected").header(HttpHeaders.ORIGIN, "http://localhost:3000")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "authorization"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:3000"))
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS));
        mvc.perform(options("/test/protected").header(HttpHeaders.ORIGIN, "https://unlisted.example")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.message").value("Access denied"));
        mvc.perform(options("/api/v1/goods-receipts/1/post").header(HttpHeaders.ORIGIN, "http://localhost:3000")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "authorization,content-type,idempotency-key"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:3000"));
    }

    @Test
    void enforcesBcryptByteLimitAndSupportsStrengthUpgrade() {
        String password = "é".repeat(36);
        String hash = passwords.encode(password);
        assertThat(hash).startsWith("$2a$10$").isNotEqualTo(password);
        assertThat(passwords.matches(password, hash)).isTrue();
        assertThat(passwords.matches(password + "a", hash)).isFalse();
        assertThatThrownBy(() -> passwords.encode(password + "a")).isInstanceOf(IllegalArgumentException.class);
        assertThat(passwords.upgradeEncoding(new BCryptPasswordEncoder(9).encode(password))).isTrue();
        assertThat(passwords.upgradeEncoding(hash)).isFalse();
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class ProbeConfiguration {
        @Bean
        ProtectedProbe protectedProbe() {
            return new ProtectedProbe();
        }
    }

    @TestComponent
    @RestController
    static class ProtectedProbe {
        @GetMapping("/test/protected")
        public String authenticated() {
            return "ok";
        }

        @PreAuthorize("denyAll()")
        @GetMapping("/test/denied")
        public String denied() {
            return "denied";
        }

        @GetMapping("/test/error/{status}")
        public void error(@PathVariable int status) {
            throw new ResponseStatusException(HttpStatus.valueOf(status), "Internal detail");
        }
    }
}
