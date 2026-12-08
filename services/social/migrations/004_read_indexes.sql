BEGIN;
-- Following feed: seek active posts for a followed public profile.
CREATE INDEX posts_author_feed ON posts(author_profile_id,created_at DESC,id DESC) WHERE deleted_at IS NULL;
COMMIT;
