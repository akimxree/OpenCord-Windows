
use axum::{
    extract::{Path, Query, State},
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::{auth::hash_session_token, error::AppError, state::AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerDto {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub status: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageDto {
    pub id: Uuid,
    pub sender_id: Uuid,
    pub content: String,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub reply_to_message_id: Option<Uuid>,
    pub reply_to_author: Option<String>,
    pub reply_to_content: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDto {
    pub conversation_id: Uuid,
    pub peer: PeerDto,
    pub messages: Vec<MessageDto>,
}

#[derive(Deserialize)]
pub struct SendMessageRequest {
    pub conversation_id: Uuid,
    pub content: String,
    pub reply_to_message_id: Option<Uuid>,
    pub client_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    pub before: Option<DateTime<Utc>>,
    pub limit: Option<i64>,
    pub conversation_id: Option<Uuid>,
}

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    let value = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()).ok_or(AppError::Unauthorized)?;
    value.strip_prefix("Bearer ").filter(|v| !v.is_empty()).ok_or(AppError::Unauthorized)
}

/// New clients opt in to receiving their own message events on other devices
/// via a request header. Older clients keep the previous recipient behavior
/// and therefore cannot double-insert their own messages.
fn fanout_to_self(headers: &HeaderMap) -> bool {
    headers.get("x-opencord-fanout")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.eq_ignore_ascii_case("self"))
}

pub(crate) async fn authenticated_user(state: &AppState, headers: &HeaderMap) -> Result<Uuid, AppError> {
    let token_hash = hash_session_token(bearer(headers)?);
    sqlx::query_scalar(
        "SELECT user_id FROM sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()"
    )
    .bind(token_hash)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| { tracing::error!(error = %e, "message auth lookup failed"); AppError::Internal })?
    .ok_or(AppError::Unauthorized)
}

/// Complete message projection including resolved reply preview. Every message
/// returned to a client (history, send, edit, delete, live events) must use
/// this projection so reply fields never disappear between code paths.
const MESSAGE_SELECT: &str = "SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, \
    (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, \
    (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content \
    FROM messages m WHERE m.id = $1";

fn message_from_row(row: &sqlx::postgres::PgRow) -> Result<MessageDto, AppError> {
    Ok(MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: row.try_get("reply_to_author").map_err(|_| AppError::Internal)?,
        reply_to_content: row.try_get("reply_to_content").map_err(|_| AppError::Internal)?,
    })
}

async fn fetch_message(db: &sqlx::PgPool, id: Uuid) -> Result<MessageDto, AppError> {
    let row = sqlx::query(MESSAGE_SELECT)
        .bind(id)
        .fetch_one(db)
        .await
        .map_err(|e| { tracing::error!(error = %e, "message projection query failed"); AppError::Internal })?;
    message_from_row(&row)
}

