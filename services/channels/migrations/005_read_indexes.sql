BEGIN;
CREATE INDEX channels_page ON channels(created_at DESC,id DESC);
CREATE INDEX entries_drafts_page ON entries(channel_id,created_at DESC,id DESC) WHERE state='draft' AND deleted_at IS NULL;
COMMIT;
