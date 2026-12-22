# OpenCord Architecture

## Scope
OpenCord is a private communication product for two provisioned users. The first client is Windows 10/11 x64, built with Tauri 2, React, TypeScript, and Vite. The service is Rust, Tokio, Axum, and SQLx backed by PostgreSQL. The architecture leaves room for a later Android client through a platform-neutral HTTP/WebSocket API.

## Components
- **Desktop UI (React):** navigation, conversation rendering, settings, call controls, accessibility, and presentation state. It does not own secrets or perform privileged OS operations directly.
- **Tauri host (Rust):** application lifecycle, Windows notifications and credential-store access, local device integration, and narrowly scoped commands exposed to the UI.
- **Application service (Axum):** authentication, session revocation, presence, message persistence and synchronization, attachment authorization, WebSocket events, and WebRTC signaling. Media is peer-to-peer where possible; STUN/TURN assists connectivity.
- **PostgreSQL:** durable accounts, sessions, messages, attachment metadata, reactions, and preferences. Binary attachment data is stored outside the database.
- **File store:** server-controlled private object/filesystem storage. Only authorized attachment endpoints may read it.

## Interaction and trust boundaries
The client makes HTTPS requests to the service and establishes an authenticated WSS connection. The service validates every operation and owns durable ordering and authorization. UI state is a cache, not an authority. The Tauri bridge is local and should expose small typed operations rather than a general shell or filesystem interface. The server communicates with PostgreSQL through SQLx and with a private file store through a storage abstraction. WebRTC signaling uses the authenticated realtime channel; media encryption and network traversal are handled by WebRTC and configured TURN infrastructure.

## Deployment shape
A self-hosted deployment consists of the Rust service, PostgreSQL, private attachment storage, TLS-terminating ingress, and coturn when direct connectivity is insufficient. PostgreSQL and storage must not be publicly exposed. Development Compose is for local dependencies only and must not be treated as production deployment configuration.

## Reliability
Use server-generated timestamps and stable UUIDs. Mutating requests carry client-generated idempotency IDs. WebSocket reconnect performs cursor-based synchronization; event delivery can be repeated, so consumers deduplicate by event/message ID. Presence expires by heartbeat lease rather than socket existence alone. Paginate history and bound uploads and request bodies.

## Suggested repository layout
`client/` contains the Tauri/React app; `server/` the Axum service; `migrations/` versioned SQL migrations; `docs/` product and engineering decisions; `infrastructure/` deployment examples. The current scaffold may keep client files at its existing root until an intentional restructuring is approved.

## OpenCord 2.0 changes already in the tree (first Stage 1 package)
- **Unified calls.** `src/hooks/useVoiceCall.ts` always negotiates audio first and reserves a `sendrecv` video transceiver plus a second audio transceiver (screen audio). `toggleCamera` acquires/releases the camera track on demand and uses `replaceTrack`; `remoteHasVideo` drives the call UI. `src/components/call/CallPanel.tsx` is the single call surface (replaces the deleted `VoiceCallPanel`/`VideoCallPanel` components); only the dedicated `<audio>` element plays call sound.
- **In-call chat.** `src/features/call-chat/CallChatPanel.tsx` is rendered as a sidebar of the call stage and binds to the parent's existing `messages`, `draft`, reply/reaction handlers and Tauri commands. No second chat transport or store exists. Width/open state live in `localStorage` (`opencord.call.chatWidth`, `opencord.call.chatOpen`); on narrow windows the panel becomes a drawer.
- **Clipboard images.** `App.tsx` reads an image file from the textarea `paste` event, previews it, and sends Base64 to the new Tauri command `attachments_upload_clipboard`. Rust validates Base64, 25 MiB limit, image magic bytes and MIME consistency, then uploads through the existing `/attachments` endpoint via the shared `upload_attachment_data` helper. The server still stores the file in private attachment storage; message rows never contain Base64 payloads.
- **Shared client types.** `src/features/chat/types.ts` holds message/attachment types and pure formatting helpers used by both chat surfaces.
- **Branding/assets.** `scripts/generate_icons.py` regenerates the OpenCord icon set; `public/opencord-icon.png` is the favicon and in-app mark. Product name is `OpenCord`; minimum window is 960×640.
- **Still planned, not present:** locale dictionaries, local SQLite/outbox, device identity/keys, P2P DataChannels, E2EE, remote control, stickers, updater. See `docs/AUDIT_STAGE0.md`.
