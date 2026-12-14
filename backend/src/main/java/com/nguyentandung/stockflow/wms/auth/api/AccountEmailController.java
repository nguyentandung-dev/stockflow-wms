package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.AccountEmailService;
import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/email")
class AccountEmailController {
    private final AccountEmailService emails;

    AccountEmailController(AccountEmailService emails) {
        this.emails = emails;
    }

    @GetMapping
    ApiResponse<AccountEmailService.View> get(@AuthenticationPrincipal SessionPrincipal principal) {
        return ApiResponse.success("Account email", emails.get(principal.userId()));
    }

    @PostMapping("/request")
    ApiResponse<AccountEmailService.View> request(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody Request body, HttpServletRequest request) {
        return ApiResponse.success("Verification requested",
                emails.request(principal, body.address(), body.language(), request.getRemoteAddr()));
    }

    @PostMapping("/verify")
    ApiResponse<AccountEmailService.View> verify(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody Proof body) {
        return ApiResponse.success("Email verified", emails.verify(principal, body.code()));
    }

    record Request(@NotBlank @Size(max=512) String address, @Pattern(regexp="en|vi") String language) {}
    record Proof(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43}") String code) {}
}
