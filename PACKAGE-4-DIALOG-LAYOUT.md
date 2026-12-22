# OpenCord Package 4 — Dialog screen layout

This patch aligns the existing conversation workspace with designer screen 01 (Диалог).

## Changed file
- `src/styles/designer-overrides.css`

## What changed
- Workspace now uses the designer's three-column composition: 72px navigation rail, 288px Inbox, flexible conversation stage.
- Added the 12px outer inset and inter-panel spacing from the reference layout.
- Rail and Inbox now render as separate rounded surfaces.
- Conversation stage receives the reference rounded frame and header height.
- Message stream spacing and composer shell are aligned to the reference.
- Contact details remain available as an overlay drawer, opened by the existing details button, rather than consuming a permanent fourth column.
- Added narrower-window behavior without changing application state or event handlers.

No React/TypeScript, Rust, backend, API, WebSocket, attachment, or WebRTC logic was changed.

## Apply
Extract this archive over the project, replacing `src/styles/designer-overrides.css`.

## Verify
Run:
```powershell
npm run build
npx tsc --noEmit
npm run tauri dev
```
