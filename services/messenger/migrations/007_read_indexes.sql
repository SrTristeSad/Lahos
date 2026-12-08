BEGIN;
CREATE INDEX memberships_profile_page ON memberships(subject,profile_id,created_at DESC);
-- Reply statistics correlate by parent, not by leading group_id.
CREATE INDEX messages_approved_parent ON messages(parent_id,author_subject) WHERE review_state='approved' AND parent_id IS NOT NULL;
CREATE INDEX messages_author_pending ON messages(group_id,author_subject,created_at DESC,id DESC) WHERE review_state IN ('pending','rejected');
CREATE INDEX direct_chats_a_page ON direct_chats(profile_a,created_at DESC,id DESC);
CREATE INDEX direct_chats_b_page ON direct_chats(profile_b,created_at DESC,id DESC);
COMMIT;
