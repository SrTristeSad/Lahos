BEGIN;
ALTER TABLE accounts ADD COLUMN email_verified_at timestamptz;
CREATE TABLE account_challenges (
 account_id uuid NOT NULL REFERENCES accounts(id),
 purpose text NOT NULL CHECK(purpose IN ('verify-email','recover-password')),
 id uuid NOT NULL UNIQUE,
 code_mac text NOT NULL CHECK(code_mac ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 consumed_at timestamptz,
 window_start timestamptz NOT NULL DEFAULT now(),
 issued integer NOT NULL CHECK(issued BETWEEN 1 AND 3),
 PRIMARY KEY(account_id,purpose)
);
COMMIT;
