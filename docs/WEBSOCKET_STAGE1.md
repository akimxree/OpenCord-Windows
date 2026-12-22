# WebSocket Stage 1 — server events

This stage adds an authenticated WebSocket endpoint at `GET /ws`.

- Authentication uses the existing 30-day session token. The handler accepts an Authorization bearer header; a `token` query parameter is also supported for clients whose WebSocket API cannot set custom headers. Keep query-token connections on TLS in production because URLs can be logged.
- When `POST /messages` stores a message, the server publishes a `message.created` event to the other members of that conversation.
- Events are delivered only to the intended recipient's authenticated WebSocket connection.
- The existing HTTP history and send endpoints remain unchanged.
- The event bus is in-memory and best-effort. A reconnecting client must fetch HTTP history to catch up. This is not yet a durable delivery/read receipt system.
- Ping/pong and disconnect handling are supported. Client reconnect/backoff is a client-stage task.

No database migration is required. The message is committed to PostgreSQL before the event is published.
