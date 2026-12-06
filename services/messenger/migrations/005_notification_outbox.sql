BEGIN;
CREATE TABLE notification_outbox (
 id uuid PRIMARY KEY,
 recipient_profile_id uuid NOT NULL,
 chat_id uuid NOT NULL REFERENCES direct_chats(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notification_outbox_due ON notification_outbox(next_attempt_at,created_at,id);
COMMIT;
