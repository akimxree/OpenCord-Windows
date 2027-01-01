//! Member-scoped chat settings; clear-both is a separate explicitly acknowledged
//! operation, restricted to the two participants in a direct conversation.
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
    hidden_at: Option<DateTime<Utc>>,
    pinned_message_ids: Vec<Uuid>,
}

#[derive(Deserialize)]
pub struct PinRequest { pinned: bool }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearBothRequest {
    #[serde(default)] confirm_both: bool,
    #[serde(default)] hide_chat: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearRequest { #[serde(default)] hide_chat: bool }

#[derive(Deserialize)]
pub struct PreferencePatch {
    pinned: Option<bool>,
    hidden: Option<bool>,
}


async fn load(db: &PgPool, conversation_id: Uuid, user_id: Uuid) -> Result<Json<Preferences>, AppError> {
    let row = sqlx::query("SELECT cm.pinned, cm.cleared_at, cm.hidden_at, ARRAY(SELECT p.message_id FROM personal_message_pins p JOIN messages m ON m.id=p.message_id WHERE p.user_id=cm.user_id AND m.conversation_id=cm.conversation_id AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) ORDER BY p.created_at DESC, p.message_id) AS pinned_message_ids FROM conversation_members cm WHERE cm.conversation_id=$1 AND cm.user_id=$2")
        .bind(conversation_id).bind(user_id).fetch_optional(db).await.map_err(|e| { tracing::error!(%e, "conversation preferences load failed"); AppError::Internal })?.ok_or(AppError::NotFound)?;
    Ok(Json(Preferences {
        pinned: row.try_get("pinned").map_err(|_| AppError::Internal)?,
        cleared_at: row.try_get("cleared_at").map_err(|_| AppError::Internal)?,
        hidden_at: row.try_get("hidden_at").map_err(|_| AppError::Internal)?,
        pinned_message_ids: row.try_get("pinned_message_ids").map_err(|_| AppError::Internal)?,
    }))
}

fn publish(state: &AppState, conversation_id: Uuid, user_id: Uuid, preferences: &Preferences) {
    // The WS broker checks recipientId against the authenticated session.
    // Personal pins and cutoffs must never be broadcast to the other member.
    let _ = state.message_action_events.send(serde_json::json!({
        "event": "conversation.preferences",
        "recipientId": user_id,
        "conversationId": conversation_id,
        "preferences": preferences
    }));
}

async fn load_and_publish(state: &AppState, conversation_id: Uuid, user_id: Uuid) -> Result<Json<Preferences>, AppError> {
    let prefs = load(&state.db, conversation_id, user_id).await?;
    publish(state, conversation_id, user_id, &prefs.0);
    Ok(prefs)
}

pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    load(&state.db, conversation_id, user_id).await
}

pub async fn set(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>, Json(input): Json<PreferencePatch>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    // Only the explicit clear routes can hide a chat. Reopening does not
    // restore cleared messages or change the peer's preferences.
    if input.hidden == Some(true) || (input.pinned.is_none() && input.hidden.is_none()) {
        return Err(AppError::BadRequest);
    }
    let result = sqlx::query("UPDATE conversation_members SET pinned=COALESCE($3,pinned), hidden_at=CASE WHEN $4 THEN NULL ELSE hidden_at END WHERE conversation_id=$1 AND user_id=$2")
        .bind(conversation_id).bind(user_id).bind(input.pinned).bind(input.hidden == Some(false)).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() != 1 { return Err(AppError::NotFound); }
    load_and_publish(&state, conversation_id, user_id).await
}

pub async fn clear(State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>, input: Option<Json<ClearRequest>>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let hide = input.map(|Json(body)| body.hide_chat).unwrap_or_default();
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    // Serialize with send/upload and clear-both; keep legacy bodyless clear.
    let allowed: Option<Uuid> = sqlx::query_scalar("SELECT c.id FROM conversations c WHERE c.id=$1 AND (NOT $3 OR c.type='direct') AND EXISTS(SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=c.id AND cm.user_id=$2) FOR UPDATE OF c")
        .bind(conversation_id).bind(user_id).bind(hide).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if allowed.is_none() { return Err(AppError::NotFound); }
    let cutoff: DateTime<Utc> = sqlx::query_scalar("SELECT GREATEST(clock_timestamp(), COALESCE(cleared_at,clock_timestamp())) FROM conversation_members WHERE conversation_id=$1 AND user_id=$2")
        .bind(conversation_id).bind(user_id).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let result = sqlx::query("UPDATE conversation_members SET cleared_at=$3, hidden_at=CASE WHEN $4 THEN $3 ELSE hidden_at END, pinned=CASE WHEN $4 THEN false ELSE pinned END WHERE conversation_id=$1 AND user_id=$2")
        .bind(conversation_id).bind(user_id).bind(cutoff).bind(hide).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() != 1 { return Err(AppError::NotFound); }
    sqlx::query("DELETE FROM personal_message_pins p USING messages m WHERE p.message_id=m.id AND m.conversation_id=$1 AND p.user_id=$2")
        .bind(conversation_id).bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    tx.commit().await.map_err(|_| AppError::Internal)?;
    load_and_publish(&state, conversation_id, user_id).await
}

