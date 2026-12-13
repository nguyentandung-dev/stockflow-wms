package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import com.nguyentandung.stockflow.wms.auth.application.AdminBootstrap;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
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
class AdministrationIntegrationTests {
    private static final String USERS = "/api/v1/users";
    private static final String AUTH = "/api/v1/auth";
    private static final String ROLES = "/api/v1/roles";
    private static final String PASSWORD = "administration-fixture";
    private static final AtomicInteger CLIENTS = new AtomicInteger();

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JsonMapper json;
    @Autowired ConfigurableEnvironment environment;
    @Autowired AdminBootstrap bootstrap;
    @Autowired PasswordEncoder passwords;
    String prefix;
    Account administrator;
    String token;

    @BeforeEach
    void bootstrapFixture() throws Exception {
        prefix = "admin-fixture-" + UUID.randomUUID() + "-";
        administrator = fixture("admin", role("ADMIN"));
        token = login(administrator, PASSWORD).path("accessToken").asText();
    }

    @AfterEach
    void deactivateFixtures() {
        jdbc.update("update users set status='INACTIVE' where username like ?", prefix + "%");
    }

    @Test
    void createsUpdatesAndListsAccountsWithoutSecrets() throws Exception {
        long viewer = role("VIEWER");
        long warehouse = warehouse();
        JsonNode created = data(send(post(USERS), token, create("new", List.of(viewer), List.of(warehouse)))
                .andExpect(status().isCreated()).andExpect(header().exists(HttpHeaders.LOCATION)));
        long id = created.path("account").path("id").asLong();
        assertThat(created.path("roles").get(0).path("code").asText()).isEqualTo("VIEWER");
        assertThat(created.toString()).doesNotContain(PASSWORD, "passwordHash", "refreshToken");
        String hash = jdbc.queryForObject("select password_hash from users where id=?", String.class, id);
        assertThat(hash).isNotEqualTo(PASSWORD);
        assertThat(passwords.matches(PASSWORD, hash)).isTrue();
        send(post(USERS), token, create("new", List.of(), List.of())).andExpect(status().isConflict());
        send(put(USERS + "/{id}", id), token, Map.of("username", prefix + "renamed"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.account.username").value(prefix + "renamed"));
        send(get(USERS + "/{id}", id), token, null).andExpect(status().isOk());
        send(get(USERS).param("size","1").param("search","RENAMED").param("status","ACTIVE")
                .param("roleId", Long.toString(viewer)).param("warehouseId", Long.toString(warehouse)), token, null)
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(id));
        send(get(USERS).param("size", "101"), token, null).andExpect(status().isBadRequest());
        assertThat(events(id)).contains("USER_CREATED", "USER_UPDATED");
    }

    @Test
    void invalidWarehouseOnCreateRollsBackAccountAndRoles() throws Exception {
        send(post(USERS), token, create("rollback", List.of(role("VIEWER")), List.of(Long.MAX_VALUE)))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("select count(*) from users where username=?", Integer.class, prefix + "rollback"))
                .isZero();
        send(post(USERS), token, create("duplicate", List.of(role("VIEWER"), role("VIEWER")), List.of()))
                .andExpect(status().isBadRequest());
        send(post(USERS), token, Map.of("username", " ", "status", "ACTIVE", "roleIds", List.of(),
                "warehouseIds", List.of())).andExpect(status().isBadRequest());
    }

    @Test
    void statusAndPasswordResetRevokeAccessAndRefreshAndActivationDoesNotRestoreThem() throws Exception {
        var account = fixture("target", role("VIEWER"));
        var original = login(account, PASSWORD);
        send(patch(USERS + "/{id}/status", account.id()), token, Map.of("status", "INACTIVE")).andExpect(status().isOk());
        assertRevoked(original);
        send(patch(USERS + "/{id}/status", account.id()), token, Map.of("status", "ACTIVE")).andExpect(status().isOk());
        assertRevoked(original);
        var active = login(account, PASSWORD);
        send(post(USERS + "/{id}/reset-password", account.id()), active.path("accessToken").asText(),
                Map.of("newPassword", "replacement-fixture")).andExpect(status().isForbidden());
        send(post(USERS + "/{id}/reset-password", account.id()), token,
                Map.of("newPassword", "é".repeat(37))).andExpect(status().isBadRequest());
        send(post(USERS + "/{id}/reset-password", account.id()), token,
                Map.of("newPassword", "replacement-fixture")).andExpect(status().isOk());
        assertRevoked(active);
        login(account, "replacement-fixture");
        assertThat(events(account.id())).contains("USER_DEACTIVATED", "USER_ACTIVATED", "USER_PASSWORD_RESET");
        assertThat(jdbc.queryForList("""
                select concat(before_values, after_values) from audit_logs where entity_type='USER' and entity_id=?
                """, String.class, Long.toString(account.id()))).allSatisfy(value ->
                    assertThat(value).doesNotContain("replacement-fixture", PASSWORD, "$2a$"));
    }

