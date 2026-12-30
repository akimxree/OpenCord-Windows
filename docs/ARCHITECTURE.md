# OpenCord Architecture

This document describes the current OpenCord 0.4.8 client and OpenCord 0.4.1 server architecture. It is intended for maintainers, self-hosters and reviewers who need to understand where data lives, which process owns each responsibility and how the pieces communicate.

## System overview

~~~text
+----------------------------+          +----------------------------+
| Windows client             |          | Android client             |
| React UI + Tauri IPC       |          | React UI + Tauri IPC       |
| Rust core: E2EE, storage   |          | Rust core: E2EE, storage   |
| WebRTC, files, updater     |          | WebRTC, files, updater     |
+-------------+--------------+          +-------------+--------------+
              | HTTPS / WebSocket                     |
              +-------------------+-------------------+
                                  |
                         +--------v---------+
                         | Caddy (TLS)      |
                         +--------+---------+
                                  |
                         +--------v---------+
                         | Axum API         |
                         | auth, presence,  |
                         | messages, calls, |
                         | friends, guilds  |
                         +----+--------+----+
                              |        |
                    +---------v-+    +-v---------+
                    | PostgreSQL|    | Local     |
                    | storage   |    | storage + |
                    +-----------+    | Git sync  |
                                     +-----------+

Optional self-host profile: Coturn (TURN relay, short-lived credentials)
Optional cloud service: FCM for Android push delivery
P2P rooms: direct WebRTC DataChannel path, no OpenCord API traffic
~~~

The repository contains both a native client and the self-hostable server. The Windows and Android repositories share the Rust server sources and most of the React interface. Each repository is buildable on its own.

## Components

### Client UI

- **React 19 + TypeScript + Vite** implement the chat workspace, friends, notifications, settings, community view, call panels and responsive mobile screens.
- **Tauri 2** provides the native window, filesystem and dialog integration, event bridge and secure storage integration.
- **@tauri-apps/api** connects the UI to Rust commands through the Tauri IPC bridge. The UI does not open the product HTTP API directly.

### Rust client core

The Rust core in **src-tauri/src/** owns network access, persistent state and security-sensitive operations.

| Module | Responsibility |
| --- | --- |
| lib.rs | Tauri commands, HTTP/WebSocket clients, auth, profiles, conversations, session lifecycle |
| e2ee.rs | X3DH shared-secret derivation, directional chains, ChaCha20-Poly1305, Double Ratchet primitives |
| storage.rs | Device identity, local cache, encrypted vault and persisted local state |
| remote_control.rs | Consent-based remote control signalling and input forwarding |
| updates.rs | Signed update manifest verification and update metadata |
| main.rs | Native entry point |

### Backend

The **server/** crate uses Axum and SQLx with PostgreSQL. Its main route groups are:

- **Authentication and profile:** registration, login, logout, recovery codes, password, avatar, banner, privacy fields, devices and prekey bundles.
- **Messaging:** encrypted direct messages, history, replies, reactions, receipts, edits and deletion.
- **Friends:** search, requests, accept/decline/cancel, remove, block/unblock and live presence.
- **Calls:** ICE configuration, WebRTC signalling support and remote-control audit events.
- **Attachments:** metadata registration, encrypted upload and download.
- **Push:** FCM token registration and notification dispatching.
- **Guilds:** Git-hosted YAML configuration, roles, channels, invites, audit, webhooks, revisions and fork.
- **Administration:** server information, invitation management, bootstrap and the **opencord-admin** CLI.

PostgreSQL migrations live in **server/migrations/** and are applied when the backend starts. The server never executes client message-decryption code.

## Communication flow

### Direct message

1. The sender types text in the React interface.
2. Rust checks the authenticated device session and resolves the conversation roster.
3. The core ensures per-device sessions and encrypts the message with a per-device envelope. The server payload starts as ciphertext, never plaintext.
4. The Axum API validates authentication, friendship policy, payload size and idempotency, then stores the ciphertext and routing metadata in PostgreSQL.
5. The backend emits WebSocket events and updates conversation timestamps.
6. Recipient devices decrypt with their device keys. Decrypted text is written to the encrypted local message vault and cache.
7. Reopening the chat reads cached plaintext when available instead of spending the same one-time key a second time.

### Presence and real-time events

- Clients keep an authenticated WebSocket connection to **/ws**.
- The server tracks active connections per user and emits presence changes, message events, receipts, friend changes and call signals.
- The client updates the conversation list, friend cards, counters and the open header from the same presence snapshot.
- Disconnects mark the user offline and preserve the last-seen value according to profile privacy.

