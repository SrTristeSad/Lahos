BEGIN;
CREATE TABLE channel_claims (
 asset_id uuid PRIMARY KEY REFERENCES assets(id),
 entry_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
