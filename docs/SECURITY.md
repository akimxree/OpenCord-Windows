# Security Model

## Accounts and sessions
Only two administrator-provisioned accounts are allowed; no open registration. Hash passwords with Argon2id using maintained parameters and unique salts. Use generic login failures and rate limits. Issue high-entropy opaque session tokens, transmit only over TLS, keep token hashes in the database, rotate/revoke sessions, and apply expiry. On Windows store client tokens in Windows Credential Manager (or an equivalent protected OS facility), never localStorage, plaintext files, logs, or source code. Clear local credentials on logout/revocation.

## Transport and authorization
Require TLS for HTTP and WSS in deployments; reject insecure production origins. Authenticate every HTTP request and WebSocket upgrade, authorize every message and attachment against the two-user conversation, validate origins, and use CSRF protections if cookie auth is ever introduced. Keep PostgreSQL and file storage on private networks. Secrets arrive through deployment secret management or local ignored environment files; commit only placeholders.

## Input and files
Validate lengths, IDs, enums, and content types at the server boundary. Limit request bodies, rate-limit login and uploads, inspect actual file signatures, generate opaque storage names, prevent path traversal, and serve downloads only after authorization. Apply least-privilege filesystem permissions and avoid executing uploaded content. Keep originals and create previews with resource limits and a safe image/video processing pipeline.

## Client and native bridge
Tauri capabilities should grant only required permissions. Do not expose shell execution or broad filesystem access to the webview. Keep CSP restrictive, avoid remote scripts, validate all command arguments, and treat UI values as untrusted. Do not log passwords, tokens, message bodies, or call credentials.

## WebRTC and operations
Use authenticated signaling and short-lived TURN credentials. WebRTC encrypts media in transit; document peer address exposure and use TURN-only policy if the threat model requires it. Close tracks and peer connections on call end. Patch dependencies, protect backups, audit account/session changes, monitor without collecting message contents, and define incident response and data-retention procedures. The design is not a claim of end-to-end encrypted message storage; database operators can access persisted message content unless a separate E2EE protocol is designed and reviewed.
