-- Signed prekeys (X25519) and one-time prekeys for X3DH-style key agreement.
ALTER TABLE devices ADD COLUMN signed_prekey_public TEXT;
ALTER TABLE devices ADD COLUMN signed_prekey_signature TEXT;
ALTER TABLE devices ADD COLUMN signed_prekey_created_at TIMESTAMPTZ;
CREATE TABLE device_one_time_prekeys (
    device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    key_id INT NOT NULL,
    public_key TEXT NOT NULL,
    used_at TIMESTAMPTZ,
    PRIMARY KEY (device_id, key_id)
);
CREATE INDEX device_one_time_prekeys_unused_idx ON device_one_time_prekeys (device_id) WHERE used_at IS NULL;
