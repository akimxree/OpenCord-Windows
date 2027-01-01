use axum::{
    body::{Body, Bytes},
    extract::{Path, Query, State},
    http::{
        header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_TYPE},
        HeaderMap, HeaderValue, StatusCode,
    },
    response::Response,
};
use chrono::{DateTime, Utc};
use futures_util::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use tokio::{
    fs::{self, File},
    io::{AsyncReadExt, AsyncWriteExt},
};
use uuid::Uuid;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

use crate::{
    error::AppError,
    routes::messages::{authenticated_user,authenticated_session,lock_live_session, MessageDto},
    state::AppState,
};

const MAX_FILE_SIZE: u64 = 100 * 1024 * 1024;
const MAX_FILENAME_CHARS: usize = 255;
const UPLOAD_IDLE:std::time::Duration=std::time::Duration::from_secs(30);
const UPLOAD_TOTAL:std::time::Duration=std::time::Duration::from_secs(600);
// Only paths created by this request are tracked. Preserve the final file at
// the SQL commit boundary: an ambiguous commit error must not delete bytes
// that PostgreSQL may have successfully referenced.
#[derive(Default)]
struct UploadFiles{temp:Option<std::path::PathBuf>,final_path:Option<std::path::PathBuf>}
impl Drop for UploadFiles{fn drop(&mut self){for path in [&self.temp,&self.final_path].into_iter().flatten(){let _=std::fs::remove_file(path);}}}
async fn next_upload_chunk<S>(stream:&mut S,overall:tokio::time::Instant,idle:std::time::Duration)->Result<Option<Bytes>,AppError> where S:futures_util::Stream<Item=Result<Bytes,axum::Error>>+Unpin{
    let deadline=overall.min(tokio::time::Instant::now()+idle);
    match tokio::time::timeout_at(deadline,stream.next()).await{
        Ok(Some(Ok(chunk)))=>Ok(Some(chunk)),Ok(None)=>Ok(None),
        Ok(Some(Err(_)))=>Err(AppError::BadRequest),Err(_)=>Err(AppError::RequestTimeout),
    }
}

#[derive(Deserialize)]
pub struct UploadQuery {
    pub conversation_id: Uuid,
    pub filename: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub id: Uuid,
    pub message_id: Uuid,
    pub original_filename: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadResponse {
    pub message: MessageDto,
    pub attachment: AttachmentDto,
}

fn sanitize_filename(input: &str) -> Result<String, AppError> {
    let normalized = input.replace('\\', "/");
    let base = normalized.rsplit('/').next().unwrap_or("").trim();
    let cleaned: String = base
        .chars()
        .filter(|ch| !ch.is_control())
        .take(MAX_FILENAME_CHARS)
        .collect();
    let cleaned = cleaned.trim().trim_matches('.');
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return Err(AppError::BadRequest);
    }
    Ok(cleaned.to_string())
}

