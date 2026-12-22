DROP INDEX IF EXISTS sessions_device_idx;
ALTER TABLE sessions DROP COLUMN IF EXISTS device_id;
DROP INDEX IF EXISTS devices_user_idx;
DROP TABLE IF EXISTS devices;
