BEGIN;
ALTER TABLE groups ADD COLUMN presentation_required boolean NOT NULL DEFAULT false,
 ADD COLUMN moderation_mode text NOT NULL DEFAULT 'free' CHECK(moderation_mode IN ('free','review'));
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check CHECK(role IN ('owner','admin','member'));
ALTER TABLE memberships ADD COLUMN presentation text CHECK(char_length(presentation) BETWEEN 1 AND 2000),
 ADD COLUMN presentation_state text NOT NULL DEFAULT 'not_required' CHECK(presentation_state IN ('not_required','pending','approved','rejected')),
 ADD COLUMN presentation_reviewed_at timestamptz,
 ADD CONSTRAINT membership_presentation_approval CHECK(presentation_state<>'approved' OR presentation IS NOT NULL);
ALTER TABLE messages ADD COLUMN review_state text NOT NULL DEFAULT 'approved' CHECK(review_state IN ('pending','approved','rejected')),
 ADD COLUMN reviewed_at timestamptz,
 ADD COLUMN reviewed_by uuid;
CREATE INDEX messages_review_queue ON messages(group_id,created_at,id) WHERE review_state='pending';
CREATE INDEX memberships_presentation_queue ON memberships(group_id,created_at) WHERE presentation_state='pending' AND presentation IS NOT NULL;
CREATE TABLE group_collections (
 id uuid PRIMARY KEY,
 group_id uuid NOT NULL REFERENCES groups(id),
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 80),
 kind text NOT NULL CHECK(kind IN ('text','keyword','highlights')),
 keyword text,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='keyword' AND keyword IS NOT NULL AND char_length(keyword) BETWEEN 1 AND 80) OR (kind<>'keyword' AND keyword IS NULL)),
 UNIQUE(group_id,name)
);
COMMIT;
