CREATE TABLE message_lifecycle (
    message_id UUID PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('ttl','view_once')),
    media_kind TEXT CHECK (media_kind IN ('photo','voice','video')),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    payload TEXT,
    CHECK ((kind='ttl' AND media_kind IS NULL AND consumed_at IS NULL)
        OR (kind='view_once' AND media_kind IS NOT NULL)),
    CHECK (consumed_at IS NULL OR payload IS NULL),
    CHECK (payload IS NULL OR (octet_length(payload)>0 AND
        octet_length(payload) <= CASE WHEN kind='ttl' THEN 65536 ELSE 75497472 END))
);
CREATE INDEX message_lifecycle_expiry_idx ON message_lifecycle(expires_at,message_id) WHERE payload IS NOT NULL;
-- Capture exact eligible cryptographic identities; neither roster nor key
-- snapshots are returned through the message/history DTOs.
CREATE TABLE message_lifecycle_devices (
    message_id UUID NOT NULL REFERENCES message_lifecycle(message_id) ON DELETE CASCADE,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_key UUID NOT NULL,
    public_key TEXT NOT NULL,
    identity_key_public TEXT NOT NULL,
    PRIMARY KEY(message_id,owner_id,device_key)
);

-- Legacy sender deletion and shared clear must also erase protected bytes in
-- the same transaction. The canonical message remains a durable tombstone.
CREATE FUNCTION erase_message_lifecycle_payload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE message_lifecycle SET payload=NULL WHERE message_id=NEW.id;
    IF FOUND THEN
        DELETE FROM message_lifecycle_devices WHERE message_id=NEW.id;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER erase_message_lifecycle_on_delete
    AFTER UPDATE OF deleted_at ON messages FOR EACH ROW
    WHEN (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
    EXECUTE FUNCTION erase_message_lifecycle_payload();
