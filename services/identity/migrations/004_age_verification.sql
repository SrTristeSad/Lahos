BEGIN;
-- Earlier builds did not have a verification protocol. No legacy timestamp
-- constitutes verified evidence; require a new check.
UPDATE accounts SET age_verified_at=NULL WHERE age_verified_at IS NOT NULL;
CREATE TABLE age_verification_requests (
 id uuid PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts(id),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected','expired','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 decided_at timestamptz,
 revoked_at timestamptz,
 CHECK((state IN ('pending','expired') AND decided_at IS NULL AND revoked_at IS NULL) OR
       (state IN ('approved','rejected') AND decided_at IS NOT NULL AND revoked_at IS NULL) OR
       (state='revoked' AND decided_at IS NOT NULL AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX age_verification_active ON age_verification_requests(account_id) WHERE state IN ('pending','approved');
CREATE INDEX age_verification_history ON age_verification_requests(account_id,created_at DESC,id DESC);
CREATE TABLE age_verification_events (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES age_verification_requests(id),
 decision text NOT NULL CHECK(decision IN ('approved','rejected','revoked')),
 created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
