package com.nguyentandung.stockflow.wms.auth.application;

import com.nguyentandung.stockflow.wms.auth.domain.User;
import com.nguyentandung.stockflow.wms.auth.infrastructure.UserRepository;
import com.nguyentandung.stockflow.wms.system.application.SecurityAudit;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.Locale;
import java.util.Optional;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.dao.DataAccessException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PasswordRecoveryService {
    private static final String PURPOSE = "PASSWORD_RECOVERY";
    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final AccountEmailService emails;
    private final EmailDelivery delivery;
    private final PasswordEncoder passwords;
    private final SecurityAudit audit;
    private final boolean captureEnabled;
    private final SecureRandom random = new SecureRandom();
    // Restart invalidates outstanding proofs. The database alone cannot verify guessed codes.
    private final SecretKeySpec key = new SecretKeySpec(random.generateSeed(32), "HmacSHA256");

    public PasswordRecoveryService(JdbcTemplate jdbc, UserRepository users, AccountEmailService emails,
            EmailDelivery delivery, PasswordEncoder passwords, SecurityAudit audit,
            @Value("${stockflow.email.local-capture:false}") boolean captureEnabled) {
        this.jdbc = jdbc;
        this.users = users;
        this.emails = emails;
        this.delivery = delivery;
        this.passwords = passwords;
        this.audit = audit;
        this.captureEnabled = captureEnabled;
    }

    @Transactional
    public void request(String input, String language, String remote) {
        OffsetDateTime now = begin();
        String normalized = normalize(input);
        String addressKey = budgetKey(normalized);
        Long id = findAccount(normalized);
        if (count("request", null, null, null) >= 100 || count("request", null, addressKey, null) >= 3 ||
                count("request", null, null, remote) >= 10 ||
                (id != null && count("request", id, null, null) >= 3)) return;
        record("request", id, addressKey, remote, now);
        if (!captureEnabled || id == null) return;

        var account = users.lockById(id).orElse(null);
        String address = emails.verifiedAddress(id).orElse(null);
        if (account == null || !account.canAuthenticate(now.toInstant()) ||
                address == null || !normalize(address).equals(normalized)) return;
        var existing = jdbc.query("select issued_at,code_digest from password_recovery where user_id=?",
                (rs, row) -> new Issued(rs.getObject(1, OffsetDateTime.class), rs.getBytes(2)), id);
        if (!existing.isEmpty() && existing.getFirst().at().plusSeconds(60).isAfter(now)) return;

        String code;
        byte[] proof;
        do {
            code = String.format(Locale.ROOT, "%08d", random.nextInt(100_000_000));
            proof = digest("code:" + id, code);
        } while (!existing.isEmpty() && MessageDigest.isEqual(proof, existing.getFirst().digest()));
        queue(id, address, account.getSecurityVersion(), language, code, proof, now);
    }

    private void queue(long id, String address, long version, String language, String code, byte[] proof,
            OffsetDateTime now) {
        var expires = now.plusMinutes(10);
        boolean vi = "vi".equals(language);
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            // Keep the rate-limit event even when transactional local capture fails.
            var savepoint = connection.setSavepoint();
            try {
                jdbc.update("""
                    insert into password_recovery(user_id,address,security_version,code_digest,code_expires_at,issued_at)
                    values (?,?,?,?,?,?) on conflict(user_id) do update set address=excluded.address,
                        security_version=excluded.security_version,code_digest=excluded.code_digest,
                        code_expires_at=excluded.code_expires_at,issued_at=excluded.issued_at,
                        failed_attempts=0,grant_digest=null,grant_expires_at=null
                    """, id, address, version, proof, expires, now);
                delivery.enqueue(id, PURPOSE, address,
                        vi ? "Khôi phục mật khẩu StockFlow" : "StockFlow password recovery",
                        (vi ? "Nhập mã khôi phục trong vòng 10 phút: "
                            : "Enter this recovery code within 10 minutes: ") + code, expires);
            } catch (DataAccessException unavailable) {
                connection.rollback(savepoint);
                // Invalidate any prior proof for this account when a replacement could not be captured.
                jdbc.update("delete from password_recovery where user_id=?", id);
                deleteCapture(id);
            }
            connection.releaseSavepoint(savepoint);
            return null;
        });
    }

    @Transactional
    public Optional<String> check(String input, String code, String remote) {
        OffsetDateTime now = begin();
        if (!captureEnabled || count("check", null, null, null) >= 300) return Optional.empty();
        Long id = findAccount(normalize(input));
        if (count("failure", null, null, remote) >= 30 ||
                (id != null && count("failure", id, null, null) >= 10)) return Optional.empty();
        record("check", id, null, remote, now);
        User account = id == null ? null : users.lockById(id).orElse(null);
        Challenge pending = active(account, now);
        byte[] candidate = digest("code:"+id, code);
        boolean live = pending != null && pending.codeExpires().isAfter(now) && pending.attempts() < 5;
        if (!live || !MessageDigest.isEqual(pending.digest(), candidate)) {
            if (live) jdbc.update("update password_recovery set failed_attempts=failed_attempts+1 where user_id=?", id);
            record("failure", id, null, remote, now);
            return Optional.empty();
        }

        String grant = Base64.getUrlEncoder().withoutPadding().encodeToString(random.generateSeed(32));
        jdbc.update("""
            update password_recovery set code_expires_at=?,grant_digest=?,grant_expires_at=? where user_id=?
            """, now, digest("grant", grant), now.plusMinutes(5), id);
        deleteCapture(id);
        return Optional.of(grant);
    }

    @Transactional
    public boolean reset(String grant, String password) {
        if (!captureEnabled || !AuthenticationService.validNewPassword(password)) return false;
        OffsetDateTime now = begin();
        var matches = jdbc.query("""
            select user_id from password_recovery where grant_digest=? and grant_expires_at>?
            """, (rs, row) -> rs.getLong(1), digest("grant", grant), now);
        if (matches.isEmpty()) return false;
        long id = matches.getFirst();
        var account = users.lockById(id).orElse(null);
        if (active(account, now) == null) return false;
        account.setPasswordHash(passwords.encode(password));
        // The existing password-change trigger revokes only this account's sessions.
        jdbc.update("delete from password_recovery where user_id=?", id);
        deleteCapture(id);
        audit.record(id, "AUTH_PASSWORD_RECOVERED");
        return true;
    }

    private Challenge active(User account, OffsetDateTime now) {
        if (account == null || !account.canAuthenticate(now.toInstant())) return null;
        String address = emails.verifiedAddress(account.getId()).orElse(null);
        return jdbc.query("""
            select code_digest,code_expires_at,failed_attempts from password_recovery
            where user_id=? and address=? and security_version=?
            """, (rs, row) -> new Challenge(rs.getBytes(1), rs.getObject(2, OffsetDateTime.class), rs.getInt(3)),
                account.getId(), address, account.getSecurityVersion()).stream().findFirst().orElse(null);
    }

    private OffsetDateTime begin() {
        // A recovery-only lock keeps aggregate rolling limits exact across concurrent requests.
        jdbc.queryForObject("select id from recovery_budget_lock where id=1 for update", Integer.class);
        var now = jdbc.queryForObject("select clock_timestamp()", OffsetDateTime.class);
        jdbc.update("delete from recovery_budget_event where occurred_at <= ?", now.minusMinutes(15));
        jdbc.update("""
            delete from password_recovery where code_expires_at <= ?
                and (grant_expires_at is null or grant_expires_at <= ?)
            """, now.minusMinutes(15), now);
        return now;
    }

    private Long findAccount(String address) {
        if (address.length() > 254 || !address.endsWith(".invalid")) return null;
        return jdbc.query("select user_id from account_email where lower(verified_address collate \"C\")=?",
                (rs, row) -> rs.getLong(1), address).stream().findFirst().orElse(null);
    }

    private int count(String kind, Long id, String address, String remote) {
        if (id != null) return jdbc.queryForObject(
                "select count(*) from recovery_budget_event where kind=? and account_id=?", Integer.class, kind, id);
        if (address != null) return jdbc.queryForObject(
                "select count(*) from recovery_budget_event where kind=? and address_key=?", Integer.class, kind, address);
        if (remote != null) return jdbc.queryForObject(
                "select count(*) from recovery_budget_event where kind=? and remote_key=?", Integer.class, kind, remote);
        return jdbc.queryForObject("select count(*) from recovery_budget_event where kind=?", Integer.class, kind);
    }

    private void record(String kind, Long id, String address, String remote, OffsetDateTime now) {
        jdbc.update("insert into recovery_budget_event(kind,account_id,address_key,remote_key,occurred_at) values (?,?,?,?,?)",
                kind, id, address, remote, now);
    }

    private void deleteCapture(long id) {
        jdbc.update("delete from local_mail_capture where user_id=? and purpose=?", id, PURPOSE);
    }

    private static String normalize(String input) {
        return input.strip().toLowerCase(Locale.ROOT);
    }

    private static String budgetKey(String value) {
        try {
            return java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private byte[] digest(String purpose, String value) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            return mac.doFinal((purpose + ":" + value).getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private record Issued(OffsetDateTime at, byte[] digest) {}

    private record Challenge(byte[] digest, OffsetDateTime codeExpires, int attempts) {}
}
