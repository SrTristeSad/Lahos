BEGIN;
CREATE TABLE groups (
 id uuid PRIMARY KEY, name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 100),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
 group_id uuid NOT NULL REFERENCES groups(id), subject text NOT NULL CHECK(length(subject)=64),
 profile_id uuid NOT NULL, role text NOT NULL CHECK(role IN ('owner','member')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(group_id,subject), UNIQUE(group_id,profile_id)
);
CREATE TABLE messages (
 id uuid PRIMARY KEY, group_id uuid NOT NULL REFERENCES groups(id),
 author_profile_id uuid NOT NULL, author_subject text NOT NULL CHECK(length(author_subject)=64),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 4000),
 parent_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(group_id,id), FOREIGN KEY(group_id,parent_id) REFERENCES messages(group_id,id)
);
CREATE INDEX messages_page ON messages(group_id,parent_id,created_at DESC,id DESC);
CREATE TABLE message_likes (
 message_id uuid NOT NULL REFERENCES messages(id), subject text NOT NULL CHECK(length(subject)=64),
 PRIMARY KEY(message_id,subject)
);
COMMIT;
