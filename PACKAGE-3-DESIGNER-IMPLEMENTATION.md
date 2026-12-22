# OpenCord Package 3 — Designer implementation foundation

This package starts a real implementation pass against the supplied 13-screen HTML handoff rather than continuing the previous incremental polish.

## Included
- Replaced the accumulated visual override stack at runtime with a dedicated designer stylesheet loaded after the existing component styles.
- Rebuilt the four-column workspace proportions, rail, Inbox, conversation header/stream/composer, Context Panel, authentication surface, and attachment cards around the handoff's actual palette and typography.
- Applied the handoff's exact core tokens: `#08080A`, `#101114`, `#141519`, `#25262D`, `#F1F1F4`, `#9A9CA8`, `#FF5E00`, `#FF007A`, `#7CFFCB`, `#00D2FF`, `#FF3B5C`.
- Used Golos Text and removed the oversized chat-intro hero from the live conversation view to match the supplied Dialog / Empty Conversation screens.
- Implemented the UI Kit responsive rule: full columns at 1280px+, overlay panels at 960–1279px, Inbox collapses to a rail/overlay below 960px; minimum target 800×600.
- Kept reduced-motion support and keyboard focus visibility.

## Files changed
- `src/App.tsx` — imports the designer implementation stylesheet.
- `src/styles/designer-overrides.css` — new layout and component implementation.

## Explicitly untouched
Authentication handlers, message API, WebSocket, attachment upload/download, Rust/Tauri commands, WebRTC, call state, PostgreSQL and VPS deployment.

## Install
Extract the archive over the project root and allow the two files to be added/replaced. Then run:

```powershell
npm run build
npx tsc --noEmit
npm run tauri dev
```

This package is a first structural styling pass, not a claim that every one of the 13 screens is already implemented. Incoming-call variants, audio/video device settings, and the remaining detailed states are still separate implementation work after the main shell is visually verified.
