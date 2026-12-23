DROP INDEX IF EXISTS device_one_time_prekeys_unused_idx;
DROP TABLE IF EXISTS device_one_time_prekeys;
ALTER TABLE devices DROP COLUMN IF EXISTS signed_prekey_created_at;
ALTER TABLE devices DROP COLUMN IF EXISTS signed_prekey_signature;
ALTER TABLE devices DROP COLUMN IF EXISTS signed_prekey_public;