fn encoded_filename(filename: &str) -> String {
    let mut encoded = String::new();
    for byte in filename.as_bytes() {
        if byte.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(byte) {
            encoded.push(*byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// Detects common image formats by their real signature (magic bytes).
fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        None
    }
}

fn looks_like_svg(bytes: &[u8]) -> bool {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim_start_matches('\u{feff}').trim_start().to_ascii_lowercase();
    text.starts_with("<svg")
        || (text.starts_with("<?xml") && text.contains("<svg"))
}

/// A client-declared image MIME type must agree with the file signature.
/// Other application/file types keep the existing behavior; they are always
/// served with `Content-Disposition: attachment` and `nosniff`.
fn declared_mime_matches_content(mime_type: &str, head: &[u8]) -> bool {
    let base = mime_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    match base.as_str() {
        "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/bmp" => {
            sniff_image_mime(head) == Some(base.as_str())
        }
        "image/svg+xml" => looks_like_svg(head),
        _ => true,
    }
}

pub async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<UploadQuery>,
    body: Body,
) -> Result<(StatusCode, axum::Json<UploadResponse>), AppError> {
    let (user_id,session_id) = authenticated_session(&state, &headers).await?;
    if !state.upload_limiter.try_acquire(&user_id.to_string()) {
        return Err(AppError::TooManyRequests);
    }
    let _permit=state.ordinary_upload_io.clone().try_acquire_owned().map_err(|_|AppError::RateLimited(5))?;
    let filename = sanitize_filename(&query.filename)?;

    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2)"
    )
    .bind(query.conversation_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(error = %error, "attachment membership check failed");
        AppError::Internal
    })?;
    if !is_member {
        return Err(AppError::NotFound);
    }
    let is_direct: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE id=$1 AND type='direct')"
    ).bind(query.conversation_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if is_direct {
        let accepted: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM conversation_members other JOIN friendships f \
             ON f.user_low=CASE WHEN $1 < other.user_id THEN $1 ELSE other.user_id END \
             AND f.user_high=CASE WHEN $1 < other.user_id THEN other.user_id ELSE $1 END \
             WHERE other.conversation_id=$2 AND other.user_id<>$1 AND f.status='accepted')"
        ).bind(user_id).bind(query.conversation_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !accepted { return Err(AppError::Forbidden); }
    }

    if let Some(length) = headers.get(CONTENT_LENGTH) {
        let length = length.to_str().ok().and_then(|value| value.parse::<u64>().ok());
        if length.is_some_and(|value| value > MAX_FILE_SIZE) {
            return Err(AppError::PayloadTooLarge);
        }
    }

    let mime_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<mime::Mime>().ok())
        .map(|value| value.to_string())
        .unwrap_or_else(|| "application/octet-stream".to_string());

    fs::create_dir_all(&state.storage_dir).await.map_err(|error| {
        tracing::error!(error = %error, "attachment storage directory creation failed");
        AppError::Internal
    })?;

    #[cfg(unix)]
    fs::set_permissions(
        &state.storage_dir,
        std::fs::Permissions::from_mode(0o700),
    ).await.map_err(|error| {
        tracing::error!(error = %error, "attachment storage permissions update failed");
        AppError::Internal
    })?;

    let attachment_id = Uuid::new_v4();
    let storage_key = attachment_id.to_string();
    let temp_path = state.storage_dir.join(format!(".{storage_key}.part"));
    let final_path = state.storage_dir.join(&storage_key);

    let mut cleanup=UploadFiles::default();
    let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&temp_path).await.map_err(|error| {
        tracing::error!(error = %error, "attachment temp file creation failed");
        AppError::Internal
    })?;
    cleanup.temp=Some(temp_path.clone());

    let mut stream = body.into_data_stream();
    let mut total_size = 0_u64;
    // Keep the first bytes for signature validation after the body is stored.
    let mut head: Vec<u8> = Vec::with_capacity(64);
    let overall=tokio::time::Instant::now()+UPLOAD_TOTAL;
    while let Some(chunk) = next_upload_chunk(&mut stream,overall,UPLOAD_IDLE).await? {
        total_size = total_size.saturating_add(chunk.len() as u64);
        if total_size > MAX_FILE_SIZE {
            drop(file);
            return Err(AppError::PayloadTooLarge);
        }
        if head.len() < 64 {
            let take = (64 - head.len()).min(chunk.len());
            head.extend_from_slice(&chunk[..take]);
        }
        if let Err(error) = file.write_all(&chunk).await {
            drop(file);
            tracing::error!(error = %error, "attachment file write failed");
            return Err(AppError::Internal);
        }
    }

    if total_size == 0 {
        drop(file);
        return Err(AppError::BadRequest);
    }

    let is_e2ee = headers.get("x-opencord-encrypted").and_then(|value| value.to_str().ok()) == Some("1");
    if !is_e2ee && !declared_mime_matches_content(&mime_type, &head) {
        drop(file);
        return Err(AppError::BadRequest);
    }

    if let Err(error) = file.sync_all().await {
        drop(file);
        tracing::error!(error = %error, "attachment file flush failed");
        return Err(AppError::Internal);
    }
    drop(file);

    if final_path.try_exists().map_err(|_|AppError::Internal)?{return Err(AppError::Conflict);}
    if let Err(error) = fs::rename(&temp_path, &final_path).await {
        tracing::error!(error = %error, "attachment finalization failed");
        return Err(AppError::Internal);
    }

    cleanup.temp=None;cleanup.final_path=Some(final_path.clone());
    let message_id = Uuid::new_v4();
    let message_content = format!("📎 {filename}");
    let mut tx = match state.db.begin().await {
        Ok(tx) => tx,
        Err(error) => {
            tracing::error!(error = %error, "attachment database transaction failed");
            return Err(AppError::Internal);
        }
    };

    if let Err(error)=sqlx::query("SELECT id FROM conversations WHERE id=$1 FOR UPDATE")
        .bind(query.conversation_id).execute(&mut *tx).await {
        tracing::error!(%error, "attachment conversation lock failed");
        return Err(AppError::Internal);
    }
    lock_live_session(&mut tx,user_id,session_id).await?;
    // Membership/friendship may also change while a large body streams.
    let member:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2)").bind(query.conversation_id).bind(user_id).fetch_one(&mut *tx).await.map_err(|_|AppError::Internal)?;
    if !member{return Err(AppError::NotFound);}
    if is_direct{let relationship:Option<String>=sqlx::query_scalar("SELECT f.status FROM conversation_members other JOIN friendships f ON f.user_low=LEAST($1,other.user_id) AND f.user_high=GREATEST($1,other.user_id) WHERE other.conversation_id=$2 AND other.user_id<>$1 FOR SHARE OF f").bind(user_id).bind(query.conversation_id).fetch_optional(&mut *tx).await.map_err(|_|AppError::Internal)?;if relationship.as_deref()!=Some("accepted"){return Err(AppError::Forbidden);}}
    let message_row = match sqlx::query(
        "INSERT INTO messages (id, conversation_id, sender_id, content, created_at) \
         VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING id, sender_id, content, created_at"
    )
    .bind(message_id)
    .bind(query.conversation_id)
    .bind(user_id)
    .bind(&message_content)
    .fetch_one(&mut *tx)
    .await {
        Ok(row) => row,
        Err(error) => {
            tracing::error!(error = %error, "attachment message insert failed");
            return Err(AppError::Internal);
        }
    };

    let attachment_row = match sqlx::query(
        "INSERT INTO attachments (id, message_id, original_filename, storage_key, mime_type, size_bytes) \
         VALUES ($1, $2, $3, $4, $5, $6) \
         RETURNING id, message_id, original_filename, mime_type, size_bytes, created_at"
    )
    .bind(attachment_id)
    .bind(message_id)
    .bind(&filename)
    .bind(&storage_key)
    .bind(&mime_type)
    .bind(total_size as i64)
    .fetch_one(&mut *tx)
    .await {
        Ok(row) => row,
        Err(error) => {
            tracing::error!(error = %error, "attachment metadata insert failed");
            return Err(AppError::Internal);
        }
    };

    // A new attachment is also new chat activity, in the same transaction.
    if let Err(error) = sqlx::query("UPDATE conversation_members SET hidden_at=NULL WHERE conversation_id=$1 AND hidden_at IS NOT NULL")
        .bind(query.conversation_id).execute(&mut *tx).await {
        tracing::error!(%error, "attachment conversation restore failed");
        return Err(AppError::Internal);
    }
    if let Err(error) = sqlx::query("UPDATE conversations SET updated_at = now() WHERE id = $1")
        .bind(query.conversation_id)
        .execute(&mut *tx)
        .await
    {
        tracing::error!(error = %error, "attachment conversation update failed");
        return Err(AppError::Internal);
    }

    cleanup.final_path=None;
    if let Err(error) = tx.commit().await {
        tracing::error!(error = %error, "attachment transaction commit failed");
        return Err(AppError::Internal);
    }

    let message = MessageDto {
        id: message_row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: message_row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: message_row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: message_row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: None,
        deleted_at: None,
        reply_to_message_id: None,
        reply_to_author: None,
        reply_to_content: None,
        reactions: Vec::new(),
        receipts: Vec::new(),
        message_lifecycle: None,
        client_id: None,
    };

    let attachment = AttachmentDto {
        id: attachment_row.try_get("id").map_err(|_| AppError::Internal)?,
        message_id: attachment_row.try_get("message_id").map_err(|_| AppError::Internal)?,
        original_filename: attachment_row.try_get("original_filename").map_err(|_| AppError::Internal)?,
        mime_type: attachment_row.try_get("mime_type").map_err(|_| AppError::Internal)?,
        size_bytes: attachment_row.try_get("size_bytes").map_err(|_| AppError::Internal)?,
        created_at: attachment_row.try_get("created_at").map_err(|_| AppError::Internal)?,
    };

    // Every member, including the sender's own other devices: those devices
    // legitimately receive message.created/updated for attachments (the
    // sender's push notification is still suppressed by `notify`). Without
    // the own-device event a sibling device missed the attachment message
    // and the E2EE metadata edit that carries the file key, so the file
    // could not be decrypted there.
    let recipients = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM conversation_members WHERE conversation_id = $1"
    )
    .bind(query.conversation_id)
    .fetch_all(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(error = %error, "attachment event recipient lookup failed");
        AppError::Internal
    })?;

    for recipient_id in recipients {
        let active = state.has_active_dialog(recipient_id, query.conversation_id).await;
        let _ = state.message_events.send(crate::state::MessageEvent {
            recipient_id,
            conversation_id: query.conversation_id,
            message: message.clone(),
            event: "message.created",
            // Never notify the sender about its own upload; sibling devices
            // get the event silently and refresh their history.
            notify: !active && message.sender_id != recipient_id,
        });
    }

    Ok((StatusCode::CREATED, axum::Json(UploadResponse { message, attachment })))
}


