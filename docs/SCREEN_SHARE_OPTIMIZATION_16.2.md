# Package 16.2 — Screen Share Optimization

## Client changes

- Screen capture is capped at 1920×1080 and 60 FPS to avoid capturing a 1440p/4K desktop and then forcing the encoder to downscale it under load.
- The display track uses the `motion` content hint.
- The video sender is configured for an 8 Mbps maximum, 60 FPS, and `maintain-framerate` degradation preference. This is a ceiling, not a guaranteed bitrate; WebRTC congestion control may lower it.
- The previous sender parameters are restored when screen sharing stops. If setup fails, the previous parameters are rolled back.
- Every five seconds, the client logs outbound FPS, estimated bitrate, encoded frames, encoder quality limitation, remote-reported packet loss, selected ICE candidate types, and RTT. Logs use the `[OpenCord screen-share]` prefix.
- The local preview remains a direct preview of the captured stream. It is not a representation of the encoded/received quality.

## Video call presentation

- Fixed the participant name tag so it is a compact label rather than a full-screen overlay.
- Added explicit sizing and fitting for the local preview. The shared desktop is not mirrored.
- Restored the intended pill layout for the quality indicator selector.

## TURN configuration note

The bundled Coturn service explicitly runs with `--no-tls --no-dtls` and exposes port 3478 plus the UDP relay range. Therefore this profile supports `turn:` URLs over UDP/TCP, not `turns:` URLs. Do not advertise a `turns:...:5349` URL unless TLS is separately configured with certificates, a TLS listener, and the matching published port.

For the current bundled profile, configure the backend `TURN_URLS` with the UDP and TCP URLs on port 3478 only. On an existing server, update the value in `deploy/.env.production` and restart/recreate the backend so new ICE configurations no longer include the unsupported TLS endpoint. Do not paste the production environment file into chat.

## Test procedure

1. Start a video call and begin screen sharing.
2. Open the WebView2 developer console on the sender and filter for `[OpenCord screen-share]`.
3. Check `fps`, `bitrateKbps`, `qualityLimitation`, `remotePacketsLost`, `candidateRoute`, and `rttMs` while moving windows and scrolling.
4. Confirm the receiving participant sees smooth motion, then stop sharing and confirm the camera track resumes.
5. Repeat with both participants on their usual networks. A `relay` candidate indicates TURN is selected; `host`/`srflx` generally indicates a direct path.

The 8 Mbps cap and 60 FPS target are initial balanced settings, not a promise of 1080p/60 on every network or machine. The new stats are intended to identify whether remaining drops are caused by encoding, packet loss, or the selected network route.
