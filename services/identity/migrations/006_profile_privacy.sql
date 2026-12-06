BEGIN;
ALTER TABLE profiles ADD COLUMN bio_visible boolean NOT NULL DEFAULT false;
COMMIT;
