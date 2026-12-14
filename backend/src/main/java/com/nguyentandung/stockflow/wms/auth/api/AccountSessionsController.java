package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.AccountSessions;
import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/sessions")
class AccountSessionsController {
    private final AccountSessions sessions;

    AccountSessionsController(AccountSessions sessions) {
        this.sessions = sessions;
    }

    @GetMapping
    ResponseEntity<ApiResponse<List<AccountSessions.Session>>> list(@AuthenticationPrincipal SessionPrincipal principal) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success("Sessions", sessions.list(principal)));
    }

    @DeleteMapping("/{family}")
    ApiResponse<Void> revoke(@AuthenticationPrincipal SessionPrincipal principal, @PathVariable UUID family) {
        sessions.revoke(principal, family);
        return ApiResponse.success("Session revoked", null);
    }
}
