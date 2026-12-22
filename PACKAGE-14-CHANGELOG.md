# OpenCord Package 14

## Included

- Fixed the alignment and sizing of the Private connection card in the Context Panel.
- Added shared easing and entrance motion for popovers and overlays, with smoother Context Panel width/opacity transitions.
- Suppressed the native WebView context menu on empty areas and non-actionable message areas. Right-clicking an owned message opens OpenCord's message actions.
- Replaced the native window frame with a custom OpenCord title bar and minimize, maximize/restore, and close controls.
- Set the initial window size to 1180x760 logical pixels and enforced a minimum size of 1180x760 to preserve the four-column layout.
- Added message editing and soft deletion. Only the author can edit or delete a message. Updates and deletions are broadcast to the other conversation member over the existing WebSocket.

## Backend API

- `PUT /messages/{id}` edits an owned, non-deleted message.
- `DELETE /messages/{id}` soft-deletes an owned, non-deleted message.
- Both endpoints require the existing bearer session and return the updated message DTO.
- The existing `edited_at` and `deleted_at` columns from the initial schema are reused. No database migration is required.
- WebSocket message events now include `message.updated` and `message.deleted` in addition to `message.created`.

## Validation status

This package was assembled from the user's latest Package 13 project archive. Full `npm run build`, Cargo checks/tests, and a live two-account test have not been run in the packaging environment. Run the checks locally before deploying the backend. The production VPS has not been changed.


## Package 16.2.1 — Screen Share 60 FPS

- Raised screen-share capture target from 30 FPS to 60 FPS (up to 1080p).
- Raised the sender frame-rate ceiling to 60 FPS and bitrate ceiling from 6 to 8 Mbps.
- Kept camera capture at 30 FPS; only screen sharing is affected.
- Added `docs/SCREEN_SHARE_16.2.1_60FPS.md` with limitations and validation status.