// There are exactly two provisioned accounts. This endpoint creates their one
// direct conversation on first use and otherwise returns the existing one.
pub async fn direct_conversation(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ConversationDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let peer_row = sqlx::query(
        "SELECT id, username, display_name, status FROM users WHERE id <> $1 ORDER BY created_at LIMIT 1"
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|e| { tracing::error!(error = %e, "peer lookup failed"); AppError::Internal })?
    .ok_or(AppError::BadRequest)?;

    let peer = PeerDto {
        id: peer_row.try_get("id").map_err(|_| AppError::Internal)?,
        username: peer_row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: peer_row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: peer_row.try_get("status").map_err(|_| AppError::Internal)?,
    };

    let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error = %e, "conversation transaction failed"); AppError::Internal })?;
    sqlx::query("SELECT pg_advisory_xact_lock(710202612)")
        .execute(&mut *tx).await.map_err(|_| AppError::Internal)?;

    let existing: Option<Uuid> = sqlx::query_scalar(
        "SELECT c.id FROM conversations c \
         JOIN conversation_members cm ON cm.conversation_id = c.id \
         WHERE c.type = 'direct' \
         GROUP BY c.id \
         HAVING COUNT(*) = 2 AND COUNT(*) FILTER (WHERE cm.user_id IN ($1, $2)) = 2 \
         LIMIT 1"
    )
    .bind(user_id).bind(peer.id)
    .fetch_optional(&mut *tx).await.map_err(|e| { tracing::error!(error = %e, "conversation lookup failed"); AppError::Internal })?;

    let conversation_id = if let Some(id) = existing {
        id
    } else {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO conversations (id, type) VALUES ($1, 'direct')")
            .bind(id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
        sqlx::query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)")
            .bind(id).bind(user_id).bind(peer.id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
        id
    };
    tx.commit().await.map_err(|_| AppError::Internal)?;

    let rows = sqlx::query(
        "SELECT id, sender_id, content, created_at, edited_at, deleted_at, reply_to_message_id, reply_to_author, reply_to_content FROM ( \
            SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, \
                   (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, \
                   (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content \
            FROM messages m WHERE m.conversation_id = $1 \
            ORDER BY m.created_at DESC, m.id DESC LIMIT 50 \
         ) recent ORDER BY created_at ASC, id ASC"
    )
    .bind(conversation_id)
    .fetch_all(&state.db).await.map_err(|e| { tracing::error!(error = %e, "message history query failed"); AppError::Internal })?;

    let messages = rows.into_iter().map(|row| Ok(MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: row.try_get("reply_to_author").unwrap_or(None),
        reply_to_content: row.try_get("reply_to_content").unwrap_or(None),
    })).collect::<Result<Vec<_>, AppError>>()?;

    Ok(Json(ConversationDto { conversation_id, peer, messages }))
}

/// Load a specific direct conversation requested by a push notification.
/// Membership is checked before either peer metadata or message history is read.
pub async fn conversation_by_id(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(conversation_id): Path<Uuid>,
) -> Result<Json<ConversationDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let peer_row = sqlx::query(
        "SELECT u.id, u.username, u.display_name, u.status \
         FROM conversation_members mine \
         JOIN conversation_members theirs ON theirs.conversation_id = mine.conversation_id AND theirs.user_id <> mine.user_id \
         JOIN users u ON u.id = theirs.user_id \
         JOIN conversations c ON c.id = mine.conversation_id \
         WHERE mine.conversation_id = $1 AND mine.user_id = $2 AND c.type = 'direct' \
         LIMIT 1"
    )
    .bind(conversation_id).bind(user_id).fetch_optional(&state.db).await
    .map_err(|e| { tracing::error!(error = %e, "conversation peer lookup failed"); AppError::Internal })?
    .ok_or(AppError::Unauthorized)?;

    let peer = PeerDto {
        id: peer_row.try_get("id").map_err(|_| AppError::Internal)?,
        username: peer_row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: peer_row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: peer_row.try_get("status").map_err(|_| AppError::Internal)?,
    };
    let rows = sqlx::query(
        "SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, \
         (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, \
         (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content \
         FROM messages m WHERE m.conversation_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 50"
    ).bind(conversation_id).fetch_all(&state.db).await
    .map_err(|e| { tracing::error!(error = %e, "conversation history lookup failed"); AppError::Internal })?;
    let mut messages = rows.into_iter().map(|row| Ok(MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: row.try_get("reply_to_author").unwrap_or(None),
        reply_to_content: row.try_get("reply_to_content").unwrap_or(None),
    })).collect::<Result<Vec<_>, AppError>>()?;
    messages.reverse();
    Ok(Json(ConversationDto { conversation_id, peer, messages }))
}