    @Test
    void passwordResetIsTargetOnlyAndRejectedResetPreservesSessions() throws Exception {
        var target = fixture("password-target", role("VIEWER"));
        var unrelated = fixture("password-unrelated", role("VIEWER"));
        var first = login(target, PASSWORD);
        var second = login(target, PASSWORD);
        var other = login(unrelated, PASSWORD);
        String unchangedRoles = jdbc.queryForObject("select user_id::text||':'||role_id::text from user_roles where user_id=?",
                String.class, target.id());
        long version = jdbc.queryForObject("select security_version from users where id=?", Long.class, target.id());
        send(post(USERS + "/{id}/reset-password", target.id()), token,
                Map.of("newPassword", "é".repeat(37))).andExpect(status().isBadRequest());
        for (var session : List.of(first, second, other)) {
            send(get(AUTH + "/me"), session.path("accessToken").asText(), null).andExpect(status().isOk());
        }
        assertThat(jdbc.queryForObject("select security_version from users where id=?", Long.class, target.id()))
                .isEqualTo(version);
        send(post(USERS + "/{id}/reset-password", target.id()), token,
                Map.of("newPassword", "é".repeat(36))).andExpect(status().isOk());
        assertRevoked(first);
        assertRevoked(second);
        send(get(AUTH + "/me"), token, null).andExpect(status().isOk());
        send(get(AUTH + "/me"), other.path("accessToken").asText(), null).andExpect(status().isOk());
        send(post(AUTH + "/refresh"), null, Map.of("refreshToken", other.path("refreshToken").asText()))
                .andExpect(status().isOk());
        send(post(AUTH + "/login"), null, Map.of("username", target.username(), "password", PASSWORD))
                .andExpect(status().isUnauthorized());
        login(target, "é".repeat(36));
        assertThat(jdbc.queryForObject("select user_id::text||':'||role_id::text from user_roles where user_id=?",
                String.class, target.id())).isEqualTo(unchangedRoles);
        assertThat(jdbc.queryForObject("select status from users where id=?", String.class, target.id())).isEqualTo("ACTIVE");
    }

