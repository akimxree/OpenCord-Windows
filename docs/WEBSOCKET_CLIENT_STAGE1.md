# WebSocket Client Stage 1

- The Tauri Rust process opens the authenticated WebSocket connection to the server.
- The session token is read from Windows Credential Manager and sent in the Authorization bearer header. It is never exposed to React.
- Incoming `message.created` JSON is forwarded to the React app as the `message-created` Tauri event.
- Connection state is forwarded as `ws-status` (`connecting`, `connected`, `disconnected`).
- The client reconnects automatically with exponential backoff (1, 2, 4, 8, then 15 seconds).
- On each successful connection, the frontend fetches HTTP message history to recover events missed while disconnected.
- Message IDs are deduplicated between HTTP history and WebSocket events.
- The four-second HTTP polling loop has been removed. HTTP remains the source for initial history, sending messages, and reconnect catch-up.
- Logging out stops the WebSocket task. The client does not use a token query parameter.
