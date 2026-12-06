BEGIN;
CREATE TABLE follows (
 follower_profile_id uuid NOT NULL,
 target_profile_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(follower_profile_id,target_profile_id),
 CHECK(follower_profile_id<>target_profile_id)
);
CREATE INDEX follows_target ON follows(target_profile_id,follower_profile_id);
COMMIT;
