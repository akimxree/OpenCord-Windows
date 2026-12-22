DROP INDEX IF EXISTS messages_sender_client_id_uq;
ALTER TABLE messages DROP COLUMN IF EXISTS client_id;
