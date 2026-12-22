# Attachments Frontend Stage 2

## Scope
- Inline image previews with click-to-open lightbox.
- Inline HTML5 video playback for supported media formats.
- Upload progress percentage surfaced from the Rust/Tauri upload stream.
- Existing attachment cards and native save dialog remain available.
- Media previews are limited to 20 MiB; larger media remains downloadable as a regular card.
- Upload limit remains 100 MiB.

## Implementation notes
- `attachments_preview` performs an authenticated request in Rust and returns a data URL to the React UI. The 20 MiB limit bounds IPC and WebView memory use.
- Upload request bodies are streamed in 64 KiB chunks. Tauri emits `attachment-upload-progress` events as chunks are handed to the HTTP client.
- Video playback depends on the codecs supported by the Windows WebView2 runtime.
- The backend API and database schema are unchanged.

## Validation
This archive was prepared from the user-provided working Stage 1 project. Run the frontend and Rust checks on the target Windows machine before use:
- `npm run build`
- `cargo check --manifest-path src-tauri/Cargo.toml`
