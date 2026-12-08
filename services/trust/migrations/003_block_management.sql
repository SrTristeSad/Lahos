BEGIN;
ALTER TABLE user_blocks ADD COLUMN block_id uuid NOT NULL DEFAULT gen_random_uuid(), ADD COLUMN target_profile_id uuid;
ALTER TABLE user_blocks ADD CONSTRAINT user_blocks_block_id_unique UNIQUE(block_id);
CREATE INDEX user_blocks_owner_page ON user_blocks(blocker,block_id);
COMMIT;
