# Database Design

## Engine and conventions
PostgreSQL is the source of truth. Use SQLx migrations checked into `migrations/`; apply schema changes forward and keep each migration reversible where practical. Use UUID primary keys, `timestamptz` in UTC, explicit foreign keys, restrictive constraints, and indexes matching access patterns. Application queries must be parameterized. Message history is fetched with a cursor and bounded page size, never loaded in full.

## Tables
- `users`: `id UUID PK`, unique normalized `username`, `password_hash`, `display_name`, `created_at`, `updated_at`, nullable `disabled_at`. Never store plaintext passwords.
- `sessions`: `id UUID PK`, `user_id FK users`, `token_hash` unique, `created_at`, `expires_at`, nullable `revoked_at`, `last_seen_at`, optional device label. Store only a hash of opaque session tokens server-side. Index `(user_id, revoked_at)` and expiry.
- `messages`: `id UUID PK`, `conversation_id UUID`, `sender_id FK users`, `client_id UUID`, nullable `reply_to_id FK messages`, `body`, `created_at`, `edited_at`, `deleted_at`. Unique `(sender_id, client_id)` enforces idempotency. Index `(conversation_id, created_at DESC, id DESC)` for cursor history. The initial product has one fixed two-user conversation; a conversation table can formalize it.
- `attachments`: `id UUID PK`, `message_id FK messages`, `owner_id FK users`, opaque `storage_key` unique, `original_name`, `mime_type`, `size_bytes CHECK (size_bytes BETWEEN 1 AND 104857600)`, optional `preview_key`, `created_at`, nullable `deleted_at`. Never put file bytes in PostgreSQL.
- `message_reactions`: `message_id FK messages`, `user_id FK users`, `reaction`, `created_at`, composite PK `(message_id,user_id,reaction)`.
- `user_settings`: `user_id PK/FK users`, JSONB for validated non-secret preferences, `updated_at`.
- `message_receipts` (recommended): `message_id FK`, `user_id FK`, `delivered_at`, `read_at`, composite PK `(message_id,user_id)`; indexes support unread lookup.

## Integrity and lifecycle
Deleting a user's account should be an explicit, audited operation with defined retention behavior. Message deletion is initially a soft delete (`deleted_at`) so history synchronization is deterministic. Attachment cleanup is asynchronous after database authorization is revoked. Enforce that reply targets and attachments belong to the same conversation in service logic or stronger constraints. Use transactions for message plus attachment metadata and for read receipt updates.

## Presence
Presence is ephemeral and should live in a short-lived service cache/lease, not as authoritative durable user state. Persist user-selected status preference if needed; derive Offline from expired heartbeat. A future multi-instance deployment needs shared presence coordination.
