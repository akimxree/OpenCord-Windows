# OpenCord Features

## Product boundary
OpenCord is a focused private space for two administrator-provisioned people. There is no public signup, server directory, group workspace, or feature expansion without a concrete two-person use case.

## Accounts and presence
- Admin-created accounts; login by username and password; logout, session restoration, and remote session revocation.
- Passwords hashed with Argon2id; session credentials held using Windows Credential Manager or an equivalent protected OS store.
- Presence states: Online, Do Not Disturb, Playing a Game, and Offline. Heartbeats, inactivity/connection leases, reconnect recovery, and real-time updates.

## Direct communication
- Text messages, chronological history, replies, editing/deleting own messages, timestamps, and read/delivery state.
- Delivery states: Sending, Sent, Delivered, Read, Failed. Retry-safe client IDs and synchronization after offline periods prevent duplicate display and lost pending work.
- Attachments: images, video, and general files up to 100 MB each; original file retained, optional generated preview, authorized download, and deletion policy.
- Reactions are supported as lightweight message feedback.

## Calls
- One-to-one voice and video calls, camera/microphone selection, mute/camera controls, per-user volume, call state, reconnect, and cleanup when a call ends.
- Screen sharing for a monitor or window with quality controls.
- WebRTC media with STUN and coturn TURN fallback; signaling is authenticated through the service. Calls are not part of the initial foundation milestone.

## Client experience
- Windows desktop shell, notifications, profile and local preferences, audio/video device settings, responsive conversation layout, accessible keyboard interactions, and clear connection/error states.
- Future Android client can use the same service contract; Android implementation is outside the Windows first release.

## Non-goals for the first foundation
No WebRTC implementation, production messaging workflow, public registration, or production infrastructure is introduced during Phase 1. UI sample data must be clearly separated from service state.
