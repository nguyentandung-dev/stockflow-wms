CREATE TABLE password_recovery (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    address varchar(254) NOT NULL,
    security_version bigint NOT NULL,
    code_digest bytea NOT NULL,
    code_expires_at timestamptz NOT NULL,
    issued_at timestamptz NOT NULL,
    failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
    grant_digest bytea UNIQUE,
    grant_expires_at timestamptz,
    CHECK ((grant_digest IS NULL) = (grant_expires_at IS NULL))
);
CREATE TABLE recovery_budget_lock (id integer PRIMARY KEY CHECK (id = 1));
INSERT INTO recovery_budget_lock VALUES (1);
CREATE TABLE recovery_budget_event (
    kind varchar(12) NOT NULL CHECK (kind IN ('request','check','failure')),
    account_id bigint,
    address_key varchar(64),
    remote_key varchar(64) NOT NULL,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX recovery_budget_window ON recovery_budget_event (occurred_at);
