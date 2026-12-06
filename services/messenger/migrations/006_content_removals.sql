BEGIN;
CREATE TABLE content_removals (
 operation_id uuid PRIMARY KEY,
 report_id uuid NOT NULL,
 target_type text NOT NULL,
 target_id uuid NOT NULL,
 container_id uuid,
 administrator_id uuid NOT NULL,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_removals_target ON content_removals(target_type,target_id);
ALTER TABLE messages DROP CONSTRAINT messages_review_state_check;
ALTER TABLE messages ADD CONSTRAINT messages_review_state_check CHECK(review_state IN ('pending','approved','rejected','removed'));
COMMIT;
