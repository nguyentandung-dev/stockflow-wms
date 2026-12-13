package com.nguyentandung.stockflow.wms.auth.application;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;

public final class ProfileModels {
    private ProfileModels() {}

    public record Overrides(String displayName, String language, String timeZone) {}
    public record View(long version, Overrides overrides, Overrides effective) {}

    public record Update(@Size(max = 80) String displayName,
            @Pattern(regexp = "en|vi") String language,
            @Pattern(regexp = "Asia/Ho_Chi_Minh|UTC") String timeZone,
            @NotNull @PositiveOrZero @Digits(integer = 19, fraction = 0)
            @DecimalMax("9223372036854775806") BigDecimal version) {
        @JsonAnySetter void unknown(String field, Object value) {
            throw new IllegalArgumentException("Unknown profile field");
        }
        @Override public String toString() { return "ProfileUpdate[values omitted]"; }
    }

    public record Reset(@NotNull @PositiveOrZero @Digits(integer = 19, fraction = 0)
            @DecimalMax("9223372036854775806") BigDecimal version) {
        @JsonAnySetter void unknown(String field, Object value) {
            throw new IllegalArgumentException("Unknown profile field");
        }
    }
}