#[derive(Deserialize)]
pub struct ListQuery {
    pub message_id: Uuid,
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListQuery>,
) -> Result<axum::Json<Vec<AttachmentDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT a.id, a.message_id, a.original_filename, a.mime_type, a.size_bytes, a.created_at \
         FROM attachments a \
         JOIN messages m ON m.id = a.message_id \
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id \
         WHERE a.message_id = $1 AND cm.user_id = $2 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) \
         ORDER BY a.created_at ASC"
    )
    .bind(query.message_id)
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(error = %error, "attachment list query failed");
        AppError::Internal
    })?;

    let attachments = rows.into_iter().map(|row| {
        Ok(AttachmentDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            message_id: row.try_get("message_id").map_err(|_| AppError::Internal)?,
            original_filename: row.try_get("original_filename").map_err(|_| AppError::Internal)?,
            mime_type: row.try_get("mime_type").map_err(|_| AppError::Internal)?,
            size_bytes: row.try_get("size_bytes").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        })
    }).collect::<Result<Vec<_>, AppError>>()?;

    Ok(axum::Json(attachments))
}

/// Page through the attachments of one authorized direct conversation. The
/// message projection carries the already-authorized E2EE envelope so the
/// native client can recover attachment metadata using its existing keys.
/// Never return storage keys or read file contents in a gallery request.
#[derive(Deserialize)]
pub struct GalleryQuery {
    #[serde(default)]
    limit: Option<u32>,
    cursor: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct GalleryCursor {
    conversation_id: Uuid,
    created_at: DateTime<Utc>,
    attachment_id: Uuid,
}

fn encode_gallery_cursor(cursor: &GalleryCursor) -> Result<String, AppError> {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    let json = serde_json::to_vec(cursor).map_err(|_| AppError::Internal)?;
    Ok(URL_SAFE_NO_PAD.encode(json))
}

fn decode_gallery_cursor(raw: &str, conversation_id: Uuid) -> Result<GalleryCursor, AppError> {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    if raw.is_empty() || raw.len() > 512 {
        return Err(AppError::BadRequest);
    }
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| AppError::BadRequest)?;
    let value: GalleryCursor = serde_json::from_slice(&bytes).map_err(|_| AppError::BadRequest)?;
    if value.conversation_id != conversation_id {
        return Err(AppError::BadRequest);
    }
    Ok(value)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryItem {
    attachment: AttachmentDto,
    message: MessageDto,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryPage {
    items: Vec<GalleryItem>,
    next_cursor: Option<String>,
}

pub async fn conversation_gallery(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(conversation_id): Path<Uuid>,
    Query(query): Query<GalleryQuery>,
) -> Result<Response, AppError> {
    use axum::response::IntoResponse;
    let user_id = authenticated_user(&state, &headers).await?;
    let limit = query.limit.unwrap_or(30);
    if !(1..=50).contains(&limit) { return Err(AppError::BadRequest); }
    let member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$2 WHERE c.id=$1 AND c.type='direct')"
    ).bind(conversation_id).bind(user_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if !member { return Err(AppError::NotFound); }
    let cursor = query.cursor.as_deref().map(|value| decode_gallery_cursor(value, conversation_id)).transpose()?;
    let before_time = cursor.as_ref().map(|v| v.created_at);
    let before_id = cursor.as_ref().map(|v| v.attachment_id);
    // Membership and the personal clear boundary are checked in the same query
    // as all results. The cursor is just a reference point, never authorization.
    let rows = sqlx::query(
        "SELECT a.id AS attachment_id, a.message_id, a.original_filename, a.mime_type, a.size_bytes, a.created_at AS attachment_created_at, \
                m.sender_id, m.content, m.created_at AS message_created_at, m.edited_at, m.deleted_at, m.reply_to_message_id \
         FROM attachments a JOIN messages m ON m.id=a.message_id \
         JOIN conversations c ON c.id=m.conversation_id AND c.type='direct' \
         JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$2 \
         WHERE c.id=$1 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) \
           AND ($3::timestamptz IS NULL OR (a.created_at,a.id)<($3,$4::uuid)) \
         ORDER BY a.created_at DESC,a.id DESC LIMIT $5"
    ).bind(conversation_id).bind(user_id).bind(before_time).bind(before_id).bind(i64::from(limit)+1)
      .fetch_all(&state.db).await.map_err(|e| { tracing::error!(%e, "conversation gallery query failed"); AppError::Internal })?;
    let has_more = rows.len() > limit as usize;
    let mut items = Vec::with_capacity(rows.len().min(limit as usize));
    for row in rows.into_iter().take(limit as usize) {
        let message_id: Uuid = row.try_get("message_id").map_err(|_| AppError::Internal)?;
        items.push(GalleryItem {
            attachment: AttachmentDto {
                id: row.try_get("attachment_id").map_err(|_| AppError::Internal)?,
                message_id,
                original_filename: row.try_get("original_filename").map_err(|_| AppError::Internal)?,
                mime_type: row.try_get("mime_type").map_err(|_| AppError::Internal)?,
                size_bytes: row.try_get("size_bytes").map_err(|_| AppError::Internal)?,
                created_at: row.try_get("attachment_created_at").map_err(|_| AppError::Internal)?,
            },
            message: MessageDto {
                id: message_id,
                sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
                content: row.try_get("content").map_err(|_| AppError::Internal)?,
                created_at: row.try_get("message_created_at").map_err(|_| AppError::Internal)?,
                edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
                deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
                reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
                reply_to_author: None,
                reply_to_content: None,
                reactions: Vec::new(),
                receipts: Vec::new(),
                message_lifecycle: None,
                client_id: None,
            },
        });
    }
    let next_cursor = if has_more {
        let last = &items.last().ok_or(AppError::Internal)?.attachment;
        Some(encode_gallery_cursor(&GalleryCursor { conversation_id, created_at: last.created_at, attachment_id: last.id })?)
    } else { None };
    Ok(([(CACHE_CONTROL, "private, no-store")], axum::Json(GalleryPage { items, next_cursor })).into_response())
}

#[cfg(test)]
mod gallery_cursor_tests {
    use super::*;
    #[test]
    fn cursor_round_trip_is_exact_and_conversation_scoped() {
        let cursor = GalleryCursor { conversation_id: Uuid::new_v4(), created_at: Utc::now(), attachment_id: Uuid::new_v4() };
        let encoded = encode_gallery_cursor(&cursor).unwrap();
        let decoded = decode_gallery_cursor(&encoded, cursor.conversation_id).unwrap();
        assert_eq!(decoded.created_at,cursor.created_at);
        assert_eq!(decoded.attachment_id,cursor.attachment_id);
        assert!(decode_gallery_cursor(&encoded, Uuid::new_v4()).is_err());
    }
    #[test]
    fn invalid_or_oversized_cursors_rejected() {
        let id = Uuid::new_v4();
        for bad in ["", "%%%!", "e30"] { assert!(decode_gallery_cursor(bad,id).is_err()); }
        assert!(decode_gallery_cursor(&"a".repeat(513),id).is_err());
    }
}

pub async fn download(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(attachment_id): Path<Uuid>,
) -> Result<Response, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;

