# OpenCord Package 16.2.1 — Screen Share 60 FPS

## Changes

- Screen-share capture now requests up to 1920×1080 at 60 FPS (`ideal: 60`, `max: 60`).
- The video sender is configured for a maximum of 60 FPS and an 8 Mbps bitrate ceiling.
- `contentHint = motion` and `maintain-framerate` remain enabled for moving desktop content.
- Camera capture constraints remain unchanged at 30 FPS; this change applies only to screen sharing.
- The 8 Mbps value is a ceiling, not a guaranteed bitrate. WebRTC congestion control can reduce bitrate or frame rate when the machine or network cannot sustain the target.

## Important limitation

Requesting 60 FPS does not guarantee a 60 FPS stream. The actual capture rate depends on the selected display/window, Windows capture pipeline, WebView2, encoder load, and available network bandwidth. The WebRTC stats logged by the existing patch should be used to verify the actual outgoing frame rate and quality-limitation reason.

## Validation

No build or two-user runtime test has been performed for this revision.
