BEGIN;
CREATE TABLE posts (
 id uuid PRIMARY KEY, author_profile_id uuid NOT NULL,
 author_subject text NOT NULL CHECK(length(author_subject)=64),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 5000),
 created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE INDEX posts_feed ON posts(created_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE TABLE comments (
 id uuid PRIMARY KEY, post_id uuid NOT NULL REFERENCES posts(id),
 author_profile_id uuid NOT NULL, author_subject text NOT NULL CHECK(length(author_subject)=64),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
);
CREATE INDEX comments_page ON comments(post_id,created_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE TABLE likes (
 post_id uuid NOT NULL REFERENCES posts(id),
 subject text NOT NULL CHECK(length(subject)=64), profile_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(post_id,subject)
);
COMMIT;
