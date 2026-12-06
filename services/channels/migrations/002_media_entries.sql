BEGIN;
DO $$
DECLARE constraint_name text;
BEGIN
 SELECT conname INTO STRICT constraint_name FROM pg_constraint
 WHERE conrelid='entries'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%state%''draft''%kind%''text''%';
 EXECUTE format('ALTER TABLE entries DROP CONSTRAINT %I',constraint_name);
END $$;
ALTER TABLE entries ADD COLUMN asset_id uuid UNIQUE;
ALTER TABLE entries ADD CONSTRAINT entry_media_required CHECK (
 (kind='text' AND asset_id IS NULL) OR
 (kind<>'text' AND ((state='draft' AND asset_id IS NULL) OR (state='published' AND asset_id IS NOT NULL)))
);
COMMIT;
