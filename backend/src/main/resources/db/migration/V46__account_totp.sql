CREATE TABLE mfa_enrollment (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    key_id varchar(64) NOT NULL,
    encrypted_seed bytea NOT NULL,
    last_step bigint NOT NULL
);
CREATE TABLE mfa_pending_enrollment (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    family_id uuid NOT NULL,
    security_version bigint NOT NULL,
    key_id varchar(64) NOT NULL,
    encrypted_seed bytea NOT NULL,
    expires_at timestamptz NOT NULL,
    failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5)
);
CREATE TABLE mfa_recovery_code (
    user_id bigint REFERENCES users(id),
    digest bytea NOT NULL,
    PRIMARY KEY (user_id, digest)
);
CREATE TABLE mfa_login_challenge (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    digest bytea NOT NULL UNIQUE,
    security_version bigint NOT NULL,
    binding bytea NOT NULL,
    expires_at timestamptz NOT NULL,
    failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5)
);
CREATE TABLE mfa_budget_lock (id integer PRIMARY KEY CHECK (id = 1));
INSERT INTO mfa_budget_lock VALUES (1);
CREATE TABLE mfa_budget_event (
    operation varchar(16) NOT NULL,
    user_id bigint,
    remote_key varchar(64) NOT NULL,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX mfa_budget_window ON mfa_budget_event(occurred_at);
ALTER TABLE refresh_tokens ADD COLUMN mfa_security_version bigint;
