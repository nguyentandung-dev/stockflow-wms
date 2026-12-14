package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.PasswordRecoveryService;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping(value = BrowserSessionCookies.PATH + "/recovery", consumes = MediaType.APPLICATION_JSON_VALUE)
class PasswordRecoveryController {
    private final PasswordRecoveryService recovery;
    private final BrowserSessionCookies cookies;

    PasswordRecoveryController(PasswordRecoveryService recovery, BrowserSessionCookies cookies) {
        this.recovery = recovery;
        this.cookies = cookies;
    }

    @PostMapping("/request")
    ApiResponse<Void> request(@Valid @RequestBody Request input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        try {
            recovery.request(input.address(), input.language(), request.getRemoteAddr());
        } catch (DataAccessException | TransactionException unavailable) {
            // Capture is transactional. A failed write cannot leave a usable new challenge.
        }
        return ApiResponse.success("If recovery is available, a code will be captured", null);
    }

    @PostMapping("/check")
    ApiResponse<Grant> check(@Valid @RequestBody Code input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        return recovery.check(input.address(), input.code(), request.getRemoteAddr())
                .map(grant -> ApiResponse.success("Recovery proof accepted", new Grant(grant)))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST));
    }

    @PostMapping("/reset")
    ApiResponse<Void> reset(@Valid @RequestBody Reset input, HttpServletRequest request, HttpServletResponse response) {
        cookies.verifyCsrf(request, response);
        if (!recovery.reset(input.grant(), input.password())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return ApiResponse.success("Password reset", null);
    }

    record Request(@NotBlank @Size(max=512) String address, @Pattern(regexp="en|vi") String language) {}
    record Code(@NotBlank @Size(max=512) String address, @NotBlank @Pattern(regexp="[0-9]{8}") String code) {}
    record Grant(String grant) {}
    record Reset(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43}") String grant,
                 @NotBlank @Size(max=72) String password) {}
}