### Attachments

1. The sender chooses a file through a native dialog.
2. Rust encrypts file bytes locally before upload.
3. Metadata is registered with the backend. The server stores the encrypted file and metadata, including the original file name and size.
4. Attachment key material is kept in the encrypted local attachment-key vault.
5. The recipient downloads ciphertext, decrypts locally and can open or save the original file.

### Calls and screen sharing

- WebRTC carries audio, video, display tracks and data-channel traffic between peers.
- The backend issues ICE server configuration. Public STUN is available by default. Self-hosters can enable Coturn for TURN relay credentials.
- Signalling and call state travel through authenticated API and WebSocket paths and are bound to a conversation.
- Remote control requires explicit consent and is recorded through remote-audit events. No remote input is sent before consent.

## Cryptographic boundary

- Device identity and prekeys are generated and held by the Rust client.
- X3DH establishes a shared secret from identity, signed prekey and optional one-time prekey material.
- ChaCha20-Poly1305 protects message content.
- The Double Ratchet advances sending and receiving chains and mixes fresh Diffie-Hellman output into the root key.
- Message and attachment key state is stored in an encrypted local vault. Clearing the local cache or signing out removes local decrypted material.
- Rust unit tests cover the cryptography primitives, storage, vault behaviour and serialization boundaries.

More detail, including what the operator can observe and what the protocol does not protect, is in [SECURITY_MODEL.md](SECURITY_MODEL.md).

## Storage model

### Client

- **Tauri app data:** server configuration, local encrypted cache, device identity, message vault, attachment keys and update state.
- **Windows Credential Manager:** local cache key and session token material.
- **Android native keyring store:** device and cache secrets on mobile.
- **WebView storage:** non-sensitive UI preferences and transient UI state only.

### Server

PostgreSQL stores users, friendship edges, conversations, ciphertext messages, reactions, receipts, devices, prekeys, sessions, invites, audit records, guild configuration snapshots and push tokens.

Self-hosted file storage contains encrypted attachments, isolated guild Git mirrors and generated deployment secrets. Production secrets and user data are excluded from Git.

## Self-hosting and deployment topology

The root **docker-compose.yml** defines:

1. **secrets-init** — generates missing deployment secrets with restricted permissions.
2. **db** — PostgreSQL 17 on an internal network with no published host port.
3. **backend** — builds and runs the Axum server, waits for database health and exposes readiness checks.
4. **caddy** — terminates HTTP/HTTPS and proxies to the backend.
5. **coturn** — optional profile for TURN media relay.

Deployment operations, HTTPS, registration modes, backup and restore are documented in [SELF_HOST.md](SELF_HOST.md).

## Guilds, communities and P2P rooms

- Guild configuration is code: **guild.yaml**, **roles.yaml**, **channels.yaml** and optional **members.yaml** are synchronized from an allow-listed Git repository.
- Configuration is validated before a database transaction is applied. Revisions are stored for audit and rollback preparation.
- Guild message transport is disabled while group E2EE is not implemented. The reserved table is not used for plaintext storage.
- P2P rooms use a signed invitation, manual offer/answer exchange, WebRTC DataChannels and room-key AES-GCM encryption. The host relays among guests in a star topology. There is no OpenCord API dependency for room traffic.
- P2P supports encrypted text, files up to the documented limits, microphone-only voice and screen sharing. Voice and screen media use WebRTC DTLS-SRTP with public STUN only; camera video and a TURN relay are not part of P2P rooms.

## Update architecture

- Release builds read an Ed25519-signed **manifest.json**.
- The manifest identifies the version, download URL, SHA-256 digest and release notes.
- The public verification key is embedded in the client.
- Windows publishes an installer and MSI. Android publishes a universal APK signed with the OpenCord Android release key.
- Authenticode signing for the Windows installer is not yet configured, which is documented as a release limitation.

## Design constraints

- Every message decryption must be serialized so one ratchet key cannot be spent by concurrent commands.
- The server is treated as an untrusted transport for direct-message content. Metadata protection is a separate, incomplete problem and is documented explicitly.
- Database migrations are forward-only at runtime. Backups must be taken before upgrades.
- The project deliberately keeps the standalone client, shared server and self-hosting recipe in the same repository so a fresh clone can reproduce the full verification path.
