# OpenCord Package 1 — Design System Foundation

## Changed
- Replaced global design tokens with the designer UI Kit palette, spacing, radii, typography, and action gradient.
- Added the exact Golos Text font files embedded in the supplied UI Kit (Cyrillic and Latin subsets).
- Rebuilt global styles around opaque surfaces and the designer's dark ambient background.
- Removed `backdrop-filter` declarations from the main and call stylesheets.
- Kept the existing React component tree, event handlers, state, API, WebSocket, Rust backend, and WebRTC logic unchanged.
- Kept legacy glass variable/class aliases only for compatibility; they now resolve to solid surfaces and no blur.

## Not included yet
- Detailed visual restyling of every main-screen component.
- Responsive layout redesign from the UI Kit.
- New Contacts, Settings, Notifications, or Emoji functionality.

## Files
- `src/styles/tokens.css`
- `src/styles/globals.css`
- `src/components/ui/components.css`
- `src/App.css` (removed backdrop blur and normalized font-family declarations; layout rules retained)
- `src/components/call/VoiceCallPanel.css`
- `src/components/call/VideoCallPanel.css`
- `src/assets/fonts/GolosText-Cyrillic.woff2`
- `src/assets/fonts/GolosText-Latin.woff2`

No backend, Tauri configuration, database, API, WebSocket, call state, or WebRTC files were modified.
