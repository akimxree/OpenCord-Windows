-- Per-installation device identity bound to a user account.
CREATE TABLE devices (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_key UUID NOT NULL,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    CONSTRAINT devices_name_not_blank CHECK (length(btrim(name)) > 0),
    CONSTRAINT devices_user_key_unique UNIQUE (user_id, device_key)
);
CREATE INDEX devices_user_idx ON devices (user_id);

ALTER TABLE sessions ADD COLUMN device_id UUID REFERENCES devices(id) ON DELETE SET NULL;
CREATE INDEX sessions_device_idx ON sessions (device_id);
