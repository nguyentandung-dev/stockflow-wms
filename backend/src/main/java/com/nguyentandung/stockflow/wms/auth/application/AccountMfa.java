package com.nguyentandung.stockflow.wms.auth.application;

import com.nguyentandung.stockflow.wms.auth.domain.User;
import com.nguyentandung.stockflow.wms.auth.infrastructure.RefreshTokenRepository;
import com.nguyentandung.stockflow.wms.auth.infrastructure.UserRepository;
import com.nguyentandung.stockflow.wms.system.application.SecurityAudit;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccountMfa {
    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final RefreshTokenRepository tokens;
    private final PasswordEncoder passwords;
    private final MfaCryptography crypto;
    private final SecurityAudit audit;

    AccountMfa(JdbcTemplate jdbc, UserRepository users, RefreshTokenRepository tokens,
            PasswordEncoder passwords, MfaCryptography crypto, SecurityAudit audit) {
        this.jdbc = jdbc;
        this.users = users;
        this.tokens = tokens;
        this.passwords = passwords;
        this.crypto = crypto;
        this.audit = audit;
    }

    public record Status(boolean available, boolean enrolled) {}
    public record Challenge(String challenge, Instant expiresAt) {
        @Override public String toString() { return "Challenge[redacted]"; }
    }
    public record Enrollment(String manualKey, Instant expiresAt) {
        @Override public String toString() { return "Enrollment[redacted]"; }
    }
    public record RecoveryCodes(List<String> codes) {
        @Override public String toString() { return "RecoveryCodes[redacted]"; }
    }

    public Status status(SessionPrincipal principal) {
        return new Status(crypto.available(), enrolled(principal.userId()));
    }

    boolean enrolled(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from mfa_enrollment where user_id=?)", Boolean.class, id));
    }

    // Caller holds the user lock and completes token issuance in the same transaction.
    Challenge challenge(User user, String binding, String remote) {
        crypto.requireAvailable();
        long id = user.getId();
        OffsetDateTime now = budget("challenge", id, remote, 3, 10, 100);
        String value = Base64.getUrlEncoder().withoutPadding().encodeToString(crypto.randomBytes(32));
        OffsetDateTime expires = now.plusMinutes(5);
        jdbc.update("""
            insert into mfa_login_challenge(user_id,digest,security_version,binding,expires_at)
            values (?,?,?,?,?) on conflict(user_id) do update set digest=excluded.digest,
                security_version=excluded.security_version,binding=excluded.binding,
                expires_at=excluded.expires_at,failed_attempts=0
            """, id, hash(value), user.getSecurityVersion(), hash(binding), expires);
        return new Challenge(value, expires.toInstant());
    }

    User proveLogin(String value, String proof, String binding, String remote) {
        byte[] digest = hash(value);
        Long id = jdbc.query("select user_id from mfa_login_challenge where digest=?",
                (rs, row) -> rs.getLong(1), digest).stream().findFirst().orElse(null);
        User user = id == null ? null : users.lockById(id).orElse(null);
        OffsetDateTime now = budget("proof", user == null ? null : id, remote, 10, 30, 300);
        if (user == null || !user.canAuthenticate(now.toInstant())) throw new AuthenticationRejected();
        var challenge = jdbc.query("""
            select binding from mfa_login_challenge where user_id=? and digest=? and security_version=?
                and expires_at>? and failed_attempts<5
            """, (rs, row) -> rs.getBytes(1), id, digest, user.getSecurityVersion(), now);
        if (challenge.isEmpty() || !MessageDigest.isEqual(challenge.getFirst(), hash(binding))) {
            throw new AuthenticationRejected();
        }
        Factor factor = factor(id);
        if (factor == null) throw new AuthenticationRejected();
        // Decrypt even for recovery-code sign-in so a missing or wrong seed key fails closed.
        byte[] seed = crypto.decrypt(id, factor.keyId(), factor.encrypted());
        boolean accepted;
        try {
            if (proof.matches("[0-9a-fA-F]{32}")) {
                accepted = jdbc.update("delete from mfa_recovery_code where user_id=? and digest=?",
                        id, crypto.recoveryDigest(id, proof.toLowerCase(Locale.ROOT))) == 1;
            } else {
                accepted = consumeStep(id, seed, factor.step(), proof, now);
            }
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
        if (!accepted) {
            jdbc.update("update mfa_login_challenge set failed_attempts=failed_attempts+1 where user_id=?", id);
            throw new AuthenticationRejected();
        }
        jdbc.update("delete from mfa_login_challenge where user_id=?", id);
        audit.record(id, "AUTH_MFA_LOGIN");
        return user;
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public Enrollment startEnrollment(SessionPrincipal principal, String password, String remote) {
        User user = lock(principal);
        long id = user.getId();
        OffsetDateTime expires = factorBudget(id, remote).plusMinutes(5);
        requirePassword(user, password);
        if (enrolled(id)) throw new AuthenticationRejected();
        byte[] seed = crypto.randomBytes(20);
        try {
            jdbc.update("""
                insert into mfa_pending_enrollment(user_id,family_id,security_version,key_id,encrypted_seed,expires_at)
                values (?,?,?,?,?,?) on conflict(user_id) do update set family_id=excluded.family_id,
                    security_version=excluded.security_version,key_id=excluded.key_id,encrypted_seed=excluded.encrypted_seed,
                    expires_at=excluded.expires_at,failed_attempts=0
                """, id, principal.familyId(), user.getSecurityVersion(), crypto.keyId(), crypto.encrypt(id, seed), expires);
            return new Enrollment(MfaCryptography.base32(seed), expires.toInstant());
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public RecoveryCodes confirmEnrollment(SessionPrincipal principal, String code, String remote) {
        User user = lock(principal);
        long id = user.getId();
        OffsetDateTime now = factorBudget(id, remote);
        if (enrolled(id)) throw new AuthenticationRejected();
        var pending = jdbc.query("""
            select key_id,encrypted_seed from mfa_pending_enrollment
            where user_id=? and family_id=? and security_version=? and expires_at>? and failed_attempts<5
            """, (rs, row) -> new Factor(rs.getString(1), rs.getBytes(2), -1),
                id, principal.familyId(), user.getSecurityVersion(), now);
        if (pending.isEmpty()) throw new AuthenticationRejected();
        Factor f = pending.getFirst();
        long step = acceptedStep(id, f, code, now);
        if (step < 0) {
            jdbc.update("update mfa_pending_enrollment set failed_attempts=failed_attempts+1 where user_id=?", id);
            throw new AuthenticationRejected();
        }
        jdbc.update("insert into mfa_enrollment(user_id,key_id,encrypted_seed,last_step) values (?,?,?,?)",
                id, f.keyId(), f.encrypted(), step);
        RecoveryCodes codes = replaceCodes(id);
        invalidate(id, now, "AUTH_MFA_ENABLED");
        return codes;
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public void disable(SessionPrincipal principal, String password, String code, String remote) {
        User user = lock(principal);
        OffsetDateTime now = factorBudget(user.getId(), remote);
        requireFactor(user, password, code, now);
        jdbc.update("delete from mfa_recovery_code where user_id=?", user.getId());
        jdbc.update("delete from mfa_enrollment where user_id=?", user.getId());
        invalidate(user.getId(), now, "AUTH_MFA_DISABLED");
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public RecoveryCodes regenerate(SessionPrincipal principal, String password, String code, String remote) {
        User user = lock(principal);
        OffsetDateTime now = factorBudget(user.getId(), remote);
        requireFactor(user, password, code, now);
        var codes = replaceCodes(user.getId());
        audit.record(user.getId(), "AUTH_MFA_CODES_REGENERATED");
        return codes;
    }

    private void requireFactor(User user, String password, String proof, OffsetDateTime now) {
        requirePassword(user, password);
        Factor factor = factor(user.getId());
        if (factor == null) throw new AuthenticationRejected();
        long step = acceptedStep(user.getId(), factor, proof, now);
        if (step < 0 || !consumeAcceptedStep(user.getId(), step)) throw new AuthenticationRejected();
    }

    private long acceptedStep(long id, Factor factor, String code, OffsetDateTime now) {
        byte[] seed = crypto.decrypt(id, factor.keyId(), factor.encrypted());
        try { return findStep(seed, factor.step(), code, now); }
        finally { Arrays.fill(seed, (byte) 0); }
    }

    private static long findStep(byte[] seed, long lastStep, String proof, OffsetDateTime now) {
        if (!proof.matches("[0-9]{6}")) return -1;
        long current = now.toEpochSecond() / 30;
        byte[] actual = proof.getBytes(StandardCharsets.US_ASCII);
        long matched = -1;
        for (long step = current - 1; step <= current + 1; step++) {
            byte[] expected = MfaCryptography.totp(seed, step).getBytes(StandardCharsets.US_ASCII);
            if (MessageDigest.isEqual(expected, actual) && step > lastStep) matched = step;
        }
        return matched;
    }

    private boolean consumeStep(long id, byte[] seed, long last, String proof, OffsetDateTime now) {
        long step = findStep(seed, last, proof, now);
        return step >= 0 && consumeAcceptedStep(id, step);
    }

    private boolean consumeAcceptedStep(long id, long step) {
        return jdbc.update("update mfa_enrollment set last_step=? where user_id=? and last_step<?", step, id, step) == 1;
    }

    private Factor factor(long id) {
        return jdbc.query("select key_id,encrypted_seed,last_step from mfa_enrollment where user_id=?",
                (rs, row) -> new Factor(rs.getString(1), rs.getBytes(2), rs.getLong(3)), id)
                .stream().findFirst().orElse(null);
    }

    private RecoveryCodes replaceCodes(long id) {
        jdbc.update("delete from mfa_recovery_code where user_id=?", id);
        List<String> list = new ArrayList<>();
        for (int n = 0; n < 10; n++) {
            String code = crypto.recoveryCode();
            jdbc.update("insert into mfa_recovery_code(user_id,digest) values (?,?)", id, crypto.recoveryDigest(id, code));
            list.add(code);
        }
        return new RecoveryCodes(List.copyOf(list));
    }

    private void invalidate(long id, OffsetDateTime now, String action) {
        jdbc.update("update users set security_version=security_version+1 where id=?", id);
        tokens.revokeAll(id, now.toInstant());
        jdbc.update("delete from mfa_login_challenge where user_id=?", id);
        jdbc.update("delete from mfa_pending_enrollment where user_id=?", id);
        audit.record(id, action);
    }

    private User lock(SessionPrincipal principal) {
        User user = users.lockById(principal.userId()).orElseThrow(AuthenticationRejected::new);
        if (!tokens.isSessionActive(principal.userId(), principal.familyId(), principal.securityVersion(), Instant.now())) {
            throw new AuthenticationRejected();
        }
        return user;
    }

    private void requirePassword(User user, String password) {
        if (!passwords.matches(password, user.getPasswordHash())) throw new AuthenticationRejected();
    }

    private OffsetDateTime factorBudget(long id, String remote) {
        return budget("factor", id, remote, 10, 30, 300);
    }

    private OffsetDateTime budget(String operation, Long id, String remote, int account, int network, int global) {
        jdbc.queryForObject("select id from mfa_budget_lock where id=1 for update", Integer.class);
        OffsetDateTime now = jdbc.queryForObject("select clock_timestamp()", OffsetDateTime.class);
        jdbc.update("delete from mfa_budget_event where occurred_at<=?", now.minusMinutes(15));
        String remoteKey = java.util.HexFormat.of().formatHex(hash(remote));
        var counts = jdbc.queryForObject("""
            select count(*), count(*) filter (where user_id=cast(? as bigint)), count(*) filter (where remote_key=?)
            from mfa_budget_event where operation=?
            """, (rs, row) -> new int[] {rs.getInt(1), rs.getInt(2), rs.getInt(3)}, id, remoteKey, operation);
        if (counts[0] >= global || counts[1] >= account || counts[2] >= network) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        }
        jdbc.update("insert into mfa_budget_event(operation,user_id,remote_key,occurred_at) values (?,?,?,?)",
                operation, id, remoteKey, now);
        return now;
    }

    private static byte[] hash(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private record Factor(String keyId, byte[] encrypted, long step) {}
}
