BEGIN;
ALTER TABLE mfa_attempts DROP CONSTRAINT mfa_attempts_purpose_check;
ALTER TABLE mfa_attempts ADD CHECK(purpose IN ('enroll','login','manage'));
CREATE TABLE mfa_replacements (
 account_id uuid PRIMARY KEY,
 old_factor_id uuid NOT NULL,
 new_factor_id uuid NOT NULL UNIQUE CHECK(new_factor_id<>old_factor_id),
 secret_nonce bytea NOT NULL CHECK(octet_length(secret_nonce)=12),
 secret_ciphertext bytea NOT NULL CHECK(octet_length(secret_ciphertext)=20),
 secret_tag bytea NOT NULL CHECK(octet_length(secret_tag)=16),
 session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 FOREIGN KEY(account_id,old_factor_id) REFERENCES mfa_totp_factors(account_id,factor_id) ON DELETE CASCADE
);
COMMIT;
