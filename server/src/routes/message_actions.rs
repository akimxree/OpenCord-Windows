use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::collections::HashMap;
use uuid::Uuid;

use crate::{error::AppError, state::AppState};
use super::messages::authenticated_user;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReactionDto {
    pub user_id: Uuid,
    pub emoji: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptDto {
    pub recipient_id: Uuid,
    pub delivered_at: Option<DateTime<Utc>>,
    pub read_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct BatchReceiptRequest {
    pub message_ids: Vec<Uuid>,
}

/// Loads reactions and receipts for a page of messages with two queries total.
/// The message DTO embeds the results, so opening a conversation never needs a
/// request per row.
pub async fn actions_for_messages(
    db: &sqlx::PgPool,
    message_ids: &[Uuid],
) -> Result<(HashMap<Uuid, Vec<ReactionDto>>, HashMap<Uuid, Vec<ReceiptDto>>), AppError> {
    let mut reactions: HashMap<Uuid, Vec<ReactionDto>> = HashMap::new();
    let mut receipts: HashMap<Uuid, Vec<ReceiptDto>> = HashMap::new();
    if message_ids.is_empty() {
        return Ok((reactions, receipts));
    }

    let reaction_rows = sqlx::query(
        "SELECT message_id, user_id, emoji, created_at FROM message_reactions \
         WHERE message_id = ANY($1) ORDER BY message_id, created_at, user_id, emoji"
    )
    .bind(message_ids)
    .fetch_all(db)
    .await
    .map_err(|error| { tracing::error!(%error, "batch reaction query failed"); AppError::Internal })?;
    for row in reaction_rows {
        let message_id: Uuid = row.try_get("message_id").map_err(|_| AppError::Internal)?;
        reactions.entry(message_id).or_default().push(ReactionDto {
            user_id: row.try_get("user_id").map_err(|_| AppError::Internal)?,
            emoji: row.try_get("emoji").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        });
    }

    let receipt_rows = sqlx::query(
        "SELECT message_id, recipient_id, delivered_at, read_at FROM message_receipts \
         WHERE message_id = ANY($1) ORDER BY message_id, recipient_id"
    )
    .bind(message_ids)
    .fetch_all(db)
    .await
    .map_err(|error| { tracing::error!(%error, "batch receipt query failed"); AppError::Internal })?;
    for row in receipt_rows {
        let message_id: Uuid = row.try_get("message_id").map_err(|_| AppError::Internal)?;
        receipts.entry(message_id).or_default().push(ReceiptDto {
            recipient_id: row.try_get("recipient_id").map_err(|_| AppError::Internal)?,
            delivered_at: row.try_get("delivered_at").map_err(|_| AppError::Internal)?,
            read_at: row.try_get("read_at").map_err(|_| AppError::Internal)?,
        });
    }
    Ok((reactions, receipts))
}

#[derive(Deserialize)]
pub struct ReactionRequest {
    pub emoji: String,
}

async fn message_context(
    state: &AppState,
    message_id: Uuid,
    user_id: Uuid,
) -> Result<(Uuid, Uuid), AppError> {
    let row = sqlx::query(
        "SELECT m.conversation_id, m.sender_id FROM messages m \
         JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 \
         WHERE m.id=$1 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)"
    )
    .bind(message_id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(|error| { tracing::error!(%error, "message access lookup failed"); AppError::Internal })?
    .ok_or(AppError::NotFound)?;
    Ok((row.try_get("conversation_id").map_err(|_| AppError::Internal)?, row.try_get("sender_id").map_err(|_| AppError::Internal)?))
}

/// Lock the message before adding actions. Shared clearing tombstones message
/// rows under the same lock, so a concurrent write cannot re-create erased
/// reactions/receipts after the deletion commits.
async fn lock_message_context(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    message_id: Uuid,
    user_id: Uuid,
) -> Result<(Uuid, Uuid), AppError> {
    let row = sqlx::query("SELECT m.conversation_id,m.sender_id FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 WHERE m.id=$1 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) FOR UPDATE OF m")
        .bind(message_id).bind(user_id).fetch_optional(&mut **tx).await
        .map_err(|error| { tracing::error!(%error, "message action lock failed"); AppError::Internal })?.ok_or(AppError::NotFound)?;
    Ok((row.try_get("conversation_id").map_err(|_| AppError::Internal)?, row.try_get("sender_id").map_err(|_| AppError::Internal)?))
}

async fn publish_event(
    state: &AppState,
    conversation_id: Uuid,
    event: serde_json::Value,
) -> Result<(), AppError> {
    let recipients = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM conversation_members WHERE conversation_id=$1"
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await
    .map_err(|error| { tracing::error!(%error, "message event recipient lookup failed"); AppError::Internal })?;
    for recipient_id in recipients {
        let mut payload = event.clone();
        payload["recipientId"] = serde_json::Value::String(recipient_id.to_string());
        let _ = state.message_action_events.send(payload);
    }
    Ok(())
}

pub async fn list_reactions(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<Vec<ReactionDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let _ = message_context(&state, message_id, user_id).await?;
    let rows = sqlx::query(
        "SELECT user_id, emoji, created_at FROM message_reactions WHERE message_id=$1 ORDER BY created_at, user_id, emoji"
    )
    .bind(message_id)
    .fetch_all(&state.db)
    .await
    .map_err(|error| { tracing::error!(%error, "reaction list query failed"); AppError::Internal })?;
    let items = rows.into_iter().map(|row| Ok(ReactionDto {
        user_id: row.try_get("user_id").map_err(|_| AppError::Internal)?,
        emoji: row.try_get("emoji").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
    })).collect::<Result<Vec<_>, AppError>>()?;
    Ok(Json(items))
}

pub async fn add_reaction(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<ReactionRequest>,
) -> Result<(StatusCode, Json<ReactionDto>), AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let emoji = input.emoji.trim();
    if emoji.is_empty() || emoji.chars().count() > 8 || emoji.chars().any(char::is_control) {
        return Err(AppError::BadRequest);
    }
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let (conversation_id, _) = lock_message_context(&mut tx, message_id, user_id).await?;
    let row = sqlx::query(
        "INSERT INTO message_reactions (id, message_id, user_id, emoji) VALUES ($1,$2,$3,$4) \
         ON CONFLICT (message_id,user_id,emoji) DO UPDATE SET emoji=EXCLUDED.emoji \
         RETURNING user_id, emoji, created_at"
    )
    .bind(Uuid::new_v4()).bind(message_id).bind(user_id).bind(emoji)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| { tracing::error!(%error, "reaction insert failed"); AppError::Internal })?;
    let reaction = ReactionDto {
        user_id: row.try_get("user_id").map_err(|_| AppError::Internal)?,
        emoji: row.try_get("emoji").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
    };
    tx.commit().await.map_err(|_| AppError::Internal)?;
    publish_event(&state, conversation_id, serde_json::json!({
        "event":"message.reaction_added", "conversationId":conversation_id,
        "messageId":message_id, "userId":user_id, "emoji":reaction.emoji,
        "createdAt":reaction.created_at
    })).await?;
    Ok((StatusCode::CREATED, Json(reaction)))
}

pub async fn remove_reaction(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<ReactionRequest>,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let (conversation_id, _) = message_context(&state, message_id, user_id).await?;
    let emoji = input.emoji.trim();
    if emoji.is_empty() || emoji.chars().count() > 8 { return Err(AppError::BadRequest); }
    let result = sqlx::query("DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3")
        .bind(message_id).bind(user_id).bind(emoji)
        .execute(&state.db).await
        .map_err(|error| { tracing::error!(%error, "reaction delete failed"); AppError::Internal })?;
    if result.rows_affected() > 0 {
        publish_event(&state, conversation_id, serde_json::json!({
            "event":"message.reaction_removed", "conversationId":conversation_id,
            "messageId":message_id, "userId":user_id, "emoji":emoji
        })).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_receipts(
    State(state): State<AppState>,
    Path(message_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<Vec<ReceiptDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let (conversation_id, sender_id) = message_context(&state, message_id, user_id).await?;
    if sender_id != user_id { return Err(AppError::Unauthorized); }
    let rows = sqlx::query(
        "SELECT recipient_id, delivered_at, read_at FROM message_receipts WHERE message_id=$1 ORDER BY recipient_id"
    )
    .bind(message_id)
    .fetch_all(&state.db)
    .await
    .map_err(|error| { tracing::error!(%error, "receipt list query failed"); AppError::Internal })?;
    let items = rows.into_iter().map(|row| Ok(ReceiptDto {
        recipient_id: row.try_get("recipient_id").map_err(|_| AppError::Internal)?,
        delivered_at: row.try_get("delivered_at").map_err(|_| AppError::Internal)?,
        read_at: row.try_get("read_at").map_err(|_| AppError::Internal)?,
    })).collect::<Result<Vec<_>, AppError>>()?;
    let _ = conversation_id;
    Ok(Json(items))
}

async fn mark_receipt(
    state: AppState,
    message_id: Uuid,
    headers: HeaderMap,
    read: bool,
) -> Result<Json<ReceiptDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let (conversation_id, sender_id) = lock_message_context(&mut tx, message_id, user_id).await?;
    if sender_id == user_id { return Err(AppError::BadRequest); }
    // Backfill a receipt for messages created before this feature was enabled.
    sqlx::query(
        "INSERT INTO message_receipts (message_id, recipient_id) VALUES ($1,$2) \
         ON CONFLICT (message_id,recipient_id) DO NOTHING"
    )
    .bind(message_id).bind(user_id).execute(&mut *tx).await
    .map_err(|error| { tracing::error!(%error, "receipt initialization failed"); AppError::Internal })?;
    let sql = if read {
        "UPDATE message_receipts SET delivered_at=COALESCE(delivered_at,now()), read_at=COALESCE(read_at,now()) WHERE message_id=$1 AND recipient_id=$2 RETURNING recipient_id,delivered_at,read_at"
    } else {
        "UPDATE message_receipts SET delivered_at=COALESCE(delivered_at,now()) WHERE message_id=$1 AND recipient_id=$2 RETURNING recipient_id,delivered_at,read_at"
    };
    let row = sqlx::query(sql).bind(message_id).bind(user_id).fetch_optional(&mut *tx).await
        .map_err(|error| { tracing::error!(%error, "receipt update failed"); AppError::Internal })?
        .ok_or(AppError::NotFound)?;
    let receipt = ReceiptDto {
        recipient_id: row.try_get("recipient_id").map_err(|_| AppError::Internal)?,
        delivered_at: row.try_get("delivered_at").map_err(|_| AppError::Internal)?,
        read_at: row.try_get("read_at").map_err(|_| AppError::Internal)?,
    };
    tx.commit().await.map_err(|_| AppError::Internal)?;
    publish_event(&state, conversation_id, serde_json::json!({
        "event":"message.receipt_updated", "conversationId":conversation_id,
        "messageId":message_id, "recipientId":user_id,
        "deliveredAt":receipt.delivered_at, "readAt":receipt.read_at
    })).await?;
    Ok(Json(receipt))
}

pub async fn mark_delivered(
    State(state): State<AppState>, Path(message_id): Path<Uuid>, headers: HeaderMap,
) -> Result<Json<ReceiptDto>, AppError> {
    mark_receipt(state, message_id, headers, false).await
}

pub async fn mark_read(
    State(state): State<AppState>, Path(message_id): Path<Uuid>, headers: HeaderMap,
) -> Result<Json<ReceiptDto>, AppError> {
    mark_receipt(state, message_id, headers, true).await
}

async fn mark_receipt_batch(
    state: AppState,
    headers: HeaderMap,
    mut message_ids: Vec<Uuid>,
    read: bool,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    if message_ids.len() > 100 {
        return Err(AppError::BadRequest);
    }
    message_ids.sort_unstable();
    message_ids.dedup();
    if message_ids.is_empty() {
        return Ok(StatusCode::NO_CONTENT);
    }

    // Membership is part of the write itself. Unknown ids, messages in a
    // foreign conversation and the recipient's own messages are ignored.
    let rows = sqlx::query(
        "WITH eligible AS ( \
             SELECT m.id, m.conversation_id \
             FROM messages m \
             JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 \
             WHERE m.id = ANY($1) AND m.sender_id<>$2 AND m.deleted_at IS NULL \
             AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) \
             ORDER BY m.id FOR UPDATE OF m \
         ), inserted AS ( \
             INSERT INTO message_receipts (message_id, recipient_id) \
             SELECT id, $2 FROM eligible ON CONFLICT (message_id, recipient_id) DO NOTHING \
         ) \
         UPDATE message_receipts mr \
         SET delivered_at=COALESCE(mr.delivered_at, now()), \
             read_at=CASE WHEN $3 THEN COALESCE(mr.read_at, now()) ELSE mr.read_at END \
         FROM eligible e \
         WHERE mr.message_id=e.id AND mr.recipient_id=$2 \
         RETURNING mr.message_id, e.conversation_id, mr.recipient_id, mr.delivered_at, mr.read_at"
    )
    .bind(&message_ids)
    .bind(user_id)
    .bind(read)
    .fetch_all(&state.db)
    .await
    .map_err(|error| { tracing::error!(%error, "batch receipt update failed"); AppError::Internal })?;

    for row in rows {
        let message_id: Uuid = row.try_get("message_id").map_err(|_| AppError::Internal)?;
        let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
        let delivered_at: Option<DateTime<Utc>> = row.try_get("delivered_at").map_err(|_| AppError::Internal)?;
        let read_at: Option<DateTime<Utc>> = row.try_get("read_at").map_err(|_| AppError::Internal)?;
        publish_event(&state, conversation_id, serde_json::json!({
            "event":"message.receipt_updated", "conversationId":conversation_id,
            "messageId":message_id, "recipientId":user_id,
            "deliveredAt":delivered_at, "readAt":read_at
        })).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn mark_delivered_batch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<BatchReceiptRequest>,
) -> Result<StatusCode, AppError> {
    mark_receipt_batch(state, headers, input.message_ids, false).await
}

pub async fn mark_read_batch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<BatchReceiptRequest>,
) -> Result<StatusCode, AppError> {
    mark_receipt_batch(state, headers, input.message_ids, true).await
}
