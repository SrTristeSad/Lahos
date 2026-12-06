BEGIN;
ALTER TABLE accounts ADD COLUMN suspended_at timestamptz;
CREATE TABLE account_penalties (
 operation_id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts(id),
 target_profile_id uuid NOT NULL REFERENCES profiles(id),
 administrator_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('suspend','reinstate')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 suspended_after boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_penalties_history ON account_penalties(account_id,created_at DESC);
COMMIT;
