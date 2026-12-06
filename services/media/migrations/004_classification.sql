BEGIN;
ALTER TABLE assets ADD COLUMN classification text NOT NULL DEFAULT 'pending'
 CHECK(classification IN ('pending','standard','restricted','blocked'));
CREATE TABLE classification_events (
 id uuid PRIMARY KEY,
 asset_id uuid NOT NULL REFERENCES assets(id),
 decision text NOT NULL CHECK(decision IN ('standard','restricted','blocked')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX classification_events_asset ON classification_events(asset_id,created_at DESC);
COMMIT;
