BEGIN;
CREATE TABLE reports (
 id uuid PRIMARY KEY,
 reporter_subject text NOT NULL CHECK(length(reporter_subject)=64),
 target_type text NOT NULL CHECK(target_type IN ('profile','post','post_comment','channel','channel_entry','channel_comment','group_message')),
 target_id uuid NOT NULL,
 container_id uuid,
 category text NOT NULL CHECK(category IN ('spam','harassment','illegal','nonconsensual','underage','other')),
 evidence_text text NOT NULL CHECK(char_length(evidence_text)<=5000),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','dismissed','escalated')),
 created_at timestamptz NOT NULL DEFAULT now(),
 reviewed_at timestamptz,
 reviewer_id uuid,
 decision_note text CHECK(char_length(decision_note) BETWEEN 10 AND 1000),
 UNIQUE(reporter_subject,target_type,target_id),
 CHECK((state='open' AND reviewed_at IS NULL AND reviewer_id IS NULL AND decision_note IS NULL) OR (state<>'open' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND decision_note IS NOT NULL))
);
CREATE INDEX reports_queue ON reports(state,created_at,id);
CREATE INDEX reports_reporter_time ON reports(reporter_subject,created_at);
COMMIT;
