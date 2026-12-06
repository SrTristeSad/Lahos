BEGIN;
ALTER TABLE sessions ADD COLUMN restricted_generation bigint NOT NULL DEFAULT 0 CHECK(restricted_generation>=0);
CREATE TABLE restricted_grants (
 session_hash text PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 grant_hash text NOT NULL UNIQUE CHECK(length(grant_hash)=64),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE restricted_attempts (
 account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 6)
);
COMMIT;
