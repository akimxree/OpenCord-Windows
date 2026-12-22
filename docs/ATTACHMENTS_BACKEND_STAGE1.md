# Attachments Backend Stage 1

## Scope

This stage adds authenticated file upload, metadata listing, and download endpoints.
Files are stored on the server filesystem; PostgreSQL stores metadata only. The existing
`attachments` table is reused, so this stage does not require a database migration.

## Storage

- `OPENCORD_STORAGE_DIR` optionally selects the storage directory.
- Default: `<project-root>/storage` (resolved relative to the server crate manifest).
- The storage directory is private and must not be exposed by a static web server.
- Stored filenames are server-generated UUIDs without user-controlled path components.
- Uploads are written to a temporary `.part` file and renamed after the stream completes.
- Do not place `.env`, database files, or backups inside the public web root.

## Limits and validation

- Maximum file size: 100 MiB (104,857,600 bytes).
- Both `Content-Length` (when supplied) and the actual streamed byte count are checked.
- Empty files are rejected.
- The original filename is reduced to a basename, control characters are removed, and the
  stored display name is limited to 255 characters.
- MIME type is parsed from `Content-Type`; invalid or missing values become
  `application/octet-stream`. It is metadata supplied by the client, not a malware scan.
- Access requires a valid Bearer session and membership in the message's conversation.
- Download responses use `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`,
  and `Cache-Control: private, no-store`.

## API

### Upload

`POST /attachments?conversation_id=<uuid>&filename=<url-encoded-name>`

Headers:
- `Authorization: Bearer <session-token>`
- `Content-Type: <mime-type>` (optional; defaults to `application/octet-stream`)
- `Content-Length` (optional)

Body: raw file bytes (not JSON and not multipart).

Success: `201 Created`

```json
{
  "message": {
    "id": "message-uuid",
    "senderId": "user-uuid",
    "content": "📎 report.pdf",
    "createdAt": "2026-12-21T12:00:00Z"
  },
  "attachment": {
    "id": "attachment-uuid",
    "messageId": "message-uuid",
    "originalFilename": "report.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 12345,
    "createdAt": "2026-12-21T12:00:00Z"
  }
}
```

The upload creates a normal message and its attachment metadata in one database transaction.
The file is committed to storage before the database transaction; on a database failure the
new file is removed. A hard process/host failure in that narrow interval can leave an orphan
file, so a future maintenance task should add an orphan-storage reconciliation job.

### List attachments for a message

`GET /attachments?message_id=<message-uuid>`

Headers: `Authorization: Bearer <session-token>`

Returns an array of attachment metadata. Only members of the conversation can list them.

### Download

`GET /attachments/<attachment-uuid>`

Headers: `Authorization: Bearer <session-token>`

Returns the file as a streamed response. Unknown attachments and attachments outside the
user's conversations return `404 Not Found`.

## Error responses

- `400 invalid_request`: empty upload, invalid filename, or malformed request body.
- `401 invalid_credentials_or_session`: missing/invalid session.
- `404 not_found`: attachment does not exist or user is not a conversation member.
- `413 file_too_large`: upload exceeds 100 MiB.
- `500 internal_server_error`: storage or database failure.

## Operational notes

- Back up both PostgreSQL and the storage directory. A database-only backup does not contain
  the uploaded file contents.
- Keep the storage directory on a filesystem with sufficient free space.
- No public registration, public file URLs, or anonymous downloads are introduced.
- Virus scanning, per-user quotas, storage usage alerts, and automatic orphan cleanup are
  intentionally not included in this backend stage.
