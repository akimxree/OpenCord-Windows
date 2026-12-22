# Voice Calls Stage 4 — Device and quality controls

## Added
- Enumerates available microphones, speakers, and cameras after media permission is granted.
- Allows switching microphone and camera during a call by acquiring a replacement track and using `RTCRtpSender.replaceTrack()`.
- Allows selecting the audio output with `HTMLMediaElement.setSinkId()` where supported by WebView2.
- Adds per-peer playback volume control.
- Exposes echo cancellation, noise suppression, and automatic gain control toggles; changing them replaces the active microphone track.
- Adds 480p, 720p, and 1080p camera capture constraints and applies changes to an active camera track.
- Adds an in-call settings panel.

## Limitations
- Device enumeration labels may remain generic until microphone/camera permission is granted.
- Audio output switching depends on WebView2 support for `setSinkId`; default output remains available otherwise.
- Quality settings are capture constraints, not a guaranteed negotiated bitrate or remote resolution.
- No real two-device media test has been performed.
- Settings are currently in-memory for the active client session; they are not synchronized or persisted.

## Validation
Static build and real-device testing remain to be run on the user's Windows machine.
