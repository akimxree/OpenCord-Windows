# Voice Calls Stage 1B — WebRTC audio client

## Scope

This stage replaces the voice-call demo controls with a real browser WebRTC audio path in the Windows WebView2 client. The existing Rust backend remains the signaling relay; media is intended to flow peer-to-peer.

## Implemented

- Microphone capture through `navigator.mediaDevices.getUserMedia()`.
- Audio processing constraints: echo cancellation, noise suppression, and automatic gain control.
- `RTCPeerConnection` with Google public STUN endpoints.
- Offer/answer SDP exchange over the existing authenticated `call.signal` WebSocket event path.
- ICE candidate exchange, including candidates that arrive before the remote description is installed.
- Incoming call, accept, reject, outgoing call, mute, speaker mute, and hang-up flows.
- Remote audio playback in the existing Neutral Blue voice-call surface.
- Connection/error states in the call UI.

## Signaling sequence

1. Caller obtains microphone access and sends `invite`.
2. Callee receives the invite and chooses accept or reject.
3. On accept, both sides prepare their audio peer connection; caller creates and sends SDP offer.
4. Callee applies the offer, creates an SDP answer, and sends it back.
5. Both sides exchange ICE candidates until the peer connection is established.
6. Audio is sent directly over WebRTC using DTLS-SRTP.

## Current limitations

- TURN is not configured in this stage. STUN-only connectivity will work in many networks, but symmetric NATs, restrictive firewalls, and some corporate/mobile networks may prevent a direct connection. A coturn deployment and short-lived TURN credentials are required for reliable fallback.
- This stage implements audio only. Video and screen sharing remain out of scope.
- Device selection UI and per-participant volume are not yet implemented.
- No end-to-end identity verification or custom E2EE layer is claimed. WebRTC media transport uses DTLS-SRTP.
- Real microphone permission and two-device audio tests are required on Windows/WebView2 before marking the stage verified.

## Local test

1. Start the backend and sign in to OpenCord on two Windows clients using the two private accounts.
2. Ensure Windows microphone privacy settings allow desktop apps to access the microphone.
3. Start a voice call from one client and accept it on the other.
4. Confirm both call surfaces show `СОЕДИНЕНИЕ УСТАНОВЛЕНО` and that each side can hear the other.
5. Toggle mute on each side, then hang up and confirm both clients return to the conversation.
6. Repeat with clients on different networks. If direct ICE fails, this is expected until TURN is configured.

## Operational notes

The backend only relays small signaling messages. Audio media does not pass through the 2-core / 2-GB VPS in this P2P design. The STUN service is currently a public Google endpoint; production configuration should make ICE servers configurable and add coturn credentials from the server.
