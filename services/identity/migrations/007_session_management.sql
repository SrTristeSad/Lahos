BEGIN;
ALTER TABLE sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE sessions ADD CONSTRAINT sessions_public_id_unique UNIQUE(id);
-- Historical creation timestamps are unknown; leave them null.
ALTER TABLE sessions ADD COLUMN created_at timestamptz;
ALTER TABLE sessions ALTER COLUMN created_at SET DEFAULT now();
CREATE TABLE password_change_limits (
 account_id uuid PRIMARY KEY REFERENCES accounts(id),
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 6)
);
COMMIT;
