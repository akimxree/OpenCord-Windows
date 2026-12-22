# OpenCord Package 14.1 — Window & confirmation fixes

Based on the uploaded Package 14 project.

## Included
- Native Tauri window default size and minimum size set to 1284 × 755 logical pixels.
- Compact frameless title bar: only minimize and close controls remain.
- The empty title-bar area is a Tauri drag region.
- Message deletion uses an in-app confirmation dialog instead of `window.confirm()`.
- The dialog supports cancel, backdrop dismissal, and explicit confirmation.

## Camera and microphone permissions
This package does **not** silently grant camera or microphone access. WebView2 media permission is a separate native permission flow and Windows privacy controls may still require user approval. Automatically suppressing that prompt without a real, scoped permission handler would either fail unpredictably or weaken user consent. The current package leaves the existing `getUserMedia` behavior intact; this item remains to be implemented with a tested WebView2 permission-request handler.

## Validation
The archive was structurally checked after editing. Run these checks locally:
```powershell
npm run build
cd src-tauri
cargo check --locked
cd ..
npm run tauri dev
```
