# Voice Calls Stage 5 — Stability and persistent settings

## Added
- Persists selected microphone, speaker, camera, remote volume, audio processing toggles, and video quality in localStorage (`opencord.call.settings.v1`).
- Validates stored device IDs against the current device list and falls back to the system default when a device is no longer available.
- Listens for `MediaDevices.devicechange`; refreshes the device list and attempts to replace disconnected microphone/camera tracks with default devices.
- Reports unexpected media-track termination in the call status instead of silently leaving a dead track.
- Adds bounded ICE recovery: waits briefly for transient `disconnected` states, then attempts up to two ICE restarts with a fresh offer.
- Clears recovery timers and retry state when a call ends.
- Resets queued ICE candidates and recovery counters when a new call arrives or starts.

## Behavior and limitations
- Settings are stored locally per Windows client; they are not synchronized between users.
- Browser/WebView2 support and OS permissions still govern device enumeration and hot-plug events.
- ICE restart can recover transient network changes only when the signaling channel remains available. It cannot replace TURN for restrictive NATs or firewalls.
- Simultaneous renegotiation by both peers may still require a formal perfect-negotiation strategy.
- No two-device media test has been performed in this stage.

## Validation
- Source-level changes were reviewed against the current project structure.
- Run `npm run build` and `cargo check --manifest-path src-tauri/Cargo.toml` on Windows.
- Verify device hot-plug, persisted preferences, and network recovery with two clients before relying on calls.
