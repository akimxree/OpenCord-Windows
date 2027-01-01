-- Dedicated, public-only, immutable protected OTP namespace. Ordinary
-- device_one_time_prekeys and their publication/consumption are untouched.
CREATE TABLE protected_reservations (
    id UUID PRIMARY KEY,
    sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    client_id UUID NOT NULL,
    sender_device_key UUID NOT NULL,
    sender_public_key TEXT NOT NULL,
    sender_identity_key_public TEXT NOT NULL,
    intent_hash BYTEA NOT NULL CHECK(octet_length(intent_hash)=32),
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL CHECK(expires_at>created_at),
    linked_message_id UUID UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
    linked_at TIMESTAMPTZ,
    UNIQUE(sender_id,client_id),
    CHECK(sender_id<>recipient_id),
    CHECK(linked_message_id IS NULL OR linked_at IS NOT NULL)
);
CREATE INDEX protected_reservations_pending_idx
    ON protected_reservations(sender_id,expires_at) WHERE linked_at IS NULL;

CREATE TABLE protected_prekeys (
    otp_id UUID PRIMARY KEY,
    device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    owner_id UUID NOT NULL,
    device_key UUID NOT NULL,
    otp_public_hash BYTEA NOT NULL CHECK(octet_length(otp_public_hash)=32),
    record_hash BYTEA NOT NULL CHECK(octet_length(record_hash)=32),
    not_after_ms BIGINT NOT NULL CHECK(not_after_ms>0),
    record JSONB,
    reservation_id UUID REFERENCES protected_reservations(id) ON DELETE SET NULL,
    ever_reserved BOOLEAN NOT NULL DEFAULT FALSE,
    reserved_at TIMESTAMPTZ,
    retired_at TIMESTAMPTZ,
    UNIQUE(device_id,otp_public_hash),
    CHECK(ever_reserved=(reserved_at IS NOT NULL)),
    CHECK(reservation_id IS NULL OR ever_reserved),
    CHECK(record IS NOT NULL OR retired_at IS NOT NULL)
);
CREATE UNIQUE INDEX protected_prekeys_reservation_target_uq
    ON protected_prekeys(reservation_id,owner_id,device_key) WHERE reservation_id IS NOT NULL;
CREATE INDEX protected_prekeys_available_idx
    ON protected_prekeys(device_id,not_after_ms,otp_id) WHERE NOT ever_reserved AND record IS NOT NULL;
CREATE INDEX protected_prekeys_retire_idx
    ON protected_prekeys(not_after_ms,otp_id) WHERE record IS NOT NULL;

ALTER TABLE message_lifecycle ADD COLUMN protected_reservation_id UUID
    UNIQUE REFERENCES protected_reservations(id) ON DELETE RESTRICT;
-- Unreleased legacy test rows (if any) remain unreadable and naturally
-- expire. New/updated live protected payloads require a reservation in DB
-- as well as the transactional application check.
ALTER TABLE message_lifecycle ADD CONSTRAINT lifecycle_reserved_payload
    CHECK(payload IS NULL OR protected_reservation_id IS NOT NULL) NOT VALID;
