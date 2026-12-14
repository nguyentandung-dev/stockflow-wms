package com.nguyentandung.stockflow.wms.auth.domain;

import com.nguyentandung.stockflow.wms.shared.persistence.CreatedEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.Setter;

@Getter
@Entity
@Table(name = "refresh_tokens")
public class RefreshToken extends CreatedEntity {

    @Setter
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @Setter
    @Column(name = "token_hash", nullable = false, length = 128)
    private String tokenHash;

    @Setter
    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Setter
    @Column(name = "revoked_at")
    private Instant revokedAt;

    @Column(name = "family_id", nullable = false, updatable = false)
    private UUID familyId;

    @Column(name = "rotated_at")
    private Instant rotatedAt;

    @Column(name = "mfa_security_version", updatable = false)
    private Long mfaSecurityVersion;

    protected RefreshToken() {
    }

    public RefreshToken(User user, String tokenHash, Instant expiresAt, UUID familyId, Long mfaSecurityVersion) {
        this.user = user;
        this.tokenHash = tokenHash;
        this.expiresAt = expiresAt;
        this.familyId = familyId;
        this.mfaSecurityVersion = mfaSecurityVersion;
    }

    public void rotate(Instant now) {
        revokedAt = now;
        rotatedAt = now;
    }
}
