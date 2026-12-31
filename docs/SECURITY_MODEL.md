# OpenCord Security Model

## Scope

This document describes the security properties of OpenCord 0.4.8 by platform and server 0.4.1, including trust boundaries, cryptographic mechanisms, operator visibility and known limitations. It is an engineering description, not an independent audit or a guarantee against every threat.

## Security goals

- Protect direct-message text and attachment contents from the OpenCord server and network observers.
- Prevent a compromised password from immediately exposing local decrypted history without the device state.
- Keep per-device encryption state isolated and make one-time ratchet material single-use.
- Give users a way to compare a safety number for a conversation.
- Authenticate release updates with a dedicated Ed25519 signing key and verify artifact checksums.
- Allow self-hosters to run the service without third-party chat infrastructure.

## Non-goals and limitations

- OpenCord does not hide all metadata from the server. The server sees account identity, relationships, conversation membership, timestamps, sizes, attachment names and sizes, reactions and delivery events.
- The protocol does not defend against a fully compromised device, a malicious operating system, a keylogger, a compromised browser runtime or an attacker who controls the endpoint after decryption.
- There is no independent third-party security audit at the time of writing.
- Group E2EE is not implemented. Guild message endpoints are disabled and must remain disabled until a group protocol is added.
- P2P rooms use a shared room secret. The host relays traffic and sees room membership. The design does not provide forward secrecy or metadata anonymity.
- The Windows installer is not yet Authenticode-signed. Users must rely on GitHub release integrity, SHA-256 checksums and the signed updater manifest.

## Trust boundaries

### User device

The device is trusted after boot. The Rust client owns device keys, encrypted vault keys, attachment keys and session material. The WebView receives decrypted content in memory to render it. A compromised WebView, injected script or malicious local process can observe rendered plaintext.

### OpenCord server

The server is trusted to authenticate accounts, enforce access-control policy, route ciphertext and maintain availability. Direct-message content is treated as untrusted ciphertext. The server can observe metadata and can decline service or delay events.

### Network

All production API and WebSocket traffic uses HTTPS/TLS for non-local servers. Release builds reject plaintext HTTP to non-local hosts. WebRTC media uses DTLS-SRTP, with TURN relaying ciphertext when configured.

### Update channel

GitHub Releases and the manifest are in the distribution path. The updater verifies an Ed25519 signature with a public key embedded in the client and checks the artifact SHA-256. Losing the release signing key would require shipping a client with a new embedded public key.

## Direct-message cryptography

### Key agreement and encapsulation

- The client publishes device identity material and prekeys.
- X25519 Diffie-Hellman operations feed X3DH shared-secret derivation.
- HKDF-SHA256 derives directional chain keys from the shared secret.
- ChaCha20-Poly1305 provides authenticated encryption for message payloads.
- The Double Ratchet mixes fresh Diffie-Hellman output into the root key and advances symmetric send/receive chains.
- A bounded skipped-message-key cache supports out-of-order delivery while limiting retained state.

### Per-device delivery

- Device identities are distinct. The sender prepares message envelopes for the devices in the conversation roster.
- Messages are encrypted before they cross the HTTP boundary. The backend stores opaque ciphertext.
- Public prekey bundles and device metadata are stored by the server so new sessions can be established.
- Safety numbers expose a conversation-level fingerprint that two users can compare through an independent channel.

### Local plaintext vault

A message key is intended to be single-use. The earlier implementation was able to consume a key while loading the inbox preview and then fail again when opening the chat. Version 0.4.8 stores successful decryptions in an encrypted local message vault, keyed by message id. The vault uses local encrypted storage and is cleared on sign-out and local-cache clearing.

The vault improves reliability across conversation switches, restarts and inbox previews. Messages whose ratchet material was already spent by an older client before the fix may remain unavailable.

## Authentication and session handling

- Passwords are hashed with Argon2 on the server.
- Session tokens are generated with cryptographically secure randomness and stored hashed in the database.
- Windows stores session material through Windows Credential Manager. Android uses the native keyring store integration.
- Changing the configured server clears the local session token and encrypted cache so accounts and E2EE state do not mix.
- Logout clears the decrypted message vault and attachment-key material in addition to revoking the current session.

## What the server can observe

The backend and an operator with database access can observe:

- Usernames, display names, accounts, public bio and privacy flags.
- Social graph and requests, including accepted and blocked relationships.
- Which two users share a conversation and message timestamps.
- Ciphertext length, message ids, reply relationships, edited/deleted state and receipt timestamps.
- Reaction emoji and the reacting user.
- Attachment metadata: original file name, MIME type, byte size, uploader and timestamps.
- Device records, public prekeys and session lifecycle.
- Call signalling metadata and remote-control audit events.
- Push registration tokens when FCM is enabled.
- Guild configuration, membership, roles, invites and audit records.