    let row = sqlx::query(
        "SELECT a.storage_key, a.original_filename, a.mime_type, a.size_bytes \
         FROM attachments a \
         JOIN messages m ON m.id = a.message_id \
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id \
         WHERE a.id = $1 AND cm.user_id = $2 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)"
    )
    .bind(attachment_id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| {
        tracing::error!(error = %error, "attachment lookup failed");
        AppError::Internal
    })?
    .ok_or(AppError::NotFound)?;

    let storage_key: String = row.try_get("storage_key").map_err(|_| AppError::Internal)?;
    let filename: String = row.try_get("original_filename").map_err(|_| AppError::Internal)?;
    let mime_type: String = row.try_get("mime_type").map_err(|_| AppError::Internal)?;
    let size_bytes: i64 = row.try_get("size_bytes").map_err(|_| AppError::Internal)?;

    // storage_key is generated by the server as a UUID; never use a client-supplied path.
    let path=super::messages::attachment_storage_path(&state.storage_dir,&storage_key).ok_or(AppError::NotFound)?;
    let file = File::open(&path).await.map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            tracing::warn!(attachment_id = %attachment_id, "attachment file missing from storage");
        } else {
            tracing::error!(error = %error, "attachment file open failed");
        }
        AppError::NotFound
    })?;

    let safe_mime = mime_type.parse::<mime::Mime>()
        .map(|value| value.to_string())
        .unwrap_or_else(|_| "application/octet-stream".to_string());
    let content_type = HeaderValue::from_str(&safe_mime)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let disposition = format!("attachment; filename*=UTF-8''{}", encoded_filename(&filename));
    let disposition = HeaderValue::from_str(&disposition).map_err(|_| AppError::Internal)?;

    let body_stream = stream::try_unfold(file, |mut file| async move {
        let mut buffer = vec![0_u8; 64 * 1024];
        match file.read(&mut buffer).await {
            Ok(0) => Ok(None),
            Ok(read) => {
                buffer.truncate(read);
                Ok(Some((Bytes::from(buffer), file)))
            }
            Err(error) => Err(error),
        }
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(CONTENT_DISPOSITION, disposition)
        .header(CONTENT_LENGTH, size_bytes.to_string())
        .header("x-content-type-options", "nosniff")
        .header(CACHE_CONTROL, "private, no-store")
        .body(Body::from_stream(body_stream))
        .map_err(|error| {
            tracing::error!(error = %error, "attachment response build failed");
            AppError::Internal
        })
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filename_is_reduced_to_a_safe_basename() {
        assert_eq!(sanitize_filename(r"..\..\report.pdf").unwrap(), "report.pdf");
        assert_eq!(sanitize_filename("folder/photo.png").unwrap(), "photo.png");
        assert!(sanitize_filename("../../").is_err());
        assert!(sanitize_filename("   ").is_err());
    }

    #[test]
    fn download_filename_is_utf8_percent_encoded() {
        assert_eq!(encoded_filename("hello world.txt"), "hello%20world.txt");
        assert_eq!(encoded_filename("файл.txt"), "%D1%84%D0%B0%D0%B9%D0%BB.txt");
    }

    #[test]
    fn image_upload_mime_must_match_magic_bytes() {
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 0];
        assert!(declared_mime_matches_content("image/png", &png));
        assert!(declared_mime_matches_content("image/jpeg; charset=binary", &jpeg));
        assert!(!declared_mime_matches_content("image/png", &jpeg));
        assert!(!declared_mime_matches_content("image/jpeg", b"<html><script>alert(1)</script>"));
        assert!(!declared_mime_matches_content("image/svg+xml", b"<html><script>alert(1)</script>"));
        assert!(declared_mime_matches_content("image/svg+xml", b"<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"));
        // Non-image files keep the existing generic-upload behavior.
        assert!(declared_mime_matches_content("application/pdf", b"%PDF-1.7"));
        assert!(declared_mime_matches_content("application/octet-stream", b"anything"));
    }
}

