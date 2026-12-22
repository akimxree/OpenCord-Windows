# Attachments Frontend Stage 1

## Scope

- Native Windows file picker for upload and save dialog for download.
- Files up to 100 MiB; empty files and oversized files are rejected before upload.
- Rust/Tauri owns authenticated HTTP requests. Session tokens remain in Windows Credential Manager.
- Attachment metadata is loaded for each message from `GET /attachments?message_id=...`.
- File cards display original filename, size, media/file classification, and a download action.
- Upload creates the message and attachment through the existing backend endpoint.
- Incoming WebSocket messages trigger attachment metadata lookup.
- The existing Editorial / Neutral Blue layout is retained.

## Notes

The current upload implementation reads a selected file into memory after checking its size.
This bounds the allocation to 100 MiB but does not yet expose byte-level upload progress.
Image and video files are identified and represented with media-specific cards; inline media
preview is deferred to a subsequent media-preview stage.
