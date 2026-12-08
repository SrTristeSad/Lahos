BEGIN;
-- Dormant schema: no enrollment or login routes write these tables yet.
CREATE TABLE mfa_totp_factors (
 account_id uuid PRIMARY KEY REFERENCES accounts(id),
 factor_id uuid NOT NULL UNIQUE,
 key_version smallint NOT NULL DEFAULT 1 CHECK(key_version=1),
 secret_nonce bytea NOT NULL CHECK(octet_length(secret_nonce)=12),
 secret_ciphertext bytea NOT NULL CHECK(octet_length(secret_ciphertext)=20),
 secret_tag bytea NOT NULL CHECK(octet_length(secret_tag)=16),
 created_at timestamptz NOT NULL DEFAULT now(),
 pending_expires_at timestamptz,
 enabled_at timestamptz,
 last_counter bigint CHECK(last_counter>=0),
 UNIQUE(account_id,factor_id),
 CHECK((enabled_at IS NULL AND pending_expires_at IS NOT NULL AND last_counter IS NULL)
    OR (enabled_at IS NOT NULL AND pending_expires_at IS NULL AND last_counter IS NOT NULL))
);
CREATE TABLE mfa_recovery_codes (
 account_id uuid NOT NULL,
 factor_id uuid NOT NULL,
 code_mac text NOT NULL CHECK(code_mac ~ '^[a-f0-9]{64}$'),
 used_at timestamptz,
 PRIMARY KEY(account_id,factor_id,code_mac),
 FOREIGN KEY(account_id,factor_id) REFERENCES mfa_totp_factors(account_id,factor_id) ON DELETE CASCADE
);
COMMIT;
