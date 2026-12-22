# Voice Calls Stage 3 — Screen sharing

## Implemented

- Screen sharing is available during an established video call.
- Uses the native `getDisplayMedia()` source picker exposed by WebView2; the user chooses a monitor or individual window in the picker.
- Replaces the existing outgoing WebRTC video sender track with the captured display track. It does not create another peer connection or require a new signaling message.
- The remote participant receives the screen through the existing video element.
- The local self-view switches to a preview of the shared screen.
- The user can stop sharing from the call controls or by ending the OS/browser capture session.
- When sharing stops, the sender restores the camera track if the camera is enabled; otherwise it sends no video track until the camera is enabled again.
- The microphone and audio connection remain active during screen sharing.
- Display capture tracks are stopped during call teardown.

## Constraints and limitations

- Screen sharing is available only in an active video call. Audio-only calls are not upgraded in this stage.
- Audio from the shared system/window is not captured; microphone audio continues normally.
- Available capture sources and permission prompts depend on the installed WebView2 runtime and Windows.
- `getDisplayMedia()` support and native picker behavior must be verified on the target Windows installation.
- No remote-network, TURN, or two-device media test has been performed as part of this implementation.
- Screen content is sent over the existing WebRTC video transport (DTLS-SRTP); this does not add custom E2EE or identity verification.

## Manual verification

1. Build the client and start a video call between two Windows devices.
2. On the sharing device, select the screen-share control.
3. Choose an entire monitor, then verify the remote participant sees it.
4. Stop sharing from the OpenCord control and verify the camera feed returns.
5. Start sharing again and stop it using the Windows/WebView2 capture UI; verify the camera feed returns.
6. Disable the camera, start sharing, then stop sharing; verify the remote video becomes blank and audio continues.
7. End the call while sharing and verify the Windows capture indicator disappears and camera/microphone tracks stop.
8. Repeat with an individual application window.
