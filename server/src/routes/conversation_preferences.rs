//! Personal chat settings. A clear-history operation only affects the
//! authenticated member's view; it never deletes the other member's data.
use axum::{extract::{Path, State}, http::HeaderMap, Json};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;
use crate::{error::AppError, routes::messages::authenticated_user, state::AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pinned: bool,
    cleared_at: Option<DateTime<Utc>>,
    pinned_message_ids: Vec<Uuid>,
}

#[derive(Deserialize)]
pub struct PinRequest { pinned: bool }

async fn load(db: &PgPool, conversation_id: Uuid, user_id: Uuid) -> Result<Json<Preferences>, AppError> {
    let row = sqlx::query("SELECT cm.pinned, cm.cleared_at, ARRAY(SELECT p.message_id FROM personal_message_pins p JOIN messages m ON m.id=p.message_id WHERE p.user_id=cm.user_id AND m.conversation_id=cm.conversation_id AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) ORDER BY p.created_at DESC, p.message_id) AS pinned_message_ids FROM conversation_members cm WHERE cm.conversation_id=$1 AND cm.user_id=$2")
        .bind(conversation_id).bind(user_id).fetch_optional(db).await.map_err(|e| { tracing::error!(%e, "conversation preferences load failed"); AppError::Internal })?.ok_or(AppError::NotFound)?;
    Ok(Json(Preferences {
        pinned: row.try_get("pinned").map_err(|_| AppError::Internal)?,
        cleared_at: row.try_get("cleared_at").map_err(|_| AppError::Internal)?,
        pinned_message_ids: row.try_get("pinned_message_ids").map_err(|_| AppError::Internal)?,
    }))
}

pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    load(&state.db, conversation_id, user_id).await
}

pub async fn set(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>, Json(input): Json<PinRequest>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let result = sqlx::query("UPDATE conversation_members SET pinned=$3 WHERE conversation_id=$1 AND user_id=$2")
        .bind(conversation_id).bind(user_id).bind(input.pinned).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() != 1 { return Err(AppError::NotFound); }
    load(&state.db, conversation_id, user_id).await
}

pub async fn clear(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let result = sqlx::query("UPDATE conversation_members SET cleared_at=clock_timestamp() WHERE conversation_id=$1 AND user_id=$2")
        .bind(conversation_id).bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() != 1 { return Err(AppError::NotFound); }
    sqlx::query("DELETE FROM personal_message_pins p USING messages m WHERE p.message_id=m.id AND m.conversation_id=$1 AND p.user_id=$2")
        .bind(conversation_id).bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    tx.commit().await.map_err(|_| AppError::Internal)?;
    load(&state.db, conversation_id, user_id).await
}

pub async fn pin_message(State(state): State<AppState>, headers: HeaderMap, Path(message_id): Path<Uuid>, Json(input): Json<PinRequest>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    // Serialize against clear_history on the member row. Recheck visibility
    // after acquiring the lock: no cleared or deleted message may be pinned.
    let conversation_id: Uuid = sqlx::query_scalar("SELECT cm.conversation_id FROM conversation_members cm JOIN messages m ON m.conversation_id=cm.conversation_id WHERE m.id=$1 AND cm.user_id=$2 FOR UPDATE OF cm")
        .bind(message_id).bind(user_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?;
    let visible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=$1 AND cm.user_id=$2 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at))")
        .bind(message_id).bind(user_id).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if input.pinned {
        if !visible { return Err(AppError::NotFound); }
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM personal_message_pins p JOIN messages m ON m.id=p.message_id WHERE p.user_id=$1 AND m.conversation_id=$2 AND p.message_id<>$3 AND m.deleted_at IS NULL")
            .bind(user_id).bind(conversation_id).bind(message_id).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
        if count >= 100 { return Err(AppError::BadRequest); }
        sqlx::query("INSERT INTO personal_message_pins(user_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING")
            .bind(user_id).bind(message_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    } else {
        sqlx::query("DELETE FROM personal_message_pins WHERE user_id=$1 AND message_id=$2")
            .bind(user_id).bind(message_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    load(&state.db, conversation_id, user_id).await
}
