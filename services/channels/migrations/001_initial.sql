BEGIN;
CREATE TABLE channels (
 id uuid PRIMARY KEY, owner_subject text NOT NULL CHECK(length(owner_subject)=64),
 owner_profile_id uuid NOT NULL, name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 100),
 kind text NOT NULL CHECK(kind IN ('traditional','video','shorts')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX channels_owner ON channels(owner_subject);
CREATE TABLE entries (
 id uuid PRIMARY KEY, channel_id uuid NOT NULL REFERENCES channels(id),
 kind text NOT NULL CHECK(kind IN ('text','photo','video','short')),
 section text NOT NULL CHECK(section IN ('timeline','community','videos','shorts')),
 title text NOT NULL CHECK(char_length(title)<=150), body text NOT NULL CHECK(char_length(body)<=5000),
 state text NOT NULL CHECK(state IN ('draft','published')),
 created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
 CHECK(state='draft' OR kind='text')
);
CREATE INDEX entries_page ON entries(channel_id,section,created_at DESC,id DESC) WHERE deleted_at IS NULL AND state='published';
CREATE TABLE subscriptions (
 channel_id uuid NOT NULL REFERENCES channels(id), subject text NOT NULL CHECK(length(subject)=64),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(channel_id,subject)
);
CREATE TABLE entry_likes (
 entry_id uuid NOT NULL REFERENCES entries(id), subject text NOT NULL CHECK(length(subject)=64),
 PRIMARY KEY(entry_id,subject)
);
CREATE TABLE entry_comments (
 id uuid PRIMARY KEY, entry_id uuid NOT NULL REFERENCES entries(id),
 profile_id uuid NOT NULL, subject text NOT NULL CHECK(length(subject)=64),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE INDEX entry_comments_page ON entry_comments(entry_id,created_at DESC,id DESC) WHERE deleted_at IS NULL;
COMMIT;
