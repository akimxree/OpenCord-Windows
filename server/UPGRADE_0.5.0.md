# OpenCord server 0.5.0

## Client API
All endpoints below require the existing Bearer session. All changes are scoped to the authenticated member.

- `GET /messages/conversations/{id}/preferences`: `{pinned, clearedAt, pinnedMessageIds}`.
- `PATCH /messages/conversations/{id}/preferences`: `{"pinned":true|false}`.
- `POST /messages/conversations/{id}/clear`: clear **my history only**, not the peer's; returns preferences. Prior messages are hidden by the saved timestamp (including history pages and attachment reads). The peer retains their history. Updated clients must remove cached messages at or before `clearedAt`.
- `POST /messages/conversations/{id}/clear-both`: requires `{"confirmBoth":true}`; clears the live history for both direct members, tombstones content, removes reactions, receipts and attachment metadata/files and sends private `conversation.preferences` events to both. Backups and independently exported copies follow existing retention.
- `PUT /messages/{messageId}/pin`: `{"pinned":true|false}`; personal message pins limited to 100 per chat.
- `GET /messages/conversations` includes the three preferences above and returns pinned chats first. Older clients may ignore the additional response fields.
- Registration: 3–32 ASCII lowercase username characters, starts with a letter, remaining characters a–z, 0–9, underscore, dot, hyphen; password 12–128 printable ASCII. Existing login remains compatible. Registration/global limit increased from 10 to 20/hour; login and registration 429 responses include `Retry-After` and `retryAfterSeconds`.

Remote assist: the server now requires an accepted call, active screen sharing by the owner, an explicit request and owner grant matching the requested permissions, valid peer roles, and the correct action area. The existing native signed-signal validation and explicit consent remain required; this server gate does not replace them. End/share-stop/revoke immediately removes the grant. Grants expire; a fresh call/consent is required after server restart. New audit rows do not store input contents, and prior input payloads are redacted in the audit API. Existing logs should be reviewed separately under the operator's data retention policy.

## Deployment checklist
1. Coordinate both client branches with the other developer; do not overwrite stable. Build and verify against a disposable PostgreSQL 17 database.
2. On production, inspect running container versions and take a verified backup (database plus storage); do not change the environment/secrets or database volume.
3. Build the new backend image from the reviewed revision; stop active calls gracefully and restart **backend only**, retaining existing PostgreSQL/Caddy/TURN containers.
4. SQLx applies migration `20270107000000_conversation_preferences` automatically. Check readiness and the version endpoint, then test only using authorized test accounts; never use customer chats.
5. Rollback: restore prior backend image if health fails. The additive migration is compatible with older code; avoid dropping user preferences unless an explicit data restoration plan is approved.

## Verification
- `cargo test --locked --manifest-path server/Cargo.toml`
- `cargo build --locked --manifest-path server/Cargo.toml --bin opencord-server`
- Run `python3 server/tests/qa_preferences.py` with a disposable local OpenCord API on port 55430 and a PostgreSQL test DB; never point the smoke test at production. It creates temporary users and messages in that DB.
