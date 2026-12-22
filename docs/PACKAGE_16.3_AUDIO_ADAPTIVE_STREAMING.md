# Package 16.3 — Screen Share Audio + Adaptive Streaming

## Client changes

- Added a second audio transceiver during initial peer-connection negotiation. This reserves an audio media section for desktop audio so starting a share does not require a mid-call SDP renegotiation.
- Screen capture requests system audio when the user has enabled **Передавать системный звук**. Windows/WebView2 only supplies an audio track when the selected capture source and native picker support it and the user allows sharing audio.
- Captured desktop audio is routed through Web Audio gain control and sent on the reserved audio sender. The microphone remains on its original sender, so microphone mute and microphone processing remain independent.
- Added a live system-audio volume slider. It changes the gain node without renegotiating the call.
- Stops the system-audio sender and closes the audio context when screen sharing or the call ends.
- Added adaptive screen-share quality tiers based on sender FPS and WebRTC's CPU quality-limitation signal:
  - 1080p / 60 FPS / up to 8 Mbps
  - 1080p / 45 FPS / up to 6 Mbps
  - 1080p / 30 FPS / up to 5 Mbps
  - 720p / 30 FPS / up to 3.5 Mbps
  - 540p / 24 FPS / up to 2.2 Mbps
- Quality is lowered after repeated CPU/FPS pressure and raised gradually after sustained healthy samples. The browser and network can still deliver less than the requested tier.

## Server changes

None. Signaling already transports SDP and ICE candidates, and media remains WebRTC peer-to-peer or TURN-relayed.

## Compatibility notes

- System audio availability depends on the Windows version, WebView2 runtime, capture surface, and the native screen picker. If no audio track is returned, video sharing continues and the UI displays a warning.
- For reliable system-audio capture, select the entire display and enable the Windows picker option to share system audio when offered. Some individual-window capture modes may not provide audio.
- Both clients must run a build containing this package because the reserved audio transceiver is negotiated when the call is first established.
- Adaptive quality relies on WebRTC sender statistics. If the runtime omits FPS/CPU stats, automatic downshifting may be less responsive.

## Validation

Run `npm ci`, `npm run build`, and `npm run tauri build` on Windows before distributing. Then test a video call between two Package 16.3 clients, including microphone mute, system-audio mute/volume, stopping the share, ending the call, and a GPU/CPU-heavy game.
