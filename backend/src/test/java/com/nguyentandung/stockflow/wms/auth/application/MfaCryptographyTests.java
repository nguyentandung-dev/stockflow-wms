package com.nguyentandung.stockflow.wms.auth.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

class MfaCryptographyTests {
    @TempDir Path folder;

    @Test void matchesRfc6238Sha1VectorAt59Seconds() {
        byte[] seed = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
        assertThat(MfaCryptography.totp(seed, 59 / 30)).isEqualTo("287082");
    }

    @Test void restoredKeyFilesReadStoredEnrollmentAndRecoveryDigestAndWrongKeysFailClosed() throws Exception {
        Path seed = key("seed");
        Path recovery = key("recovery");
        var original = new MfaCryptography("synthetic-id", seed.toString(), recovery.toString());
        byte[] material = original.randomBytes(20);
        byte[] encrypted = original.encrypt(1L, material);
        String code = original.recoveryCode();
        byte[] digest = original.recoveryDigest(1L, code);
        Path restoredSeed = Files.copy(seed, folder.resolve("restored-seed"));
        Path restoredRecovery = Files.copy(recovery, folder.resolve("restored-recovery"));
        var restored = new MfaCryptography("synthetic-id", restoredSeed.toString(), restoredRecovery.toString());
        assertThat(MessageDigest.isEqual(restored.decrypt(1L, "synthetic-id", encrypted), material)).isTrue();
        assertThat(MessageDigest.isEqual(restored.recoveryDigest(1L, code), digest)).isTrue();
        var wrong = new MfaCryptography("synthetic-id", key("wrong-seed").toString(), key("wrong-recovery").toString());
        assertThatThrownBy(() -> wrong.decrypt(1L, "synthetic-id", encrypted)).isInstanceOf(ResponseStatusException.class);
        assertThat(MessageDigest.isEqual(wrong.recoveryDigest(1L, code), digest)).isFalse();
        var wrongRecovery = new MfaCryptography("synthetic-id", seed.toString(), key("wrong-recovery-only").toString());
        assertThatThrownBy(() -> wrongRecovery.decrypt(1L, "synthetic-id", encrypted))
                .isInstanceOf(ResponseStatusException.class);
        var missing = new MfaCryptography("", "", "");
        assertThatThrownBy(() -> missing.decrypt(1L, "synthetic-id", encrypted)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> restored.decrypt(2L, "synthetic-id", encrypted)).isInstanceOf(ResponseStatusException.class);
    }

    private Path key(String file) throws Exception {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        return Files.writeString(folder.resolve(file), Base64.getEncoder().encodeToString(key));
    }
}
