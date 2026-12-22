# Call Audio Notifications — Stage 1

## Scope

Adds client-side audible call feedback using the Web Audio API. No backend schema, API, signaling protocol, or deployment configuration changes are required.

## Sounds

- Incoming call: repeating two-note ringtone.
- Outgoing call: repeating ringback tone after the invite has been sent.
- Call accepted: short confirmation tone.
- Locally rejected call: rejection tone.
- Call ended by either side: hang-up tone.
- Call setup error: warning tone.

The ringtone/ringback loop is stopped when the call moves into negotiation, ends, is rejected, or fails. The call signal sounds are independent of remote participant volume and speaker mute.

## Preferences

The call settings panel contains:
- A toggle for call sounds (enabled by default).
- A separate call-signal volume slider (75% by default).

Both values are persisted in `localStorage` together with the existing call device preferences.

## Runtime notes

- Audio is synthesized locally; no external audio files or network requests are used.
- A pointer or keyboard interaction unlocks/resumes the Web Audio context where the WebView requires a user gesture.
- Web Audio playback is expected to continue while the app window is minimized, while the app process remains running. This does not provide ringing after the app has exited.
- Real incoming/outgoing call audio still requires a second signed-in client to validate end-to-end behavior.

## Validation

The source changes were reviewed. Automated frontend compilation could not be completed in the build environment because `npm ci` could not fetch the locked Vite package from the npm registry before timeout, and the partial dependency installation does not contain React type definitions. Run `npm ci`, `npm run build`, and `npm run tauri build` on the Windows development machine before installing this update.
