BEGIN;
ALTER TABLE mfa_totp_factors ADD COLUMN pending_session_hash text CHECK(pending_session_hash IS NULL OR pending_session_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE mfa_totp_factors ADD CHECK(enabled_at IS NULL OR pending_session_hash IS NULL);
CREATE TABLE mfa_login_challenges (
 account_id uuid PRIMARY KEY,
 factor_id uuid NOT NULL,
 challenge_hash text NOT NULL UNIQUE CHECK(challenge_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 FOREIGN KEY(account_id,factor_id) REFERENCES mfa_totp_factors(account_id,factor_id) ON DELETE CASCADE
);
CREATE TABLE mfa_attempts (
 account_id uuid NOT NULL REFERENCES accounts(id),
 purpose text NOT NULL CHECK(purpose IN ('enroll','login')),
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 6),
 PRIMARY KEY(account_id,purpose)
);
COMMIT;