/// Clear the shared live history of exactly two direct-chat members. This
/// requires a separate explicit acknowledgement. It never grants access to
/// another chat or removes a peer/account; new messages remain possible.
pub async fn clear_both(
    State(state): State<AppState>, headers: HeaderMap, Path(conversation_id): Path<Uuid>,
    Json(input): Json<ClearBothRequest>,
) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    if !input.confirm_both { return Err(AppError::BadRequest); }
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    // Serialize with send/upload before reading the membership or cutoff.
    let direct: Option<Uuid> = sqlx::query_scalar("SELECT c.id FROM conversations c WHERE c.id=$1 AND c.type='direct' AND EXISTS(SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=c.id AND cm.user_id=$2) FOR UPDATE OF c")
        .bind(conversation_id).bind(user_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if direct.is_none() { return Err(AppError::NotFound); }
    let members: Vec<Uuid> = sqlx::query_scalar("SELECT user_id FROM conversation_members WHERE conversation_id=$1 ORDER BY user_id FOR UPDATE")
        .bind(conversation_id).fetch_all(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if members.len()!=2 || !members.contains(&user_id) { return Err(AppError::NotFound); }
    let cutoff: DateTime<Utc> = sqlx::query_scalar("SELECT GREATEST(clock_timestamp(), COALESCE(max(cleared_at), clock_timestamp())) FROM conversation_members WHERE conversation_id=$1")
        .bind(conversation_id).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    sqlx::query("UPDATE conversation_members SET cleared_at=$2, hidden_at=CASE WHEN $3 THEN $2 ELSE hidden_at END, pinned=CASE WHEN $3 THEN false ELSE pinned END WHERE conversation_id=$1")
        .bind(conversation_id).bind(cutoff).bind(input.hide_chat).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    sqlx::query("DELETE FROM personal_message_pins p USING messages m WHERE p.message_id=m.id AND m.conversation_id=$1 AND m.created_at<=$2")
        .bind(conversation_id).bind(cutoff).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    // Tombstone live message contents for both users; attachment metadata is
    // removed atomically with the database update. Prior backups retain their
    // normal retention policy, and exported/saved copies cannot be recalled.
    sqlx::query("UPDATE messages SET deleted_at=COALESCE(deleted_at,$2), content='Сообщение удалено' WHERE conversation_id=$1 AND created_at<=$2")
        .bind(conversation_id).bind(cutoff).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    // These are user-visible history metadata too. Remove only actions on the
    // tombstoned messages, not receipts or reactions on subsequent/other chats.
    sqlx::query("DELETE FROM message_reactions r USING messages m WHERE r.message_id=m.id AND m.conversation_id=$1 AND m.created_at<=$2")
        .bind(conversation_id).bind(cutoff).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    sqlx::query("DELETE FROM message_receipts r USING messages m WHERE r.message_id=m.id AND m.conversation_id=$1 AND m.created_at<=$2")
        .bind(conversation_id).bind(cutoff).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let storage_keys: Vec<String> = sqlx::query_scalar("DELETE FROM attachments a USING messages m WHERE a.message_id=m.id AND m.conversation_id=$1 AND m.created_at<=$2 RETURNING a.storage_key")
        .bind(conversation_id).bind(cutoff).fetch_all(&mut *tx).await.map_err(|_| AppError::Internal)?;
    tx.commit().await.map_err(|_| AppError::Internal)?;
    // Notify both participants and all their connected devices, using each
    // member's own preferences. Other chats and unread state are untouched.
    for member in members.into_iter().filter(|member|*member!=user_id) {
        if let Ok(prefs)=load(&state.db, conversation_id, member).await { publish(&state, conversation_id, member, &prefs.0); }
    }
    for key in storage_keys {
        if let Some(path)=super::messages::attachment_storage_path(&state.storage_dir, &key) {
            if let Err(error)=tokio::fs::remove_file(path).await {
                if error.kind()!=std::io::ErrorKind::NotFound { tracing::warn!(%error, "clear-both attachment cleanup failed"); }
            }
        }
    }
    load_and_publish(&state,conversation_id,user_id).await
}

pub async fn pin_message(State(state): State<AppState>, headers: HeaderMap, Path(message_id): Path<Uuid>, Json(input): Json<PinRequest>) -> Result<Json<Preferences>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    // Serialize against clear_history on the member row. Recheck visibility
    // after acquiring the lock: no cleared or deleted message may be pinned.
    let conversation_id: Uuid = sqlx::query_scalar("SELECT cm.conversation_id FROM conversation_members cm JOIN messages m ON m.conversation_id=cm.conversation_id WHERE m.id=$1 AND cm.user_id=$2 FOR UPDATE OF cm")
        .bind(message_id).bind(user_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?;
    let visible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=$1 AND cm.user_id=$2 AND m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at))")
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
    load_and_publish(&state, conversation_id, user_id).await
}
