CREATE TABLE remote_audit_events (
    id UUID PRIMARY KEY,
    actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    peer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    call_id UUID NOT NULL,
    conversation_id UUID NOT NULL,
    signal_type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX remote_audit_actor_idx ON remote_audit_events (actor_id, created_at DESC);
CREATE INDEX remote_audit_peer_idx ON remote_audit_events (peer_id, created_at DESC);
