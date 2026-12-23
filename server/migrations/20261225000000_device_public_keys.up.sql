-- Public Ed25519 identity key of a device (private key never leaves the client).
ALTER TABLE devices ADD COLUMN public_key TEXT;
ALTER TABLE devices ADD COLUMN public_key_updated_at TIMESTAMPTZ;
