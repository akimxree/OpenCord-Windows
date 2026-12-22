# Package 16.0 — Presence Reconciliation

## Scope
- Adds an authenticated Tauri command that retrieves the server's current contact-presence snapshot from `GET /presence`.
- Reconciles the active peer's displayed status after every successful WebSocket connection, including reconnects.
- Caches the latest snapshot/event status so the initial direct-conversation load cannot overwrite a status snapshot that arrived first.
- Continues to apply live `presence.updated` events immediately.
- No database migration and no UI redesign.

## Why
The server already tracks multiple authenticated socket connections and publishes live presence events. The WebSocket event bus is in-memory and best-effort, so a client can miss presence changes while disconnected. A fresh authenticated snapshot after reconnect closes that gap.

## Files changed
- `src-tauri/src/lib.rs`
- `src/App.tsx`

## Validation
Run from the project root:
```powershell
npm run build
cd src-tauri
cargo check --locked
cargo test --locked
cd ..
cd server
cargo check --locked
cargo test --locked
```