    @Test
    void unlockClearsTemporaryLockAndCounters() throws Exception {
        var account = fixture("locked", role("VIEWER"));
        jdbc.update("update users set locked_until=now()+interval '1 hour',failed_login_attempts=5 where id=?", account.id());
        send(post(AUTH + "/login"), null, Map.of("username", account.username(), "password", PASSWORD))
                .andExpect(status().isUnauthorized());
        send(post(USERS + "/{id}/unlock", account.id()), token, null).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("select failed_login_attempts from users where id=?", Integer.class, account.id()))
                .isZero();
        login(account, PASSWORD);
        assertThat(events(account.id())).contains("USER_UNLOCKED");
    }

    @Test
    void unauthorizedAccessAndLimitedDelegationAreDenied() throws Exception {
        var ordinary = fixture("ordinary", role("VIEWER"));
        var other = fixture("other");
        String ordinaryToken = login(ordinary, PASSWORD).path("accessToken").asText();
        send(post(USERS), null, create("anon", List.of(), List.of())).andExpect(status().isUnauthorized());
        send(post(USERS), ordinaryToken, create("denied", List.of(), List.of())).andExpect(status().isForbidden());
        send(get(ROLES), ordinaryToken, null).andExpect(status().isForbidden());
        long delegatedRole = customRole("delegate", "USER_ROLE_ASSIGN", "ROLE_MANAGE");
        var delegate = fixture("delegate", delegatedRole);
        String delegateToken = login(delegate, PASSWORD).path("accessToken").asText();
        send(put(USERS + "/{id}/roles", other.id()), delegateToken,
                Map.of("roleIds", List.of(role("ADMIN")))).andExpect(status().isForbidden());
        send(put(USERS + "/{id}/roles", other.id()), delegateToken,
                Map.of("roleIds", List.of(role("VIEWER")))).andExpect(status().isForbidden());
        send(put(USERS + "/{id}/roles", delegate.id()), delegateToken, Map.of("roleIds", List.of()))
                .andExpect(status().isForbidden());
        send(put(ROLES + "/{id}/permissions", delegatedRole), delegateToken, Map.of("permissionIds", List.of()))
                .andExpect(status().isForbidden());
    }

    @Test
    void protectsFinalActiveAdministratorAndAdminPermissions() throws Exception {
        send(patch(USERS + "/{id}/status", administrator.id()), token, Map.of("status", "INACTIVE"))
                .andExpect(status().isConflict());
        send(put(USERS + "/{id}/roles", administrator.id()), token, Map.of("roleIds", List.of()))
                .andExpect(status().isConflict());
        send(put(ROLES + "/{id}/permissions", role("ADMIN")), token, Map.of("permissionIds", List.of()))
                .andExpect(status().isConflict());
        send(put(ROLES + "/{id}/permissions", role("VIEWER")), token,
                Map.of("permissionIds", List.of(permission("WAREHOUSE_ACCESS_GLOBAL"))))
                .andExpect(status().isForbidden());
    }

    @Test
    void concurrentSelfDeactivationsLeaveOneActiveAdministrator() throws Exception {
        var second = fixture("second-admin", role("ADMIN"));
        String secondToken = login(second, PASSWORD).path("accessToken").asText();
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var firstRequest = pool.submit(() -> deactivateTogether(administrator.id(), token, ready, go));
            var secondRequest = pool.submit(() -> deactivateTogether(second.id(), secondToken, ready, go));
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            assertThat(List.of(firstRequest.get(20, TimeUnit.SECONDS), secondRequest.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }
        assertThat(jdbc.queryForObject("select count(*) from users where id in (?,?) and status='ACTIVE'",
                Integer.class, administrator.id(), second.id())).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void competingRoleRemovalAndStatusOperationsKeepAnAdministrator(boolean mixed) throws Exception {
        var second = fixture("concurrent-admin", role("ADMIN"));
        String secondToken = login(second, PASSWORD).path("accessToken").asText();
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var firstRequest = pool.submit(() -> {
                awaitConcurrentStart(ready, go);
                return mixed ? send(patch(USERS + "/{id}/status", second.id()), token, Map.of("status", "INACTIVE"))
                        .andReturn().getResponse().getStatus() : removeRoles(second.id(), token);
            });
            var secondRequest = pool.submit(() -> {
                awaitConcurrentStart(ready, go);
                return removeRoles(administrator.id(), secondToken);
            });
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            var statuses = List.of(firstRequest.get(20, TimeUnit.SECONDS), secondRequest.get(20, TimeUnit.SECONDS));
            assertThat(statuses.stream().filter(code -> code == 200).count()).isEqualTo(1);
            assertThat(statuses.stream().filter(code -> code != 200).toList()).allMatch(code -> code == 401 || code == 403);
        }
        assertThat(jdbc.queryForObject("""
                select count(*) from users u join user_roles r on r.user_id=u.id
                where u.id in (?,?) and u.status='ACTIVE' and r.role_id=?
                """, Integer.class, administrator.id(), second.id(), role("ADMIN"))).isEqualTo(1);
    }

    @Test
    void simultaneousBootstrapCreatesOneAdministratorAndOneAuditRecord() throws Exception {
        jdbc.update("update users set status='INACTIVE' where id=?", administrator.id());
        String username = prefix + "bootstrap";
        var config = new MapPropertySource("concurrentBootstrapFixture", Map.of(
                "app.admin.bootstrap-enabled", true, "app.admin.username", username, "app.admin.password", PASSWORD));
        environment.getPropertySources().addFirst(config);
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Void> run = () -> {
                awaitConcurrentStart(ready, go);
                bootstrap.run(null);
                return null;
            };
            var first = pool.submit(run);
            var second = pool.submit(run);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            first.get(20, TimeUnit.SECONDS);
            second.get(20, TimeUnit.SECONDS);
        } finally {
            environment.getPropertySources().remove(config.getName());
        }
        long id = jdbc.queryForObject("select id from users where username=?", Long.class, username);
        assertThat(events(id)).containsExactly("ADMIN_BOOTSTRAPPED");
        assertThat(passwords.matches(PASSWORD, jdbc.queryForObject(
                "select password_hash from users where id=?", String.class, id))).isTrue();
        var result = login(new Account(id, username), PASSWORD);
        assertThat(result.path("user").path("roles").get(0).asText()).isEqualTo("ADMIN");
    }

    @Test
    void profileUpdateCannotBindSecurityOrPersistenceFields() throws Exception {
        var target = fixture("mass-assignment", role("VIEWER"));
        String originalHash = jdbc.queryForObject("select password_hash from users where id=?", String.class, target.id());
        var profile = Map.of("username", prefix + "profile", "id", administrator.id(), "status", "INACTIVE",
                "passwordHash", "fixture-ignored", "securityVersion", 900, "roleIds", List.of(role("ADMIN")),
                "lockedUntil", "2050-01-01T00:00:00Z", "deletedAt", "2026-01-01T00:00:00Z");
        send(put(USERS + "/{id}", target.id()), token, profile).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.account.id").value(target.id()))
                .andExpect(jsonPath("$.data.account.status").value("ACTIVE"))
                .andExpect(jsonPath("$.data.roles[0].code").value("VIEWER"));
        assertThat(jdbc.queryForObject("select password_hash from users where id=?", String.class, target.id()))
                .isEqualTo(originalHash);
        assertThat(jdbc.queryForObject("select security_version from users where id=?", Long.class, target.id()))
                .isZero();
        login(new Account(target.id(), prefix + "profile"), PASSWORD);
    }

    private int removeRoles(long id, String bearer) throws Exception {
        return send(put(USERS + "/{id}/roles", id), bearer, Map.of("roleIds", List.of()))
                .andReturn().getResponse().getStatus();
    }

    private void awaitConcurrentStart(CountDownLatch ready, CountDownLatch go) throws InterruptedException {
        ready.countDown();
        if (!go.await(10, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent request did not start");
        }
    }

    @Test
    void roleReplacementAndPermissionChangesAreVisibleOnExistingToken() throws Exception {
        send(get(ROLES), token, null).andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").isNumber());
        send(get("/api/v1/permissions"), token, null).andExpect(status().isOk());
        var target = fixture("role-target");
        var session = login(target, PASSWORD);
        String bearer = session.path("accessToken").asText();
        long custom = customRole("custom", "PRODUCT_READ");
        long read = permission("PRODUCT_READ");
        send(get(ROLES + "/{id}", custom), token, null).andExpect(status().isOk());
        send(put(USERS + "/{id}/roles", target.id()), token, Map.of("roleIds", List.of(custom)))
                .andExpect(status().isOk());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.permissions[0]").value("PRODUCT_READ"));
        send(put(ROLES + "/{id}/permissions", custom), token,
                Map.of("permissionIds", List.of(read, read))).andExpect(status().isBadRequest());
        send(put(ROLES + "/{id}/permissions", custom), token, Map.of("permissionIds", List.of(Long.MAX_VALUE)))
                .andExpect(status().isNotFound());
        send(put(ROLES + "/{id}/permissions", custom), token, Map.of("permissionIds", List.of()))
                .andExpect(status().isOk());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.permissions").isEmpty());
        send(put(USERS + "/{id}/roles", target.id()), token, Map.of("roleIds", List.of()))
                .andExpect(status().isOk());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.roles").isEmpty());
        assertThat(jdbc.queryForObject("""
                select count(*) from audit_logs where action='ROLE_PERMISSIONS_CHANGED' and entity_id=?
                """, Integer.class, Long.toString(custom))).isEqualTo(1);
    }

    @Test
    void warehouseReplacementIsAtomicAndAuditedAndEmptyListRevokesScope() throws Exception {
        var target = fixture("scope", role("VIEWER"));
        String bearer = login(target, PASSWORD).path("accessToken").asText();
        long first = warehouse();
        long second = warehouse();
        var endpoint = USERS + "/{id}/warehouses";
        send(put(endpoint, target.id()), bearer, Map.of("warehouseIds", List.of(first)))
                .andExpect(status().isForbidden());
        send(put(endpoint, target.id()), token, Map.of("warehouseIds", List.of(first, second)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(2));
        send(get(endpoint, target.id()), token, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].assignedBy").value(administrator.id()));
        send(put(endpoint, target.id()), token, Map.of("warehouseIds", List.of(first, first)))
                .andExpect(status().isBadRequest());
        send(put(endpoint, target.id()), token, Map.of("warehouseIds", List.of(Long.MAX_VALUE)))
                .andExpect(status().isNotFound());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.warehouseScope.warehouseIds.length()").value(2));
        send(put(endpoint, target.id()), token, Map.of("warehouseIds", List.of(second))).andExpect(status().isOk());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.warehouseScope.warehouseIds[0]").value(second));
        send(put(endpoint, target.id()), token, Map.of("warehouseIds", List.of())).andExpect(status().isOk());
        send(get(AUTH + "/me"), bearer, null).andExpect(jsonPath("$.data.warehouseScope.warehouseIds").isEmpty());
        assertThat(jdbc.queryForList("select action from audit_logs where entity_id=? order by id", String.class,
                target.id() + ":" + first)).containsExactly("AUTH_WAREHOUSE_ACCESS_ASSIGNED", "AUTH_WAREHOUSE_ACCESS_REMOVED");
    }

    private int deactivateTogether(long id, String bearer, CountDownLatch ready, CountDownLatch go) throws Exception {
        ready.countDown();
        if (!go.await(10, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent request did not start");
        }
        return send(patch(USERS + "/{id}/status", id), bearer, Map.of("status", "INACTIVE"))
                .andReturn().getResponse().getStatus();
    }

    private void assertRevoked(JsonNode session) throws Exception {
        send(get(AUTH + "/me"), session.path("accessToken").asText(), null).andExpect(status().isUnauthorized());
        send(post(AUTH + "/refresh"), null, Map.of("refreshToken", session.path("refreshToken").asText()))
                .andExpect(status().isUnauthorized());
    }

    private Map<String, ?> create(String suffix, List<Long> roles, List<Long> warehouses) {
        return Map.of("username", prefix + suffix, "password", PASSWORD, "status", "ACTIVE",
                "roleIds", roles, "warehouseIds", warehouses);
    }

    private Account fixture(String name, long... roles) {
        String username = prefix + name;
        long id = jdbc.queryForObject("insert into users(username,password_hash) values (?,?) returning id",
                Long.class, username, passwords.encode(PASSWORD));
        for (long role : roles) {
            jdbc.update("insert into user_roles(user_id,role_id) values (?,?)", id, role);
        }
        return new Account(id, username);
    }

    private long customRole(String suffix, String... codes) {
        long id = jdbc.queryForObject("insert into roles(code,name) values (?,?) returning id",
                Long.class, prefix + suffix, suffix);
        for (String code : codes) {
            jdbc.update("insert into role_permissions(role_id,permission_id) values (?,?)", id, permission(code));
        }
        return id;
    }

    private long role(String code) {
        return jdbc.queryForObject("select id from roles where code=?", Long.class, code);
    }

    private long permission(String code) {
        return jdbc.queryForObject("select id from permissions where code=?", Long.class, code);
    }

    private long warehouse() {
        return jdbc.queryForObject("insert into warehouses(code,name) values (?, 'Fixture') returning id",
                Long.class, UUID.randomUUID().toString());
    }

    private List<String> events(long id) {
        return jdbc.queryForList("select action from audit_logs where entity_type='USER' and entity_id=?",
                String.class, Long.toString(id));
    }

    private JsonNode login(Account account, String password) throws Exception {
        return data(send(post(AUTH + "/login"), null, Map.of("username", account.username(), "password", password))
                .andExpect(status().isOk()));
    }

    private JsonNode data(ResultActions response) throws Exception {
        return json.readTree(response.andReturn().getResponse().getContentAsString()).path("data");
    }

    private ResultActions send(MockHttpServletRequestBuilder request, String bearer, Map<String, ?> body) throws Exception {
        if (bearer != null) {
            request.header(HttpHeaders.AUTHORIZATION, "Bearer " + bearer);
        }
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        return mvc.perform(request.with(http -> {
            http.setRemoteAddr("192.0.2." + CLIENTS.incrementAndGet());
            return http;
        }));
    }

    record Account(long id, String username) {}
}
