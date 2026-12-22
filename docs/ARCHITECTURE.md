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
