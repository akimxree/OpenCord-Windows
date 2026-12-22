# Development Roadmap

## Phase 1 — Foundation
Inspect repository and toolchain; establish Tauri 2 + React + TypeScript + Vite client, Rust host, Axum/Tokio service skeleton, PostgreSQL Compose configuration, project documentation, and build checks. No full messaging or WebRTC. Exit when client/server compile and configuration is documented.

## Phase 2 — Design and UI
Deliver polished login, main shell, contacts, profile, settings, audio/video settings, and call surfaces. Sample data is temporary and isolated behind client services. Validate keyboard, scaling, and Windows visual behavior.

## Phase 3 — Backend and authentication
[In progress] PostgreSQL connection pooling and automatic SQLx migrations are implemented. Next: add typed database models/queries, admin provisioning, Argon2id login, secure sessions/revocation, WebSocket authentication, heartbeat, and presence state synchronization.

## Phase 4 — Messaging
Implement durable text messages, idempotent send, reconnect sync, pagination, replies, edit/delete, receipts, delivery/read state, and offline catch-up.

## Phase 5 — Attachments
Implement authorized upload/download, 100 MB limit, MIME/signature checks, safe storage keys, previews, deletion, and storage accounting.

## Phase 6 — Voice
Implement WebRTC voice, device selection, echo cancellation/noise controls, volume, reconnect, TURN fallback, and deterministic media cleanup. Test real networks and audio devices.

## Phase 7 — Video and screen sharing
Add camera selection, video calls, monitor/window sharing, quality controls, permission UX, and resource lifecycle tests.

## Phase 8 — Polish and release
Optimize, fix defects, review security, test Windows 10/11, produce installer and update strategy, and document server installation/backup/restore. Do not mark capabilities complete before verification.

Each phase requires review of existing code, documented behavior, compilation and relevant tests before proceeding. Later phases require explicit product direction; do not silently expand scope.


## Voice calls — Stage 5
- [x] Persistent local device and quality preferences
- [x] Device hot-plug detection and fallback attempts
- [x] Bounded ICE restart recovery
- [ ] Two-device validation and TURN deployment


## Voice calls — Stage 6
- [x] Authenticated ICE configuration endpoint
- [x] Time-limited Coturn REST credentials (server-side shared secret)
- [x] Optional Coturn Docker Compose profile
- [ ] Configure public DNS, firewall, TLS, and VPS deployment
- [ ] Validate TURN relay between two separate networks


## Remote connectivity — Stage 7
- [x] Configurable desktop API origin via `OPENCORD_API_BASE` (REST and WSS derive from one origin)
- [x] Release builds require HTTPS for non-local API endpoints
- [x] Document Caddy reverse-proxy boundary and DNS/firewall prerequisites
- [x] Correct Coturn Compose service placement and keep it opt-in
- [ ] Configure real DNS, HTTPS, firewall, and VPS deployment
- [ ] Validate remote REST + WebSocket from a second network
- [ ] Configure TURN TLS/public relay and validate media relay


## Stage 8 — Deployment Preparation

Prepared a production Dockerfile, Compose stack (PostgreSQL, Axum backend, Caddy, opt-in Coturn), production environment template, health checks, bind-mounted persistent data, and backup script. This is preparation only; DNS, firewall, TLS, TURN TLS, VPS deployment, and two-network validation remain pending. See `deploy/DEPLOYMENT_STAGE8.md`.
