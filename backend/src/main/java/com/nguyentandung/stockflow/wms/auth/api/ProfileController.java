package com.nguyentandung.stockflow.wms.auth.api;

import com.nguyentandung.stockflow.wms.auth.application.*;
import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/me/profile")
class ProfileController {
    private final ProfileService profiles;
    ProfileController(ProfileService profiles) { this.profiles = profiles; }

    @GetMapping
    ApiResponse<ProfileModels.View> get(@AuthenticationPrincipal SessionPrincipal principal,
            @RequestParam(defaultValue = "en") @Pattern(regexp = "en|vi") String browserLanguage) {
        return ApiResponse.success("Profile", profiles.get(principal.userId(), browserLanguage));
    }

    @PutMapping
    ApiResponse<ProfileModels.View> put(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody ProfileModels.Update request,
            @RequestParam(defaultValue = "en") @Pattern(regexp = "en|vi") String browserLanguage) {
        return ApiResponse.success("Profile saved", profiles.save(principal.userId(), request, browserLanguage));
    }

    @PostMapping("/reset")
    ApiResponse<ProfileModels.View> reset(@AuthenticationPrincipal SessionPrincipal principal,
            @Valid @RequestBody ProfileModels.Reset request,
            @RequestParam(defaultValue = "en") @Pattern(regexp = "en|vi") String browserLanguage) {
        return ApiResponse.success("Profile reset", profiles.save(principal.userId(),
                new ProfileModels.Update(null, null, null, request.version()), browserLanguage));
    }
}
