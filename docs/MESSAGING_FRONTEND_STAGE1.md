# Messaging Frontend Stage 1

The desktop client now uses the authenticated Rust API for the direct conversation.

## Connected operations

- `messages_direct` calls `GET /messages/direct` and obtains the peer, conversation ID, and latest messages.
- `messages_history` calls `GET /messages?limit=100`.
- `messages_send` calls `POST /messages` with `conversation_id` and `content`.

The Tauri commands read the session token from Windows Credential Manager. The token is never exposed to React, browser storage, or the UI.

## Refresh behavior

Until the WebSocket stage is implemented, the client refreshes message history every four seconds while the direct conversation is open. This is HTTP polling, not push-based real-time delivery.

## Current scope

Text messages are connected end-to-end. Attachments, reactions, editing, deletion, typing indicators, and WebSocket delivery are not part of this stage. Existing call panels and the approved Neutral Blue / Editorial layout are retained.
