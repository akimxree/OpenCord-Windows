# Package 15.1 — Message Experience Foundation

## Scope

This package adds the additive database and API foundation for message replies, reactions, and per-recipient delivery/read receipts. The existing Package 14.7 frontend and visual design are intentionally unchanged.

## Changes

- Adds nullable `messages.reply_to_message_id` with `ON DELETE SET NULL` and an index.
- Adds `message_reactions`, unique per `(message_id, user_id, emoji)`, with message/user cascade cleanup.
- Adds `message_receipts`, unique per `(message_id, recipient_id)`, with `delivered_at` and `read_at` timestamps and a consistency check.
- Extends message DTOs with `replyToMessageId`.
- Accepts optional `reply_to_message_id` when sending a message.
- Validates that a reply target exists, is not deleted, and belongs to the same conversation as the new message.
- Returns reply references in direct conversation history, paginated history, send, edit, and delete responses.

## Migration

`server/migrations/20261222150000_message_experience.up.sql` is additive and preserves existing messages. SQLx applies it automatically when the backend starts, following the existing migration mechanism.

Rollback file: `server/migrations/20261222150000_message_experience.down.sql`.

## Not included yet

- Reaction add/remove endpoints and WebSocket events.
- Delivered/read receipt update endpoints and WebSocket events.
- Frontend reply/reaction/read-state UI.

These are deliberately split into later packages so the schema and reply validation can be checked before wiring real-time behavior.

## Validation status

Source-level review completed. Rust build/test execution was not available in the packaging environment because the Rust toolchain (`cargo`) is not installed. Do not deploy this package to production until `cargo check --locked` and `cargo test --locked` pass locally and the migration has been reviewed against a fresh database backup.
