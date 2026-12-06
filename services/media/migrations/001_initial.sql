BEGIN;
CREATE TABLE assets (
 id uuid PRIMARY KEY,
 owner_subject text NOT NULL CHECK(length(owner_subject)=64),
 owner_profile_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('photo','video','short')),
 input_format text NOT NULL CHECK(input_format IN ('jpeg','png','mp4')),
 input_bytes integer NOT NULL CHECK(input_bytes BETWEEN 1 AND 33554432),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','ready','failed')),
 width integer, height integer, duration_seconds double precision,
 output_bytes integer,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='photo' AND input_format IN ('jpeg','png')) OR (kind IN ('video','short') AND input_format='mp4')),
 CHECK(state<>'ready' OR (width>0 AND height>0 AND output_bytes>0))
);
CREATE INDEX assets_queue ON assets(created_at,id) WHERE state='queued';
CREATE INDEX assets_owner ON assets(owner_subject,owner_profile_id,created_at DESC);
COMMIT;
