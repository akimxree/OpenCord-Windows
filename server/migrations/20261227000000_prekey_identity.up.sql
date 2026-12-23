-- X25519 identity key used as IK in X3DH (separate from Ed25519 signing key).
ALTER TABLE devices ADD COLUMN x25519_identity_public TEXT;
