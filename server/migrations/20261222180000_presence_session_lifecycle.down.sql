DROP INDEX IF EXISTS presence_connections_session_idx;
ALTER TABLE presence_connections DROP COLUMN IF EXISTS session_id;
