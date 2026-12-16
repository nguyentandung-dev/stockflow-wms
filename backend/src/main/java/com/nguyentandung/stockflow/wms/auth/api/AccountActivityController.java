package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.AccountActivity;
import com.nguyentandung.stockflow.wms.auth.application.SessionPrincipal;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AccountActivityController {
    private final AccountActivity activity;

    AccountActivityController(AccountActivity activity) {
        this.activity = activity;
    }

    @GetMapping("/api/v1/me/activity")
    ResponseEntity<ApiResponse<List<AccountActivity.Event>>> get(@AuthenticationPrincipal SessionPrincipal principal) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success("Account activity", activity.recentFor(principal)));
    }
}
