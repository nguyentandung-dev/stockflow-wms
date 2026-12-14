package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.AccountMfa;
import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(BrowserSessionCookies.PATH + "/mfa")
class BrowserMfaController {
    private final AccountMfa mfa;
    private final BrowserSessionCookies cookies;

    BrowserMfaController(AccountMfa mfa, BrowserSessionCookies cookies) {
        this.mfa = mfa;
        this.cookies = cookies;
    }

    @GetMapping("/status")
    ResponseEntity<ApiResponse<AccountMfa.Status>> status(@AuthenticationPrincipal SessionPrincipal principal) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success("MFA status", mfa.status(principal)));
    }

    @PostMapping("/enroll")
    ApiResponse<AccountMfa.Enrollment> enroll(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody Password input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        AuthenticationController.requirePasswordInput(input.password());
        return ApiResponse.success("MFA enrollment started",
                mfa.startEnrollment(principal, input.password(), request.getRemoteAddr()));
    }

    @PostMapping("/confirm")
    ApiResponse<AccountMfa.RecoveryCodes> confirm(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody Code input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        var codes = mfa.confirmEnrollment(principal, input.code(), request.getRemoteAddr());
        cookies.clear(response);
        return ApiResponse.success("MFA enabled", codes);
    }

    @PostMapping("/disable")
    ApiResponse<Void> disable(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody FactorChange input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        AuthenticationController.requirePasswordInput(input.password());
        mfa.disable(principal, input.password(), input.code(), request.getRemoteAddr());
        cookies.clear(response);
        return ApiResponse.success("MFA disabled", null);
    }

    @PostMapping("/recovery-codes")
    ApiResponse<AccountMfa.RecoveryCodes> regenerate(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody FactorChange input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        AuthenticationController.requirePasswordInput(input.password());
        return ApiResponse.success("Recovery codes replaced",
                mfa.regenerate(principal, input.password(), input.code(), request.getRemoteAddr()));
    }

    record Password(String password) {
        @Override public String toString() { return "Password[redacted]"; }
    }
    record Code(@NotBlank @Size(max=32) String code) {
        @Override public String toString() { return "Code[redacted]"; }
    }
    record FactorChange(String password, @NotBlank @Size(max=32) String code) {
        @Override public String toString() { return "FactorChange[redacted]"; }
    }
}
