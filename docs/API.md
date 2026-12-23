# API Contract (Proposed)

All endpoints are versioned under `/api/v1`. Production uses HTTPS/WSS only. JSON uses UTF-8, UUID strings, UTC RFC 3339 timestamps, and structured errors `{ "error": { "code": "...", "message": "...", "request_id": "..." } }`. Authenticate with an opaque bearer session token; never put tokens in URLs. Enforce request size limits and authorization on every resource.

## HTTP
- `GET /health` — liveness only; returns `200 {"status":"ok"}` without secrets or dependency detail.
- `GET /health/ready` — checks PostgreSQL connectivity; returns `200 {"status":"ready","database":"connected"}` or `503` without exposing connection details.
- `POST /api/v1/auth/login` — `{username,password}` -> session token and expiry; rate limited. No public registration endpoint.
- `POST /api/v1/auth/logout` — revoke current session; `GET /api/v1/auth/me` — current account and status.
- `GET /api/v1/messages?before=<cursor>&limit=50` — bounded chronological page; clamp limit (1–100). Cursor is opaque and stable.
- `POST /api/v1/messages` — `{client_id, body, reply_to_id?}`. Client ID makes retries idempotent. Return canonical message and server timestamp.
- `PATCH /api/v1/messages/{id}` — edit own message; `DELETE /api/v1/messages/{id}` — soft-delete own message.
- `PUT /api/v1/messages/{id}/read` — mark read through message/cursor.
- `POST /api/v1/attachments` — authenticated multipart upload, max 100 MiB; validate declared and detected MIME, size, ownership, and safe generated storage name. Download through `GET /api/v1/attachments/{id}` after authorization.
- `GET/PUT /api/v1/settings` — validated non-secret settings.

## WebSocket
`GET /api/v1/realtime` upgrades to WSS after session authentication. Client sends heartbeat and optional last-event cursor. Server emits `ready`, `presence.changed`, `message.created`, `message.updated`, `message.deleted`, `message.receipt`, and `call.signal` events. Each envelope has `{event_id, type, occurred_at, payload}`. Clients deduplicate `event_id`, acknowledge where required, and request HTTP catch-up after reconnect. Enforce heartbeat timeout, bounded queues, payload limits, and backpressure.

## Signaling boundary
`call.signal` carries validated WebRTC offer/answer/ICE data only between the two authorized users. It is not a media relay and must not become an unauthenticated arbitrary broadcast. TURN credentials should be short-lived and issued by the service.

## Status semantics
Use `400` invalid input, `401` missing/invalid session, `403` forbidden resource, `404` absent resource, `409` conflict, `413` too large, `429` rate limit, and `5xx` unexpected server failure. Do not expose SQL, filesystem paths, or credential details in errors.


## Authentication (implemented)

- `POST /auth/login` — create a 30-day session using username/password.
- `GET /auth/me` — validate the bearer token and return the current user.
- `POST /auth/logout` — revoke the current session.

See [AUTHENTICATION.md](AUTHENTICATION.md) for account provisioning and client token-storage requirements. There is intentionally no public registration endpoint.


## Messaging Stage 1 (implemented)

- `GET /messages/direct` — authenticated; finds or creates the one direct conversation for the two provisioned users and returns its latest 50 messages plus the peer profile.
- `GET /messages?limit=50&before=<RFC3339 timestamp>` — authenticated; returns a bounded page of the direct conversation history in chronological order.
- `POST /messages` — authenticated; body `{ "conversation_id": "<uuid>", "content": "..." }`; persists a text message and returns the canonical message.
- Message content is limited to 10,000 Unicode characters. Only conversation members may send messages.
- This stage uses HTTP persistence and history retrieval. WebSocket push/reconnect is intentionally a following stage; clients must refresh history to see messages sent by the other user until realtime delivery is added.


## Attachments

Attachments are uploaded as raw request bodies (not JSON or multipart):

- `POST /attachments?conversation_id=<uuid>&filename=<url-encoded-filename>`
  - Requires `Authorization: Bearer <session-token>`.
  - `Content-Type` is optional and defaults to `application/octet-stream`.
  - Maximum body size: 100 MiB.
  - Creates a message and attachment metadata; returns `201 Created`.
- `GET /attachments?message_id=<uuid>`
  - Returns attachment metadata for a message, only to conversation members.
- `GET /attachments/<attachment-uuid>`
  - Streams the file to an authenticated conversation member.
  - Uses `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

File bytes are stored under the private server storage directory (default `<project-root>/storage`).
`OPENCORD_STORAGE_DIR` can override the path. Back up this directory together with PostgreSQL.

## Message Experience API (Package 15.2)

All endpoints below require `Authorization: Bearer <session-token>`.

- `GET /messages/{id}/reactions` — list reactions visible to conversation members.
- `POST /messages/{id}/reactions` — add the authenticated user's reaction; JSON body: `{ "emoji": "🔥" }`.
- `DELETE /messages/{id}/reactions` — remove the authenticated user's matching reaction; same JSON body.
- `GET /messages/{id}/receipts` — list delivery/read receipts; only the message sender may inspect them.
- `POST /messages/{id}/delivered` — mark a received message delivered for the authenticated recipient.
- `POST /messages/{id}/read` — mark a received message read (also sets delivered if absent).

Reaction and receipt changes are published over WebSocket as `message.reaction_added`, `message.reaction_removed`, and `message.receipt_updated`. Events are delivered only to members of the message's conversation. The desktop bridge emits these on `message-action-event`.

## Multi-device E2EE and real-time friends (0.2.0, deployed 24.12.2026)

All endpoints below require `Authorization: Bearer <session-token>`.

- `GET /devices/conversation/{id}/roster` — active E2EE devices of the conversation participants (peer devices first, own devices flagged `own`), no one-time prekeys, only for a conversation member; limit 32. Used by the client to wrap one content key per device (`OCMDE1:` envelope). Older servers answering 404/405 make the client fall back to the single-device path.
- WebSocket event `friends.changed` — `{ "event": "friends.changed", "kind": "request|accepted|declined|cancelled|removed|blocked|unblocked", "fromUserId": "<uuid>" }`, delivered to both sides of a friendship change (the client refreshes its friends overview and shows a toast for incoming `request` events only).
- Call signal type `screen_state` — soft `{ "sharing": true|false }` from the share owner; lets the remote controller auto-stop when the share ends. Every `remote_*` signal (including each `remote_input`/`remote_input_drop`, payload shortened to ≤512 chars) is recorded in `remote_audit_events` and visible via `GET /calls/remote-audit`.
