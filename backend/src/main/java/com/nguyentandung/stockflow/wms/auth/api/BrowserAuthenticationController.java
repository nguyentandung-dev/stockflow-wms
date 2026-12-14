package com.nguyentandung.stockflow.wms.auth.api;

import java.time.Duration;
import java.time.Instant;

import com.nguyentandung.stockflow.wms.auth.application.AuthenticationRateLimiter;
import com.nguyentandung.stockflow.wms.auth.application.AuthenticationService;
import com.nguyentandung.stockflow.wms.auth.application.CurrentUserResponse;
import com.nguyentandung.stockflow.wms.auth.application.LoginResponse;
import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping(BrowserSessionCookies.PATH)
class BrowserAuthenticationController {
    private final AuthenticationService authentication;
    private final AuthenticationRateLimiter limiter;
    private final BrowserSessionCookies cookies;

    BrowserAuthenticationController(AuthenticationService authentication, AuthenticationRateLimiter limiter,
            BrowserSessionCookies cookies) {
        this.authentication = authentication;
        this.limiter = limiter;
        this.cookies = cookies;
    }

    @GetMapping("/csrf")
    ApiResponse<CsrfResponse> csrf(HttpServletRequest request, HttpServletResponse response) {
        return ApiResponse.success("Browser request token issued", new CsrfResponse(cookies.issueCsrf(request, response)));
    }

    @PostMapping(value = "/login", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<?> login(@Valid @RequestBody AuthenticationController.LoginRequest input,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        limiter.checkLogin(request.getRemoteAddr());
        AuthenticationController.requirePasswordInput(input.password());
        String previous = cookies.refreshToken(request);
        var outcome = authentication.login(input.username(), input.password(), binding(request), request.getRemoteAddr());
        if (outcome.challenge() != null) return ApiResponse.success("MFA required", outcome.challenge());
        if (previous != null) authentication.logoutByRefreshToken(previous);
        return session(outcome.session(), response);
    }

    @PostMapping("/mfa/verify")
    ApiResponse<BrowserSession> verifyMfa(@Valid @RequestBody AuthenticationController.MfaProof input,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        String previous = cookies.refreshToken(request);
        LoginResponse session = authentication.completeMfa(input.challenge(), input.proof(),
                binding(request), request.getRemoteAddr());
        if (previous != null) {
            authentication.logoutByRefreshToken(previous);
        }
        return session(session, response);
    }

    private static String binding(HttpServletRequest request) {
        return "browser:" + request.getHeader("X-StockFlow-CSRF");
    }

    @PostMapping("/refresh")
    ApiResponse<BrowserSession> refresh(HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        limiter.checkRefresh(request.getRemoteAddr());
        try {
            return session(authentication.refresh(cookies.requireRefreshToken(request)), response);
        } catch (ResponseStatusException failure) {
            if (failure.getStatusCode().value() == HttpStatus.UNAUTHORIZED.value()) {
                cookies.clear(response);
            }
            throw failure;
        }
    }

    @PostMapping("/logout")
    ApiResponse<Void> logout(HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        String refreshToken = cookies.refreshToken(request);
        if (refreshToken != null) {
            authentication.logoutByRefreshToken(refreshToken);
        }
        cookies.clear(response);
        return ApiResponse.success("Session revoked", null);
    }

    @PostMapping("/logout-all")
    ApiResponse<Void> logoutAll(@AuthenticationPrincipal SessionPrincipal principal,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        authentication.logoutAll(principal, cookies.requireRefreshToken(request));
        cookies.clear(response);
        return ApiResponse.success("Sessions revoked", null);
    }

    @PostMapping(value = "/change-password", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<Void> changePassword(@AuthenticationPrincipal SessionPrincipal principal,
            @RequestBody AuthenticationController.ChangePasswordRequest input,
            HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        AuthenticationController.requirePasswordInput(input.currentPassword());
        AuthenticationController.requirePasswordInput(input.newPassword());
        authentication.changePassword(principal, input.currentPassword(), input.newPassword(),
                cookies.requireRefreshToken(request));
        cookies.clear(response);
        return ApiResponse.success("Password changed", null);
    }

    private ApiResponse<BrowserSession> session(LoginResponse session, HttpServletResponse response) {
        cookies.writeRefresh(response, session.refreshToken(),
                Duration.between(Instant.now(), session.refreshTokenExpiresAt()));
        return ApiResponse.success("Browser session active",
                new BrowserSession(session.accessToken(), session.tokenType(), session.accessTokenExpiresAt(),
                        session.user()));
    }

    record CsrfResponse(String csrfToken) {
        @Override
        public String toString() {
            return "CsrfResponse[redacted]";
        }
    }

    record BrowserSession(String accessToken, String tokenType, Instant accessTokenExpiresAt, CurrentUserResponse user) {
        @Override
        public String toString() {
            return "BrowserSession[credentials redacted]";
        }
    }
}