pub async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<HistoryQuery>,
) -> Result<Json<Vec<MessageDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    // A caller may request history for a specific conversation (for example,
    // after opening a push notification). Never silently fall back to another
    // conversation: verify membership before querying any messages.
    let conversation_id = if let Some(requested_id) = query.conversation_id {
        let is_member: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2)"
        ).bind(requested_id).bind(user_id).fetch_one(&state.db).await
            .map_err(|e| { tracing::error!(error = %e, "conversation membership lookup failed"); AppError::Internal })?;
        if !is_member { return Err(AppError::Unauthorized); }
        requested_id
    } else {
        sqlx::query_scalar(
            "SELECT c.id FROM conversations c \
             JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1 \
             JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1 \
             WHERE c.type = 'direct' ORDER BY c.updated_at DESC LIMIT 1"
        ).bind(user_id).fetch_optional(&state.db).await
            .map_err(|e| { tracing::error!(error = %e, "default conversation lookup failed"); AppError::Internal })?
            .ok_or(AppError::BadRequest)?
    };

    let rows = if let Some(before) = query.before {
        sqlx::query("SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content FROM messages m WHERE m.conversation_id = $1 AND m.created_at < $2 ORDER BY m.created_at DESC, m.id DESC LIMIT $3")
            .bind(conversation_id).bind(before).bind(limit).fetch_all(&state.db).await
    } else {
        sqlx::query("SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content FROM messages m WHERE m.conversation_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT $2")
            .bind(conversation_id).bind(limit).fetch_all(&state.db).await
    }.map_err(|e| { tracing::error!(error = %e, "history query failed"); AppError::Internal })?;

    let mut messages = rows.into_iter().map(|row| Ok(MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: row.try_get("reply_to_author").unwrap_or(None),
        reply_to_content: row.try_get("reply_to_content").unwrap_or(None),
    })).collect::<Result<Vec<_>, AppError>>()?;
    messages.reverse();
    Ok(Json(messages))
}

