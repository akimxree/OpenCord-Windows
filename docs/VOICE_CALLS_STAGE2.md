# Voice Calls Stage 2 — WebRTC video

## Scope

This stage extends the existing Stage 1B peer-to-peer call flow to video calls. It reuses the authenticated signaling relay and the same RTCPeerConnection for audio and video.

## Implemented

- Video-call invitations carry `media: "video"`; audio invitations remain `media: "audio"`.
- Incoming invitations select the correct audio or video call surface.
- Camera and microphone are captured together for video calls.
- Video tracks are added to the existing WebRTC peer connection alongside audio tracks.
- Remote audio and video are rendered in the call surface.
- Local camera preview is shown as a small self-view.
- Camera and microphone can be toggled during a call by enabling/disabling their existing media tracks.
- Video surface includes incoming accept/reject, hang-up, call duration, and a fullscreen action for the remote video element.
- Existing voice-call UI and signaling remain in place.

## Signaling

The call setup remains the Stage 1B invite → accept → offer/answer → ICE flow. The `media` value is carried in the invite payload so the recipient knows whether to request camera access before accepting. No new backend endpoint or database migration is required.

## Limitations

- This stage does not implement screen sharing.
- TURN is still not configured; some NAT/firewall combinations will need coturn.
- Camera selection, resolution selection, bandwidth adaptation controls, and per-device audio routing are not implemented.
- The fullscreen control depends on WebView2/browser fullscreen support.
- The video path has not yet been verified between two physical devices. A successful frontend build does not prove camera permission, codec negotiation, or real network connectivity.
- WebRTC media is protected by DTLS-SRTP; this is not a claim of custom end-to-end encryption or identity verification.

## Manual verification

1. Build the frontend and Tauri client.
2. Sign in from two separate Windows devices.
3. Start a video call and accept it on the other device.
4. Verify remote audio, remote video, and local preview on both clients.
5. Toggle microphone and camera independently.
6. Confirm the other client sees/hears the expected changes.
7. Hang up from either side and verify that camera and microphone indicators turn off.
8. Repeat across different networks after secure remote server connectivity and TURN have been configured.
