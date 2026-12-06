BEGIN;
CREATE TABLE notifications (
 id uuid PRIMARY KEY,
 recipient_profile_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind='direct.message'),
 chat_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz
);
CREATE INDEX notifications_page ON notifications(recipient_profile_id,created_at DESC,id DESC);
CREATE INDEX notifications_unread ON notifications(recipient_profile_id,created_at DESC,id DESC) WHERE read_at IS NULL;
COMMIT;
