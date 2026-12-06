BEGIN;
ALTER TABLE channel_claims ADD COLUMN claim_scope text NOT NULL DEFAULT 'channel' CHECK(claim_scope IN ('channel','group'));
COMMIT;
