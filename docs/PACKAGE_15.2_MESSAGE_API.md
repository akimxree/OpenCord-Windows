# Package 15.2 — Message API

## Included

- Authenticated reaction list/add/remove endpoints.
- Authenticated delivery and read receipt endpoints.
- Receipt rows initialized when a new message is sent; old messages are backfilled when a recipient marks them delivered/read.
- Sender-only receipt inspection.
- Conversation membership validation for all message actions.
- WebSocket broadcasts for reaction and receipt changes, filtered per recipient.
- Tauri commands: `messages_reactions`, `messages_reaction_add`, `messages_reaction_remove`, `messages_receipts`, `messages_mark_delivered`, `messages_mark_read`.
- Native WebSocket bridge emits action events as `message-action-event`.

## API

`POST /messages/{id}/reactions` with `{ "emoji": "🔥" }`

`DELETE /messages/{id}/reactions` with `{ "emoji": "🔥" }`

`GET /messages/{id}/reactions`

`GET /messages/{id}/receipts` (message sender only)

`POST /messages/{id}/delivered`

`POST /messages/{id}/read`

## Safety

- A message must exist, not be deleted, and belong to a conversation the caller participates in.
- Users can only add/remove their own reactions.
- Only the recipient can update their receipt; only the sender can inspect receipts.
- `read` always implies `delivered`.
- Existing messages get receipt rows lazily when the recipient first marks them delivered/read.

## Validation status

The archive was inspected and the source changes were reviewed. This build environment does not contain Rust/Cargo, and the archive does not include `node_modules`, so Rust compilation/tests and the frontend build could not be run here. Run the validation commands below on the development machine before deployment.
