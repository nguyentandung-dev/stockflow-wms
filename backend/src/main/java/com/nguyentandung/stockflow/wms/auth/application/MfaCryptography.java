package com.nguyentandung.stockflow.wms.auth.application;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
class MfaCryptography {
    private final SecureRandom random = new SecureRandom();
    private final String keyId;
    private final SecretKeySpec seedKey;
    private final SecretKeySpec recoveryKey;

    MfaCryptography(@Value("${stockflow.mfa.key-id:}") String keyId,
            @Value("${stockflow.mfa.seed-key-file:}") String seedPath,
            @Value("${stockflow.mfa.recovery-key-file:}") String recoveryPath) {
        this.keyId = keyId;
        if (keyId.isBlank() && seedPath.isBlank() && recoveryPath.isBlank()) {
            seedKey = null;
            recoveryKey = null;
            return;
        }
        if (!keyId.matches("[A-Za-z0-9_-]{1,64}")) throw new IllegalStateException("Invalid MFA key identifier");
        try {
            byte[] seed = readKey(seedPath);
            byte[] recovery = readKey(recoveryPath);
            if (MessageDigest.isEqual(seed, recovery)) throw new IllegalArgumentException();
            seedKey = new SecretKeySpec(seed, "AES");
            recoveryKey = new SecretKeySpec(recovery, "HmacSHA256");
            Arrays.fill(seed, (byte) 0);
            Arrays.fill(recovery, (byte) 0);
        } catch (Exception refused) {
            throw new IllegalStateException("MFA requires two distinct protected 256-bit key files");
        }
    }

    private static byte[] readKey(String file) throws java.io.IOException {
        if (file.isBlank()) throw new IllegalArgumentException();
        byte[] key = Base64.getDecoder().decode(Files.readString(Path.of(file)).strip());
        if (key.length != 32) throw new IllegalArgumentException();
        return key;
    }

    boolean available() { return seedKey != null; }
    String keyId() { return keyId; }

    byte[] randomBytes(int size) {
        byte[] value = new byte[size];
        random.nextBytes(value);
        return value;
    }

    byte[] encrypt(long id, byte[] seed) {
        requireAvailable();
        byte[] nonce = randomBytes(12);
        try {
            byte[] ciphertext = cipher(Cipher.ENCRYPT_MODE, id, nonce).doFinal(seed);
            return ByteBuffer.allocate(nonce.length + ciphertext.length).put(nonce).put(ciphertext).array();
        } catch (GeneralSecurityException failure) {
            throw unavailable();
        }
    }

    byte[] decrypt(long id, String storedKeyId, byte[] stored) {
        requireAvailable();
        if (!keyId.equals(storedKeyId) || stored.length != 48) throw unavailable();
        try {
            return cipher(Cipher.DECRYPT_MODE, id, Arrays.copyOf(stored, 12)).doFinal(stored, 12, stored.length - 12);
        } catch (GeneralSecurityException failure) {
            throw unavailable();
        }
    }

    private Cipher cipher(int mode, long id, byte[] nonce) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, seedKey, new GCMParameterSpec(128, nonce));
        cipher.updateAAD(("stockflow-totp:" + id + ":" + keyId).getBytes(StandardCharsets.US_ASCII));
        cipher.updateAAD(hmac("HmacSHA256", recoveryKey,
                "stockflow-totp-recovery-key-binding:v1".getBytes(StandardCharsets.US_ASCII)));
        return cipher;
    }

    byte[] recoveryDigest(long id, String code) {
        requireAvailable();
        return hmac("HmacSHA256", recoveryKey, (id + ":" + code).getBytes(StandardCharsets.US_ASCII));
    }

    String recoveryCode() {
        return HexFormat.of().formatHex(randomBytes(16));
    }

    static String totp(byte[] seed, long step) {
        byte[] digest = hmac("HmacSHA1", new SecretKeySpec(seed, "HmacSHA1"), ByteBuffer.allocate(8).putLong(step).array());
        int offset = digest[digest.length - 1] & 15;
        int value = ByteBuffer.wrap(digest, offset, 4).getInt() & 0x7fffffff;
        return String.format(Locale.ROOT, "%06d", value % 1_000_000);
    }

    static String base32(byte[] seed) {
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        StringBuilder result = new StringBuilder();
        int buffer = 0, bits = 0;
        for (byte value : seed) {
            buffer = (buffer << 8) | (value & 255);
            bits += 8;
            while (bits >= 5) {
                bits -= 5;
                result.append(alphabet.charAt((buffer >> bits) & 31));
            }
        }
        if (bits > 0) result.append(alphabet.charAt((buffer << (5 - bits)) & 31));
        return result.toString();
    }

    private static byte[] hmac(String algorithm, SecretKeySpec key, byte[] value) {
        try {
            Mac mac = Mac.getInstance(algorithm);
            mac.init(key);
            return mac.doFinal(value);
        } catch (GeneralSecurityException failure) {
            throw unavailable();
        }
    }

    void requireAvailable() {
        if (!available()) throw unavailable();
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
    }
}
