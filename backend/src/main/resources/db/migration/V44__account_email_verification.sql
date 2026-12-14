CREATE TABLE account_email (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    verified_address varchar(254)
);
CREATE UNIQUE INDEX account_email_verified_unique ON account_email (lower(verified_address COLLATE "C"));

CREATE TABLE email_verification (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    address varchar(254) NOT NULL,
    digest bytea NOT NULL,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
    security_version bigint NOT NULL,
    expires_at timestamptz NOT NULL
);

-- Local test mailbox. One message per account and purpose. No application read endpoint.
CREATE TABLE local_mail_capture (
    user_id bigint NOT NULL REFERENCES users(id),
    purpose varchar(40) NOT NULL,
    recipient varchar(254) NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, purpose)
);

CREATE TABLE email_request_budget (
    bucket varchar(44) PRIMARY KEY,
    window_start timestamptz NOT NULL,
    requests integer NOT NULL CHECK (requests > 0)
);
