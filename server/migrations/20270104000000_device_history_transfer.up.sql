-- Linked-device history transfer. The server stores only an encrypted bundle
-- and one-time pairing metadata; message plaintext and device private keys
-- never reach the server.
CREATE TABLE device_history_transfers (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    target_device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_at TIMESTAMPTZ,
    claimed_by_device_id UUID REFERENCES devices(id) ON DELETE CASCADE,
    completed_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ephemeral_public TEXT,
    nonce TEXT,
    signature TEXT,
    ciphertext BYTEA,
    ciphertext_sha256 TEXT,
    CONSTRAINT device_history_transfer_distinct_devices CHECK (source_device_id <> target_device_id)
);
CREATE INDEX device_history_transfers_user_idx ON device_history_transfers (user_id, created_at DESC);
CREATE INDEX device_history_transfers_target_idx ON device_history_transfers (target_device_id, claimed_by_device_id);
CREATE UNIQUE INDEX device_history_transfers_code_hash_idx ON device_history_transfers (code_hash) WHERE revoked_at IS NULL AND claimed_at IS NULL;

