ALTER TABLE users
    ADD COLUMN status_preference TEXT NOT NULL DEFAULT 'online';

UPDATE users
SET status_preference = CASE
    WHEN status IN ('dnd', 'playing') THEN status
    ELSE 'online'
END;

ALTER TABLE users
    ADD CONSTRAINT users_status_preference_valid
    CHECK (status_preference IN ('online', 'dnd', 'playing', 'offline'));

CREATE TABLE presence_connections (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX presence_connections_user_idx
    ON presence_connections (user_id);
