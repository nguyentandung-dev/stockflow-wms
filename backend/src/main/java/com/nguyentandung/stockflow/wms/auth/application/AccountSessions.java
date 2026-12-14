package com.nguyentandung.stockflow.wms.auth.application;

import com.nguyentandung.stockflow.wms.auth.infrastructure.RefreshTokenRepository;
import com.nguyentandung.stockflow.wms.auth.infrastructure.UserRepository;
import com.nguyentandung.stockflow.wms.system.application.SecurityAudit;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountSessions {
    private final UserRepository users;
    private final RefreshTokenRepository tokens;
    private final JdbcTemplate jdbc;
    private final SecurityAudit audit;

    public AccountSessions(UserRepository users, RefreshTokenRepository tokens, JdbcTemplate jdbc, SecurityAudit audit) {
        this.users = users;
        this.tokens = tokens;
        this.jdbc = jdbc;
        this.audit = audit;
    }

    public record Session(UUID id, boolean current, Instant startedAt, Instant lastActiveAt) {}

    @Transactional
    public List<Session> list(SessionPrincipal principal) {
        lock(principal);
        return jdbc.query("""
            select family_id, min(created_at) as started, max(created_at) as active
            from refresh_tokens
            where user_id=? and family_id in (
                select family_id from refresh_tokens where user_id=? and revoked_at is null and expires_at>now())
            group by family_id order by (family_id=?) desc, active desc, family_id
            """, (rs, row) -> new Session(rs.getObject("family_id", UUID.class),
                principal.familyId().equals(rs.getObject("family_id", UUID.class)),
                rs.getTimestamp("started").toInstant().truncatedTo(ChronoUnit.MINUTES),
                rs.getTimestamp("active").toInstant().truncatedTo(ChronoUnit.MINUTES)),
            principal.userId(), principal.userId(), principal.familyId());
    }

    @Transactional
    public void revoke(SessionPrincipal principal, UUID family) {
        lock(principal);
        if (tokens.revokeFamily(principal.userId(), family, Instant.now()) > 0) {
            audit.record(principal.userId(), "AUTH_SESSION_REVOKED");
        }
    }

    private void lock(SessionPrincipal principal) {
        users.lockById(principal.userId()).orElseThrow(AuthenticationRejected::new);
        if (!tokens.isSessionActive(principal.userId(), principal.familyId(), principal.securityVersion(), Instant.now())) {
            throw new AuthenticationRejected();
        }
    }
}