pub async fn send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<SendMessageRequest>,
) -> Result<(StatusCode, Json<MessageDto>), AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let content = input.content.trim();
    if content.is_empty() || content.chars().count() > 10_000 {
        return Err(AppError::BadRequest);
    }

    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2)"
    )
    .bind(input.conversation_id).bind(user_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if !is_member { return Err(AppError::Unauthorized); }
    let blocked: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversation_members other JOIN friendships f \
         ON f.user_low = CASE WHEN $1 < other.user_id THEN $1 ELSE other.user_id END \
         AND f.user_high = CASE WHEN $1 < other.user_id THEN other.user_id ELSE $1 END \
         WHERE other.conversation_id=$2 AND other.user_id<>$1 AND f.status='blocked')"
    ).bind(user_id).bind(input.conversation_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if blocked { return Err(AppError::BadRequest); }

    // Idempotent retry: the same client-generated UUID must return the already
    // stored message instead of inserting a duplicate.
    if let Some(client_id) = input.client_id {
        if let Some(row) = sqlx::query("SELECT id, conversation_id FROM messages WHERE sender_id=$1 AND client_id=$2")
            .bind(user_id).bind(client_id).fetch_optional(&state.db).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency lookup failed"); AppError::Internal })?
        {
            let existing_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
            let existing_conversation: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
            if existing_conversation != input.conversation_id { return Err(AppError::BadRequest); }
            let message = fetch_message(&state.db, existing_id).await?;
            return Ok((StatusCode::OK, Json(message)));
        }
    }

    if let Some(reply_id) = input.reply_to_message_id {
        let reply_is_valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2 AND deleted_at IS NULL)"
        )
        .bind(reply_id).bind(input.conversation_id)
        .fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !reply_is_valid { return Err(AppError::BadRequest); }
    }

    let id = Uuid::new_v4();
    let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error = %e, "message transaction begin failed"); AppError::Internal })?;

    if let Some(client_id) = input.client_id {
        // Serialize concurrent retries of the same client id on a transaction
        // scoped advisory lock, then check again inside the transaction.
        let lock_key = format!("message-send:{user_id}:{client_id}");
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(&lock_key).execute(&mut *tx).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency lock failed"); AppError::Internal })?;
        if let Some(row) = sqlx::query("SELECT id, conversation_id FROM messages WHERE sender_id=$1 AND client_id=$2")
            .bind(user_id).bind(client_id).fetch_optional(&mut *tx).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency recheck failed"); AppError::Internal })?
        {
            let existing_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
            let existing_conversation: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
            if existing_conversation != input.conversation_id { return Err(AppError::BadRequest); }
            tx.rollback().await.ok();
            let message = fetch_message(&state.db, existing_id).await?;
            return Ok((StatusCode::OK, Json(message)));
        }
    }

    sqlx::query(
        "INSERT INTO messages (id, conversation_id, sender_id, content, reply_to_message_id, client_id) VALUES ($1, $2, $3, $4, $5, $6)"
    )
    .bind(id).bind(input.conversation_id).bind(user_id).bind(content).bind(input.reply_to_message_id).bind(input.client_id)
    .execute(&mut *tx).await.map_err(|e| { tracing::error!(error = %e, "message insert failed"); AppError::Internal })?;

    sqlx::query("UPDATE conversations SET updated_at = now() WHERE id = $1")
        .bind(input.conversation_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;

    let members = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM conversation_members WHERE conversation_id = $1"
    )
    .bind(input.conversation_id).fetch_all(&mut *tx).await
    .map_err(|e| { tracing::error!(error = %e, "message recipient lookup failed"); AppError::Internal })?;
    let recipients: Vec<Uuid> = members.iter().copied().filter(|id| *id != user_id).collect();

    // Create one durable receipt per recipient in the same transaction as the
    // message, so a crash can never leave a message without its receipts.
    for recipient_id in &recipients {
        sqlx::query("INSERT INTO message_receipts (message_id, recipient_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(id).bind(recipient_id).execute(&mut *tx).await
            .map_err(|e| { tracing::error!(error = %e, "message receipt initialization failed"); AppError::Internal })?;
    }

    tx.commit().await.map_err(|e| { tracing::error!(error = %e, "message transaction commit failed"); AppError::Internal })?;
    let message = fetch_message(&state.db, id).await?;
    let sender_name: String = sqlx::query_scalar("SELECT display_name FROM users WHERE id=$1")
        .bind(user_id).fetch_one(&state.db).await
        .map_err(|e| { tracing::error!(error = %e, "message sender lookup failed"); AppError::Internal })?;
    for recipient_id in &recipients {
        super::push::notify_new_message(&state, *recipient_id, input.conversation_id, &sender_name).await;
    }

    // New clients opt in to receiving their own events on other devices; old
    // clients keep the previous recipients-only behavior.
    let event_recipients: Vec<Uuid> = if fanout_to_self(&headers) { members } else { recipients };
    for recipient_id in event_recipients {
        let _ = state.message_events.send(crate::state::MessageEvent {
            recipient_id,
            conversation_id: input.conversation_id,
            message: message.clone(),
            event: "message.created",
        });
    }

    Ok((StatusCode::CREATED, Json(message)))
}


#[derive(Deserialize)]
pub struct EditMessageRequest { pub content: String }

