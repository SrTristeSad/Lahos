BEGIN;
ALTER TABLE entries ADD COLUMN published_at timestamptz;
UPDATE entries SET published_at=created_at WHERE state='published';
ALTER TABLE entries ADD CONSTRAINT entries_publication_time CHECK ((state='published')=(published_at IS NOT NULL));
CREATE INDEX shorts_feed_page ON entries(published_at DESC,id DESC) WHERE kind='short' AND section='shorts' AND state='published' AND deleted_at IS NULL AND asset_id IS NOT NULL;
CREATE INDEX subscriptions_by_subject ON subscriptions(subject,channel_id);
COMMIT;
