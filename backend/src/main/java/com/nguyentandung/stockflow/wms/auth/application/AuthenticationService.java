package com.nguyentandung.stockflow.wms.auth.application;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;

import com.nguyentandung.stockflow.wms.auth.domain.User;
import com.nguyentandung.stockflow.wms.auth.infrastructure.RefreshTokenRepository;
import com.nguyentandung.stockflow.wms.auth.infrastructure.UserRepository;
import com.nguyentandung.stockflow.wms.auth.infrastructure.security.AccessTokenIssuer;
import com.nguyentandung.stockflow.wms.system.application.SecurityAudit;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AuthenticationService {
    private final DatabaseUserDetailsService accountDetails;
    private final UserRepository users;
    private final RefreshTokenRepository tokens;
    private final RefreshTokenService refreshTokens;
    private final AccessTokenIssuer accessTokens;
    private final PasswordEncoder passwords;
    private final SecurityAudit audit;
    private final AccountProtectionProperties settings;
    private final PermissionResolver permissions;
    private final WarehouseAccessService warehouseAccess;
    private final String unknownAccountHash;
    private final AccountMfa mfa;

    AuthenticationService(DatabaseUserDetailsService accountDetails, UserRepository users, RefreshTokenRepository tokens,
            RefreshTokenService refreshTokens, AccessTokenIssuer accessTokens, PasswordEncoder passwords,
            SecurityAudit audit, AccountProtectionProperties settings, PermissionResolver permissions,
            WarehouseAccessService warehouseAccess, AccountMfa mfa) {
        this.accountDetails = accountDetails;
        this.users = users;
        this.tokens = tokens;
        this.refreshTokens = refreshTokens;
        this.accessTokens = accessTokens;
        this.passwords = passwords;
        this.audit = audit;
        this.settings = settings;
        this.permissions = permissions;
        this.warehouseAccess = warehouseAccess;
        this.mfa = mfa;
        this.unknownAccountHash = passwords.encode(UUID.randomUUID().toString());
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public LoginOutcome login(String username, String password, String binding, String remote) {
        DatabaseUserDetailsService.AccountDetails details;
        try {
            details = accountDetails.loadUserByUsername(username);
        } catch (UsernameNotFoundException exception) {
            passwords.matches(password, unknownAccountHash);
            audit.record(null, "AUTH_LOGIN_FAILURE");
            throw new AuthenticationRejected();
        }
        User user = details.account();
        boolean matches = passwords.matches(password, details.getPassword());
        Instant now = Instant.now();
        if (!user.canAuthenticate(now) || !matches) {
            audit.record(user.getId(), "AUTH_LOGIN_FAILURE");
            if (user.canAuthenticate(now)) {
                recordFailedAttempt(user, now);
            }
            throw new AuthenticationRejected();
        }
        user.setFailedLoginAttempts(0);
        user.setLockedUntil(null);
        if (mfa.enrolled(user.getId())) return new LoginOutcome(null, mfa.challenge(user, binding, remote));
        audit.record(user.getId(), "AUTH_LOGIN_SUCCESS");
        return new LoginOutcome(response(user, refreshTokens.open(user, now, false)), null);
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public LoginResponse completeMfa(String challenge, String proof, String binding, String remote) {
        User user = mfa.proveLogin(challenge, proof, binding, remote);
        audit.record(user.getId(), "AUTH_LOGIN_SUCCESS");
        return response(user, refreshTokens.open(user, Instant.now(), true));
    }

    public record LoginOutcome(LoginResponse session, AccountMfa.Challenge challenge) {
        @Override public String toString() { return "LoginOutcome[redacted]"; }
    }

    private void recordFailedAttempt(User user, Instant now) {
        int attempts = user.getLockedUntil() == null ? user.getFailedLoginAttempts() + 1 : 1;
        user.setFailedLoginAttempts(attempts);
        user.setLockedUntil(null);
        if (attempts >= settings.maxFailedAttempts()) {
            user.setLockedUntil(now.plus(settings.lockDuration()));
            tokens.revokeAll(user.getId(), now);
            audit.record(user.getId(), "AUTH_ACCOUNT_LOCKED");
        }
    }

    @Transactional(noRollbackFor = AuthenticationRejected.class)
    public LoginResponse refresh(String refreshToken) {
        var rotated = refreshTokens.rotate(refreshToken);
        return response(rotated.user(), rotated.token());
    }

    @Transactional(readOnly = true)
    public CurrentUserResponse me(SessionPrincipal principal) {
        requireSession(principal);
        return describe(users.findById(principal.userId()).orElseThrow(AuthenticationRejected::new), principal.grants());
    }

    @Transactional
    public void logout(SessionPrincipal principal) {
        lockSession(principal);
        tokens.revokeFamily(principal.userId(), principal.familyId(), Instant.now());
        audit.record(principal.userId(), "AUTH_LOGOUT");
    }

    @Transactional
    public void logoutByRefreshToken(String refreshToken) {
        refreshTokens.revokeBrowserFamily(refreshToken);
    }

    @Transactional
    public void logoutAll(SessionPrincipal principal) {
        logoutAll(principal, null);
    }

    @Transactional
    public void logoutAll(SessionPrincipal principal, String browserToken) {
        lockSession(principal);
        if (browserToken != null) {
            refreshTokens.requireCurrentBrowserToken(principal, browserToken);
        }
        tokens.revokeAll(principal.userId(), Instant.now());
        audit.record(principal.userId(), "AUTH_LOGOUT_ALL");
    }

    @Transactional
    public void changePassword(SessionPrincipal principal, String currentPassword, String newPassword) {
        changePassword(principal, currentPassword, newPassword, null);
    }

    @Transactional
    public void changePassword(SessionPrincipal principal, String currentPassword, String newPassword,
            String browserToken) {
        User user = lockSession(principal);
        if (browserToken != null) {
            refreshTokens.requireCurrentBrowserToken(principal, browserToken);
        }
        if (!passwords.matches(currentPassword, user.getPasswordHash())) {
            throw new AuthenticationRejected();
        }
        if (!validNewPassword(newPassword)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        user.setPasswordHash(passwords.encode(newPassword));
        // The database trigger advances the version and revokes all refresh families atomically.
        audit.record(user.getId(), "AUTH_PASSWORD_CHANGED");
    }

    static boolean validNewPassword(String password) {
        return password.length() >= 12 && !password.isBlank()
                && password.getBytes(StandardCharsets.UTF_8).length <= 72;
    }

    private User lockSession(SessionPrincipal principal) {
        User user = users.lockById(principal.userId()).orElseThrow(AuthenticationRejected::new);
        requireSession(principal);
        return user;
    }

    private void requireSession(SessionPrincipal principal) {
        if (!tokens.isSessionActive(principal.userId(), principal.familyId(), principal.securityVersion(), Instant.now())) {
            throw new AuthenticationRejected();
        }
    }

    private LoginResponse response(User user, RefreshTokenService.Issued refresh) {
        var access = accessTokens.issue(new SessionPrincipal(user.getId(), refresh.family(), user.getSecurityVersion()));
        return new LoginResponse(access.getTokenValue(), "Bearer", access.getExpiresAt(), refresh.value(),
                refresh.expiresAt(), describe(user, permissions.resolveAccount(user.getId())));
    }

    private CurrentUserResponse describe(User user, AuthorizationGrants grants) {
        return new CurrentUserResponse(user.getId(), user.getUsername(), grants.roles(), grants.permissions(),
                warehouseAccess.resolve(user.getId(), grants));
    }
}
