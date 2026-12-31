# OpenCord Windows 0.5.0 — candidate validation

This branch is a **candidate source change**, not a signed release or deployment.

## Implemented
- Native Windows tray with explicit Open/Exit commands; close hides the native window and revokes native remote-input sessions first.
- Maximize/restore button and titlebar accessible while a screen share fills the remaining app viewport.
- App-owned security reset dialog uses OpenCord's modal, and installer status does not invoke WebView2 JavaScript alert. OS file/permission/share pickers are intentionally retained.
- Browser-based call cleanup fixes StrictMode duplicate event listeners; current call identity is pinned while another chat is selected. Second calls get a visible busy notice and correctly-scoped busy rejection.
- Remote session identity, explicit owner consent, local screen sharing and owner role are checked before accepting input; stop revokes locally before notifying the peer. No unattended access is added.
- Per-participant voice volume; server-backed personal chat/message pins and confirmed history clear; auth rules and server rate-limit countdown.
- Voice and short video messages use user-initiated capture, local preview, explicit send and the existing encrypted attachment path. QR profiles use local encoding/decoding and strict OpenCord profile payloads; scan only fills search.
- Notification activity includes friend request, update and second call entries.

## Verification
- Run npm ci, npm run typecheck, npm run build, npm run test:ui and npm run test:ui:050.
- Windows CI runs cargo test --lib --locked and unsigned cargo build --locked for the native client. The local review PC has Node/Edge but lacks Rust/Cargo and MSVC, so local browser tests are not proof that the native executable builds.
- Existing two-peer WebRTC browser smoke uses mocked Tauri and signaling transport, fake mic/camera and actual browser media/peer connections; it checks consent and ordered signaling but does not execute OS input injection.
- New UI test uses mock Tauri responses and synthetic media, not a production server.
- Physical Windows tray, notification area, OS media choices and full Windows installer should be checked against an unsigned candidate before release.
- Cross-platform sharing/playback and current-server authenticated/E2EE behavior require integration testing after Android and server candidates are available.

### Capture safety gate
Host mouse/keyboard consent is fail-closed: WebView must attest an entire live monitor capture, and native Windows must report exactly one monitor. A selected window, browser tab, unknown surface, disconnected capture, or multi-monitor setup cannot grant host input. The check is repeated for each executed command and when granting. Only view/files may be granted on other surfaces. Successful injected pressed inputs are tracked and released on revoke; closing the window revokes input and stops video capture while audio calls may continue.

The decrypted message vault now retains creation timestamps and compares RFC3339 instants (including fractional seconds and offsets). Clear-history purges use the E2EE session lock and remove only the confirmed conversation records at or before the server cutoff; later records and other conversations remain intact. Legacy records without creation timestamps are purged conservatively for that conversation.