pub async fn edit(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<EditMessageRequest>,
) -> Result<Json<MessageDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let content = input.content.trim();
    if content.is_empty() || content.chars().count() > 10_000 { return Err(AppError::BadRequest); }
    let row = sqlx::query(
        "UPDATE messages SET content=$1, edited_at=now() WHERE id=$2 AND sender_id=$3 AND deleted_at IS NULL \
         RETURNING conversation_id"
    ).bind(content).bind(message_id).bind(user_id).fetch_optional(&state.db).await
      .map_err(|e| { tracing::error!(error=%e, "message edit failed"); AppError::Internal })?
      .ok_or(AppError::BadRequest)?;
    let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
    let message = fetch_message(&state.db, message_id).await?;
    let members = sqlx::query_scalar::<_, Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1")
        .bind(conversation_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let recipients: Vec<Uuid> = if fanout_to_self(&headers) { members } else { members.into_iter().filter(|id| *id != user_id).collect() };
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.updated" }); }
    Ok(Json(message))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<MessageDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error=%e, "message delete transaction failed"); AppError::Internal })?;
    let row = sqlx::query(
        "UPDATE messages SET deleted_at=now(), content='Сообщение удалено' WHERE id=$1 AND sender_id=$2 AND deleted_at IS NULL \
         RETURNING conversation_id"
    ).bind(message_id).bind(user_id).fetch_optional(&mut *tx).await
      .map_err(|e| { tracing::error!(error=%e, "message delete failed"); AppError::Internal })?
      .ok_or(AppError::BadRequest)?;
    let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
    // Deleting a message also removes its attachment rows in the same
    // transaction; physical files are unlinked only after the commit succeeds.
    let storage_keys = sqlx::query_scalar::<_, String>("DELETE FROM attachments WHERE message_id=$1 RETURNING storage_key")
        .bind(message_id).fetch_all(&mut *tx).await
        .map_err(|e| { tracing::error!(error=%e, "message attachment cleanup failed"); AppError::Internal })?;
    tx.commit().await.map_err(|e| { tracing::error!(error=%e, "message delete commit failed"); AppError::Internal })?;
    for key in storage_keys {
        if let Some(path) = attachment_storage_path(&state.storage_dir, &key) {
            if let Err(error) = tokio::fs::remove_file(&path).await {
                if error.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!(error=%error, "attachment file cleanup failed");
                }
            }
        } else {
            tracing::warn!("attachment storage key is not a UUID; file was not removed");
        }
    }
    let message = fetch_message(&state.db, message_id).await?;
    let members = sqlx::query_scalar::<_, Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1")
        .bind(conversation_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let recipients: Vec<Uuid> = if fanout_to_self(&headers) { members } else { members.into_iter().filter(|id| *id != user_id).collect() };
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.deleted" }); }
    Ok(Json(message))
}

/// Only a server-generated UUID storage key maps to a file inside storage_dir;
/// anything else (path separators, relative segments) is rejected.
fn attachment_storage_path(storage_dir: &std::path::Path, storage_key: &str) -> Option<std::path::PathBuf> {
    let id = Uuid::parse_str(storage_key).ok()?;
    Some(storage_dir.join(id.to_string()))
}

#[cfg(test)]
mod tests {
    use super::{attachment_storage_path, fanout_to_self, SendMessageRequest};
    use axum::http::{HeaderMap, HeaderValue};
    use std::path::Path;
    use uuid::Uuid;

    #[test]
    fn self_fanout_is_opt_in_via_header() {
        let mut headers = HeaderMap::new();
        assert!(!fanout_to_self(&headers));
        headers.insert("x-opencord-fanout", HeaderValue::from_static("self"));
        assert!(fanout_to_self(&headers));
        headers.insert("x-opencord-fanout", HeaderValue::from_static("SELF"));
        assert!(fanout_to_self(&headers));
        headers.insert("x-opencord-fanout", HeaderValue::from_static("all"));
        assert!(!fanout_to_self(&headers));
    }

    #[test]
    fn send_request_accepts_optional_client_id() {
        let conversation_id = Uuid::new_v4();
        let legacy = serde_json::json!({ "conversation_id": conversation_id, "content": "hello" });
        let legacy: SendMessageRequest = serde_json::from_value(legacy).unwrap();
        assert!(legacy.client_id.is_none());

        let client_id = Uuid::new_v4();
        let current = serde_json::json!({
            "conversation_id": conversation_id,
            "content": "hello",
            "client_id": client_id,
        });
        let current: SendMessageRequest = serde_json::from_value(current).unwrap();
        assert_eq!(current.client_id, Some(client_id));
    }

    #[test]
    fn attachment_storage_path_only_accepts_uuid_keys() {
        let id = Uuid::new_v4();
        let path = attachment_storage_path(Path::new("storage"), &id.to_string()).unwrap();
        assert_eq!(path, Path::new("storage").join(id.to_string()));
        assert!(attachment_storage_path(Path::new("storage"), "../secret").is_none());
        assert!(attachment_storage_path(Path::new("storage"), "nested/file").is_none());
        assert!(attachment_storage_path(Path::new("storage"), "").is_none());
    }
}
