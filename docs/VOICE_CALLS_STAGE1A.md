# Voice Calls Stage 1A — authenticated signaling transport

This stage adds the authenticated server-side signaling path required by WebRTC. It does not yet activate microphone capture or replace the demo call panel; those belong to the desktop WebRTC client stage.

## API

`POST /calls/signal` requires `Authorization: Bearer <session-token>` and a JSON body:

```json
{
  "callId": "UUID",
  "conversationId": "UUID",
  "targetUserId": "UUID",
  "signalType": "invite|accept|reject|end|offer|answer|ice",
  "payload": {}
}
```

The server verifies the sender's session and verifies that sender and target are both members of the supplied conversation. Payloads are limited to 64 KiB. Signals are delivered to the target user's authenticated `/ws` connection as `call.signal` events. Existing `message.created` delivery is unchanged.

## Security and scope

- No public account discovery or room creation is introduced.
- Session tokens are read from the Windows Credential Manager by the Tauri command; React never receives them.
- Signaling payloads are transient and are not stored in PostgreSQL.
- This stage does not claim end-to-end encryption.
- WebRTC media transport, STUN/TURN configuration, microphone permissions, and call UI integration are not part of this backend transport patch.