#[cfg(test)]
mod upload_resource_tests{use super::*;#[tokio::test]async fn idle_and_overall_deadlines_bound_a_stalled_body(){let mut silent=futures_util::stream::pending::<Result<Bytes,axum::Error>>();let now=tokio::time::Instant::now();assert!(matches!(next_upload_chunk(&mut silent,now+std::time::Duration::from_secs(1),std::time::Duration::from_millis(5)).await,Err(AppError::RequestTimeout)));let mut silent=futures_util::stream::pending::<Result<Bytes,axum::Error>>();assert!(matches!(next_upload_chunk(&mut silent,tokio::time::Instant::now()+std::time::Duration::from_millis(5),std::time::Duration::from_secs(1)).await,Err(AppError::RequestTimeout)));let mut normal=futures_util::stream::iter([Ok::<_,axum::Error>(Bytes::from_static(b"fixture"))]);assert_eq!(next_upload_chunk(&mut normal,tokio::time::Instant::now()+std::time::Duration::from_secs(1),std::time::Duration::from_secs(1)).await.unwrap().unwrap(),Bytes::from_static(b"fixture"));}#[test]fn upload_cleanup_only_unlinks_owned_precommit_paths(){let dir=std::env::temp_dir().join(format!("oc-upload-resource-test-{}",Uuid::new_v4()));std::fs::create_dir(&dir).unwrap();let temp=dir.join("temporary");let final_path=dir.join("final");std::fs::write(&temp,b"ciphertext").unwrap();std::fs::write(&final_path,b"ciphertext").unwrap();drop(UploadFiles{temp:Some(temp.clone()),final_path:None});assert!(!temp.exists());assert!(final_path.exists());drop(UploadFiles{temp:None,final_path:Some(final_path.clone())});assert!(!final_path.exists());std::fs::remove_dir(dir).unwrap();}}
