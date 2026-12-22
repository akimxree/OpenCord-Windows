-- Message experience foundation: replies, reactions and per-recipient receipts.
-- Additive migration; existing messages and attachments are preserved.

ALTER TABLE messages
    ADD COLUMN reply_to_message_id UUID NULL
        REFERENCES messages(id) ON DELETE SET NULL;

CREATE INDEX messages_reply_to_idx
    ON messages (reply_to_message_id)
    WHERE reply_to_message_id IS NOT NULL;

CREATE TABLE message_reactions (
    id UUID PRIMARY KEY,
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT message_reactions_emoji_valid
        CHECK (length(btrim(emoji)) BETWEEN 1 AND 32),
    CONSTRAINT message_reactions_unique_user_emoji
        UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX message_reactions_message_idx
    ON message_reactions (message_id, created_at);

CREATE TABLE message_receipts (
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delivered_at TIMESTAMPTZ,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, recipient_id),
    CONSTRAINT message_receipts_read_after_delivery
        CHECK (read_at IS NULL OR (delivered_at IS NOT NULL AND read_at >= delivered_at))
);

CREATE INDEX message_receipts_recipient_unread_idx
    ON message_receipts (recipient_id, message_id)
    WHERE read_at IS NULL;