The server cannot read direct-message plaintext or decrypted attachment bytes when the client and protocol behave as designed.

Invisible presence hides the account last-seen timestamp from ordinary public profile and presence responses/events, even if the user otherwise allows last-seen visibility. The previous visibility preference is retained and applies when leaving Invisible. Hidden connections do not advance the public account last-seen value. This does not erase previously disclosed data or prevent activity inference through sent messages, call signalling, device distribution metadata or a trusted server operator. Do not disturb is a separate visible presence mode.

## Calls and remote control

- WebRTC handles media encryption with DTLS-SRTP. Signalling metadata passes through the OpenCord backend.
- STUN helps peers discover public addresses. TURN relays encrypted media when direct connectivity is unavailable. Self-hosters should provide Coturn for reliable internet calls.
- Remote control is consent-based. A controller cannot send input until a remote grant is accepted and audited.
- Input injection is currently implemented only on Windows hosts. Other clients, including Android, refuse an incoming control request. An Android client can still act as the controller of a Windows host.
- Screen capture remains visible through operating-system indicators. A user should not share sensitive content with an untrusted peer.

## Attachments

- File content is encrypted locally before upload.
- Original filenames, MIME types and sizes are visible to the server as metadata.
- Attachment keys are kept in the client's local encrypted state. Downloading ciphertext without the matching device state does not reveal file content.
- Malicious attachments remain possible. The client should treat downloaded media as untrusted input and the operating system's current application protections apply.

## Communities and guilds

- Guild definitions and permissions are validated server-side. Effective permissions combine everyone, member roles and overwrites with deny precedence.
- Guild configuration is synchronized from Git with restricted protocols, no hooks, no submodules and path canonicalization.
- Guild messages remain disabled because no group E2EE scheme is implemented. The reserved database table must not receive plaintext messages.
- Git repositories used as guild configuration are operator-controlled. A malicious configuration can grant permissions within the guild but is validated against schema and limits before it is applied.

## P2P rooms

- A signed invitation carries room identity, host public key, expiry, participant limit and a 32-byte room secret.
- Peers exchange signed offer and answer codes manually. The host forms a star topology and relays encrypted envelopes.
- Messages and file chunks use AES-GCM derived from the room secret. Envelopes carry an Ed25519 signature from the sender.
- The shared room secret is known to every participant and does not provide pairwise identity binding, forward secrecy or resistance to a malicious host who drops envelopes.
- The invitation secret must be transferred over a trusted channel. Anyone who obtains the invitation before its expiry can attempt to join within the host's admission rules.
- Microphone-only voice and screen sharing use WebRTC DTLS-SRTP on peer connections with public STUN. No TURN relay or camera-video mode is configured for P2P rooms. Media signalling travels through encrypted room envelopes, while the real-time media uses WebRTC transport keys rather than the shared AES-GCM room key. File size and message length limits are enforced.

## Supply chain and release integrity

- Node and Cargo lockfiles are committed.
- The validation workflow runs type checking, production builds, Chromium UI tests, server tests and Rust client tests.
- Release artifacts are accompanied by SHA256SUMS.
- The updater manifest is signed with a dedicated Ed25519 key. The private key is not stored in Git.
- Android APKs are signed with the OpenCord Android release certificate. Installing a build with a different signature requires removing the existing package and loses local encrypted state.
- The Windows installer currently has no Authenticode signature. SmartScreen warnings are expected until a code-signing certificate is configured.
- Deployment secrets are generated on the host under ignored data directories and mounted into containers as files.

## Operational recommendations

1. Use HTTPS with a valid certificate for every non-local deployment.
2. Protect the server, PostgreSQL, file storage, release signing key and Android keystore as production secrets.
3. Keep regular encrypted or access-controlled backups of PostgreSQL and the storage directory.
4. Review GitHub Actions logs and dependency update pull requests.
5. Rotate compromised credentials immediately. If a device is lost, revoke its session and device record.
6. Treat guild Git repositories, P2P invitation codes and downloaded files as untrusted input.
7. Do not enable guild message endpoints before a reviewed group E2EE design is implemented.

## Reporting vulnerabilities

Do not open a public issue containing exploit steps, user data or credentials. Follow [SECURITY.md](../SECURITY.md). Include affected version, platform, reproducible impact and a minimal proof of concept with secrets removed.
