-- Presence connections are ephemeral. Discard registrations from the previous
-- schema before requiring every live socket to identify its owning session.
DELETE FROM presence_connections;

ALTER TABLE presence_connections
    ADD COLUMN session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE;

CREATE INDEX presence_connections_session_idx
    ON presence_connections (session_id);
