BEGIN;
CREATE TABLE accounts (
 id uuid PRIMARY KEY,
 email text NOT NULL UNIQUE,
 password_hash text NOT NULL,
 age_verified_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE profiles (
 id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts(id),
 slot smallint NOT NULL CHECK(slot BETWEEN 0 AND 2),
 display_name text NOT NULL,
 bio text NOT NULL DEFAULT '',
 deleted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX profiles_active_slot ON profiles(account_id,slot) WHERE deleted_at IS NULL;
CREATE TABLE sessions (
 token_hash text PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts(id),
 expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);
CREATE TABLE preferences (
 account_id uuid PRIMARY KEY REFERENCES accounts(id),
 interaction_profile_id uuid NOT NULL REFERENCES profiles(id)
);
COMMIT;
