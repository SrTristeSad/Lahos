BEGIN;
CREATE TABLE user_blocks (
 blocker text NOT NULL CHECK(length(blocker)=64),
 blocked text NOT NULL CHECK(length(blocked)=64),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(blocker,blocked),
 CHECK(blocker<>blocked)
);
CREATE INDEX user_blocks_reverse ON user_blocks(blocked,blocker);
CREATE TABLE resource_bans (
 resource_type text NOT NULL CHECK(resource_type IN ('group','channel')),
 resource_id uuid NOT NULL,
 subject text NOT NULL CHECK(length(subject)=64),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(resource_type,resource_id,subject)
);
COMMIT;
