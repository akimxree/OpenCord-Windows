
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
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    pub before: Option<DateTime<Utc>>,
    pub limit: Option<i64>,
}

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    let value = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()).ok_or(AppError::Unauthorized)?;
    value.strip_prefix("Bearer ").filter(|v| !v.is_empty()).ok_or(AppError::Unauthorized)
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

pub async fn history(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<HistoryQuery>,
) -> Result<Json<Vec<MessageDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let conversation_id: Uuid = sqlx::query_scalar(
        "SELECT c.id FROM conversations c \
         JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1 \
         JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1 \
         WHERE c.type = 'direct' LIMIT 1"
    )
    .bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?.ok_or(AppError::BadRequest)?;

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

    if let Some(reply_id) = input.reply_to_message_id {
        let reply_is_valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2 AND deleted_at IS NULL)"
        )
        .bind(reply_id).bind(input.conversation_id)
        .fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !reply_is_valid { return Err(AppError::BadRequest); }
    }

    let id = Uuid::new_v4();
    let row = sqlx::query(
        "INSERT INTO messages (id, conversation_id, sender_id, content, reply_to_message_id) VALUES ($1, $2, $3, $4, $5) \
         RETURNING id, sender_id, content, created_at, edited_at, deleted_at, reply_to_message_id"
    )
    .bind(id).bind(input.conversation_id).bind(user_id).bind(content).bind(input.reply_to_message_id)
    .fetch_one(&state.db).await.map_err(|e| { tracing::error!(error = %e, "message insert failed"); AppError::Internal })?;

    sqlx::query("UPDATE conversations SET updated_at = now() WHERE id = $1")
        .bind(input.conversation_id).execute(&state.db).await.map_err(|_| AppError::Internal)?;

    let message = MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: row.try_get("reply_to_author").unwrap_or(None),
        reply_to_content: row.try_get("reply_to_content").unwrap_or(None),
    };

    let recipients = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2"
    )
    .bind(input.conversation_id).bind(user_id).fetch_all(&state.db).await
    .map_err(|e| { tracing::error!(error = %e, "message recipient lookup failed"); AppError::Internal })?;

    // Create one durable receipt per recipient before publishing the message.
    for recipient_id in &recipients {
        sqlx::query("INSERT INTO message_receipts (message_id, recipient_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(message.id).bind(recipient_id).execute(&state.db).await
            .map_err(|e| { tracing::error!(error = %e, "message receipt initialization failed"); AppError::Internal })?;
    }

    for recipient_id in recipients {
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
         RETURNING id, sender_id, content, created_at, edited_at, deleted_at, reply_to_message_id, conversation_id"
    ).bind(content).bind(message_id).bind(user_id).fetch_optional(&state.db).await
      .map_err(|e| { tracing::error!(error=%e, "message edit failed"); AppError::Internal })?
      .ok_or(AppError::BadRequest)?;
    let message = MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: None,
        reply_to_content: None,
    };
    let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
    let recipients = sqlx::query_scalar::<_, Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1 AND user_id<>$2")
        .bind(conversation_id).bind(user_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.updated" }); }
    Ok(Json(message))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<MessageDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let row = sqlx::query(
        "UPDATE messages SET deleted_at=now(), content='Сообщение удалено' WHERE id=$1 AND sender_id=$2 AND deleted_at IS NULL \
         RETURNING id, sender_id, content, created_at, edited_at, deleted_at, reply_to_message_id, conversation_id"
    ).bind(message_id).bind(user_id).fetch_optional(&state.db).await
      .map_err(|e| { tracing::error!(error=%e, "message delete failed"); AppError::Internal })?
      .ok_or(AppError::BadRequest)?;
    let message = MessageDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        sender_id: row.try_get("sender_id").map_err(|_| AppError::Internal)?,
        content: row.try_get("content").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        edited_at: row.try_get("edited_at").map_err(|_| AppError::Internal)?,
        deleted_at: row.try_get("deleted_at").map_err(|_| AppError::Internal)?,
        reply_to_message_id: row.try_get("reply_to_message_id").map_err(|_| AppError::Internal)?,
        reply_to_author: None,
        reply_to_content: None,
    };
    let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
    let recipients = sqlx::query_scalar::<_, Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1 AND user_id<>$2")
        .bind(conversation_id).bind(user_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.deleted" }); }
    Ok(Json(message))
}
