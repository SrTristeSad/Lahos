BEGIN;
CREATE TABLE direct_chats (
 id uuid PRIMARY KEY,
 profile_a uuid NOT NULL,
 profile_b uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(profile_a<profile_b), UNIQUE(profile_a,profile_b)
);
CREATE INDEX direct_chats_b ON direct_chats(profile_b);
CREATE TABLE direct_messages (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 chat_id uuid NOT NULL REFERENCES direct_chats(id),
 sender_profile_id uuid NOT NULL,
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX direct_messages_page ON direct_messages(chat_id,seq DESC);
CREATE TABLE direct_reads (
 chat_id uuid NOT NULL REFERENCES direct_chats(id),
 profile_id uuid NOT NULL,
 last_seq bigint NOT NULL DEFAULT 0 CHECK(last_seq>=0),
 PRIMARY KEY(chat_id,profile_id)
);
COMMIT;
