DROP TABLE IF EXISTS presence_connections;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_preference_valid;
ALTER TABLE users DROP COLUMN IF EXISTS status_preference;
