-- Client-generated idempotency key for retry-safe message sending.
ALTER TABLE messages ADD COLUMN client_id UUID;

-- One logical send per sender. NULL client_id (older clients) stays unlimited.
CREATE UNIQUE INDEX messages_sender_client_id_uq
    ON messages (sender_id, client_id)
    WHERE client_id IS NOT NULL;
