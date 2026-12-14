package com.nguyentandung.stockflow.wms.auth.application;

import static org.springframework.http.HttpStatus.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccountEmailService {
    private static final String PURPOSE = "VERIFY_ACCOUNT_EMAIL";
    private static final Pattern ADDRESS = Pattern.compile(
            "[A-Za-z0-9_+%-]+(?:[.][A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(?:[.][A-Za-z0-9-]+)*[.]invalid",
            Pattern.CASE_INSENSITIVE);
    private final JdbcTemplate jdbc;
    private final EmailDelivery delivery;
    private final boolean captureEnabled;
    private final SecureRandom random = new SecureRandom();

    public AccountEmailService(JdbcTemplate jdbc, EmailDelivery delivery,
            @Value("${stockflow.email.local-capture:false}") boolean captureEnabled) {
        this.jdbc = jdbc;
        this.delivery = delivery;
        this.captureEnabled = captureEnabled;
    }

    public record View(boolean captureEnabled, String verifiedAddress, String pendingAddress) {}

    public View get(long userId) {
        return jdbc.queryForObject("""
            select a.verified_address, v.address from users u
            left join account_email a on a.user_id=u.id
            left join email_verification v on v.user_id=u.id and v.expires_at>now()
                and v.security_version=u.security_version
            where u.id=?
            """, (rs, n) -> new View(captureEnabled, rs.getString(1), rs.getString(2)), userId);
    }

    /** Identity lookup only. Future recovery must enforce account and MFA policy independently. */
    public Optional<String> verifiedAddress(long userId) {
        return jdbc.query("select verified_address from account_email where user_id=?",
                (rs, n) -> rs.getString(1), userId).stream().filter(java.util.Objects::nonNull).findFirst();
    }

    @Transactional
    public View request(SessionPrincipal principal, String input, String language, String remoteAddress) {
        requireCapture();
        String address = input.strip();
        if (address.length() > 254 || address.indexOf('@') > 64 || !ADDRESS.matcher(address).matches()) {
            throw new ResponseStatusException(BAD_REQUEST);
        }
        lockAccount(principal);
        limit("account:" + principal.userId(), 5);
        limit("address:" + address.toLowerCase(Locale.ROOT), 10);
        limit("ip:" + remoteAddress, 30);
        var expires = OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(15);
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String proof = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        jdbc.update("""
            insert into email_verification(user_id,address,digest,security_version,expires_at)
            values (?,?,?,?,?) on conflict(user_id) do update set address=excluded.address,
                digest=excluded.digest,attempts=0,security_version=excluded.security_version,expires_at=excluded.expires_at
            """, principal.userId(), address, digest(proof), principal.securityVersion(), expires);
        boolean vi = "vi".equals(language);
        delivery.enqueue(principal.userId(), PURPOSE, address,
                vi ? "Xác minh email StockFlow" : "Verify your StockFlow email",
                (vi ? "Dán mã này vào trang Tài khoản trong vòng 15 phút: "
                    : "Paste this code on the Account page within 15 minutes: ") + proof, expires);
        return get(principal.userId());
    }

    @Transactional(noRollbackFor = InvalidProof.class)
    public View verify(SessionPrincipal principal, String proof) {
        requireCapture();
        lockAccount(principal);
        var pending = jdbc.query("""
            select address,digest from email_verification
            where user_id=? and security_version=? and attempts<8 and expires_at>clock_timestamp()
            """, (rs, n) -> new Pending(rs.getString(1), rs.getBytes(2)),
                principal.userId(), principal.securityVersion());
        if (pending.isEmpty()) throw new InvalidProof();
        if (!MessageDigest.isEqual(pending.getFirst().digest(), digest(proof))) {
            jdbc.update("update email_verification set attempts=attempts+1 where user_id=?", principal.userId());
            throw new InvalidProof();
        }
        try {
            jdbc.update("""
                insert into account_email(user_id,verified_address) values (?,?)
                on conflict(user_id) do update set verified_address=excluded.verified_address
                """, principal.userId(), pending.getFirst().address());
        } catch (DuplicateKeyException failure) {
            throw new ResponseStatusException(CONFLICT, "Email could not be verified");
        }
        jdbc.update("delete from email_verification where user_id=?", principal.userId());
        jdbc.update("delete from local_mail_capture where user_id=? and purpose=?", principal.userId(), PURPOSE);
        return get(principal.userId());
    }

    private void lockAccount(SessionPrincipal principal) {
        long version = jdbc.queryForObject("select security_version from users where id=? for update",
                Long.class, principal.userId());
        if (version != principal.securityVersion()) throw new ResponseStatusException(UNAUTHORIZED);
    }

    private void requireCapture() {
        if (!captureEnabled) throw new ResponseStatusException(SERVICE_UNAVAILABLE);
    }

    private void limit(String key, int budget) {
        int count = jdbc.queryForObject("""
            insert into email_request_budget(bucket, window_start, requests)
            values (?,date_trunc('minute',now()),1)
            on conflict(bucket) do update set window_start=excluded.window_start,
                requests=case when email_request_budget.window_start=excluded.window_start
                    then email_request_budget.requests+1 else 1 end
            returning requests
            """, Integer.class, Base64.getEncoder().encodeToString(digest(key)));
        if (count > budget) throw new ResponseStatusException(TOO_MANY_REQUESTS);
    }

    private static byte[] digest(String proof) {
        try {
            return MessageDigest.getInstance("SHA-256")
                    .digest((PURPOSE + ":" + proof).getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static final class InvalidProof extends ResponseStatusException {
        InvalidProof() {
            super(BAD_REQUEST);
        }
    }

    private record Pending(String address, byte[] digest) {}
}
