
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
use super::message_actions::{actions_for_messages, ReactionDto, ReceiptDto};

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
    pub reactions: Vec<ReactionDto>,
    pub receipts: Vec<ReceiptDto>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub message_lifecycle: Option<super::message_lifecycle::LifecycleDto>,
    #[serde(skip_serializing_if="Option::is_none")]
    pub client_id: Option<Uuid>,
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
    /// Accepts both `conversation_id` and `conversationId` query spellings.
    #[serde(alias = "conversationId")]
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

pub(crate) async fn authenticated_session(state: &AppState, headers: &HeaderMap) -> Result<(Uuid, Uuid), AppError> {
    let token_hash = hash_session_token(bearer(headers)?);
    let row = sqlx::query("SELECT id, user_id FROM sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()")
        .bind(token_hash)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| { tracing::error!(error = %e, "message auth lookup failed"); AppError::Internal })?
        .ok_or(AppError::Unauthorized)?;
    Ok((row.try_get("user_id").map_err(|_| AppError::Internal)?, row.try_get("id").map_err(|_| AppError::Internal)?))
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

/// Ordinary uploads can outlive their initial bearer check. Revalidate and
/// lock the exact session at the commit boundary; no device requirement is
/// added for legacy ordinary clients.
pub(crate) async fn lock_live_session(tx:&mut sqlx::Transaction<'_,sqlx::Postgres>,user:Uuid,session:Uuid)->Result<(),AppError>{
    let live=sqlx::query_scalar::<_,Uuid>("SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE")
        .bind(session).bind(user).fetch_optional(&mut **tx).await.map_err(|_|AppError::Internal)?;
    if live.is_some(){Ok(())}else{Err(AppError::Unauthorized)}
}

/// Complete message projection including resolved reply preview. Every message
/// returned to a client (history, send, edit, delete, live events) must use
/// this projection so reply fields never disappear between code paths.
const MESSAGE_SELECT: &str = "SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, \
    (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id) AS reply_to_author, \
    (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id) AS reply_to_content \
    FROM messages m WHERE m.id = $1";

fn direct_message_allowed(relationship: Option<&str>) -> bool {
    relationship != Some("blocked")
}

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
        reactions: Vec::new(),
        receipts: Vec::new(),
        message_lifecycle: None,
        client_id: None,
    })
}

pub(crate) async fn fetch_message(db: &sqlx::PgPool, id: Uuid) -> Result<MessageDto, AppError> {
    let row = sqlx::query(MESSAGE_SELECT)
        .bind(id)
        .fetch_one(db)
        .await
        .map_err(|e| { tracing::error!(error = %e, "message projection query failed"); AppError::Internal })?;
    let mut message = message_from_row(&row)?;
    hydrate_message_actions(db, std::slice::from_mut(&mut message)).await?;
    Ok(message)
}

async fn hydrate_message_actions(
    db: &sqlx::PgPool,
    messages: &mut [MessageDto],
) -> Result<(), AppError> {
    super::message_lifecycle::hydrate(db,messages).await?;
    let ids = messages.iter().map(|message| message.id).collect::<Vec<_>>();
    let (mut reactions, mut receipts) = actions_for_messages(db, &ids).await?;
    for message in messages {
        message.reactions = reactions.remove(&message.id).unwrap_or_default();
        message.receipts = receipts.remove(&message.id).unwrap_or_default();
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct DirectQuery {
    pub user_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct DirectRequest {
    #[serde(alias = "userId")]
    pub user_id: Option<Uuid>,
}

pub async fn direct_conversation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<DirectQuery>,
) -> Result<Json<ConversationDto>, AppError> {
    direct_conversation_impl(state, headers, query.user_id).await
}

pub async fn create_direct_conversation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<DirectRequest>,
) -> Result<Json<ConversationDto>, AppError> {
    direct_conversation_impl(state, headers, input.user_id).await
}

async fn direct_conversation_impl(
    state: AppState,
    headers: HeaderMap,
    target_user_id: Option<Uuid>,
) -> Result<Json<ConversationDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    if target_user_id == Some(user_id) {
        return Err(AppError::BadRequest);
    }

    let mut conversation_id: Option<Uuid> = if let Some(peer_id) = target_user_id {
        sqlx::query_scalar(
            "SELECT c.id FROM conversations c \
             JOIN conversation_members cm ON cm.conversation_id = c.id \
             WHERE c.type = 'direct' AND cm.user_id IN ($1, $2) \
             GROUP BY c.id HAVING COUNT(*) = 2 AND COUNT(*) FILTER (WHERE cm.user_id IN ($1,$2)) = 2 \
             ORDER BY c.updated_at DESC LIMIT 1"
        )
        .bind(user_id).bind(peer_id)
        .fetch_optional(&state.db).await
        .map_err(|e| { tracing::error!(error = %e, "conversation lookup failed"); AppError::Internal })?
    } else {
        // Backward compatibility: an explicitly addressed request is required
        // to create a chat, while an old client without a target may continue
        // to open an already existing (including legacy) direct history.
        sqlx::query_scalar(
            "SELECT c.id FROM conversations c \
             JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=$1 \
             WHERE c.type='direct' AND mine.hidden_at IS NULL ORDER BY c.updated_at DESC LIMIT 1"
        )
        .bind(user_id).fetch_optional(&state.db).await
        .map_err(|e| { tracing::error!(error = %e, "legacy direct lookup failed"); AppError::Internal })?
    };

    if conversation_id.is_none() {
        let peer_id = target_user_id.ok_or(AppError::BadRequest)?;
        let target_exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)")
            .bind(peer_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !target_exists { return Err(AppError::NotFound); }
        let (low, high) = if user_id < peer_id { (user_id, peer_id) } else { (peer_id, user_id) };
        let accepted: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='accepted')"
        ).bind(low).bind(high).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !accepted { return Err(AppError::Forbidden); }

        let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error = %e, "conversation transaction failed"); AppError::Internal })?;
        sqlx::query("SELECT pg_advisory_xact_lock(710202612)").execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT c.id FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id \
             WHERE c.type='direct' AND cm.user_id IN ($1,$2) GROUP BY c.id \
             HAVING COUNT(*)=2 AND COUNT(*) FILTER (WHERE cm.user_id IN ($1,$2))=2 LIMIT 1"
        ).bind(user_id).bind(peer_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
        let id = if let Some(id) = existing { id } else {
            let id = Uuid::new_v4();
            sqlx::query("INSERT INTO conversations (id, type) VALUES ($1, 'direct')")
                .bind(id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
            sqlx::query("INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3)")
                .bind(id).bind(user_id).bind(peer_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
            id
        };
        tx.commit().await.map_err(|_| AppError::Internal)?;
        conversation_id = Some(id);
    }
    let conversation_id = conversation_id.ok_or(AppError::BadRequest)?;

    let peer_row = sqlx::query(
        "SELECT u.id, u.username, u.display_name, u.status \
         FROM conversation_members mine \
         JOIN conversation_members theirs ON theirs.conversation_id=mine.conversation_id AND theirs.user_id<>mine.user_id \
         JOIN users u ON u.id=theirs.user_id \
         WHERE mine.conversation_id=$1 AND mine.user_id=$2 AND mine.conversation_id IN \
           (SELECT id FROM conversations WHERE type='direct') LIMIT 1"
    ).bind(conversation_id).bind(user_id).fetch_optional(&state.db).await
        .map_err(|e| { tracing::error!(error = %e, "direct peer lookup failed"); AppError::Internal })?.ok_or(AppError::Unauthorized)?;
    let peer = PeerDto {
        id: peer_row.try_get("id").map_err(|_| AppError::Internal)?,
        username: peer_row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: peer_row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: peer_row.try_get("status").map_err(|_| AppError::Internal)?,
    };

    let rows = sqlx::query(
        "SELECT id, sender_id, content, created_at, edited_at, deleted_at, reply_to_message_id, reply_to_author, reply_to_content FROM ( \
            SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, \
                   (SELECT u.display_name FROM messages original JOIN users u ON u.id=original.sender_id WHERE original.id=m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_author, \
                   (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id=m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_content \
            FROM messages m JOIN conversation_members cv ON cv.conversation_id=m.conversation_id AND cv.user_id=$2 WHERE m.conversation_id=$1 AND (cv.cleared_at IS NULL OR m.created_at>cv.cleared_at) ORDER BY m.created_at DESC, m.id DESC LIMIT 50 \
         ) recent ORDER BY created_at ASC, id ASC"
    ).bind(conversation_id).bind(user_id).fetch_all(&state.db).await
        .map_err(|e| { tracing::error!(error = %e, "message history query failed"); AppError::Internal })?;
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
        reactions: Vec::new(),
        receipts: Vec::new(),
        message_lifecycle: None,
        client_id: None,
    })).collect::<Result<Vec<_>, AppError>>()?;
    hydrate_message_actions(&state.db, &mut messages).await?;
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
         (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_author, \
         (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_content \
         FROM messages m JOIN conversation_members cv ON cv.conversation_id=m.conversation_id AND cv.user_id=$2 WHERE m.conversation_id = $1 AND (cv.cleared_at IS NULL OR m.created_at>cv.cleared_at) ORDER BY m.created_at DESC, m.id DESC LIMIT 50"
    ).bind(conversation_id).bind(user_id).fetch_all(&state.db).await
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
        reactions: Vec::new(),
        receipts: Vec::new(),
        message_lifecycle: None,
        client_id: None,
    })).collect::<Result<Vec<_>, AppError>>()?;
    messages.reverse();
    hydrate_message_actions(&state.db, &mut messages).await?;
    Ok(Json(ConversationDto { conversation_id, peer, messages }))
}

/// Resolve one visible message for a pinned preview without loading the entire
/// conversation. The ID is scoped to the requested direct chat and caller.
pub async fn conversation_message_by_id(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((conversation_id, message_id)): Path<(Uuid, Uuid)>,
) -> Result<axum::response::Response, AppError> {
    use axum::{http::header::CACHE_CONTROL, response::IntoResponse};
    let user_id = authenticated_user(&state, &headers).await?;
    let row = sqlx::query(
        "SELECT m.id,m.sender_id,m.content,m.created_at,m.edited_at,m.deleted_at,m.reply_to_message_id, \
         (SELECT u.display_name FROM messages original JOIN users u ON u.id=original.sender_id WHERE original.id=m.reply_to_message_id AND original.conversation_id=c.id AND (cm.cleared_at IS NULL OR original.created_at>cm.cleared_at)) AS reply_to_author, \
         (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id=m.reply_to_message_id AND original.conversation_id=c.id AND (cm.cleared_at IS NULL OR original.created_at>cm.cleared_at)) AS reply_to_content \
         FROM messages m JOIN conversations c ON c.id=m.conversation_id AND c.type='direct' \
         JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$3 \
         WHERE c.id=$1 AND m.id=$2 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)"
    ).bind(conversation_id).bind(message_id).bind(user_id).fetch_optional(&state.db).await
      .map_err(|e| { tracing::error!(%e, "scoped message preview query failed"); AppError::Internal })?.ok_or(AppError::NotFound)?;
    let mut message = message_from_row(&row)?;
    super::message_lifecycle::hydrate(&state.db,std::slice::from_mut(&mut message)).await?;
    Ok(([(CACHE_CONTROL,"private, no-store")], Json(message)).into_response())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummaryDto {
    pub conversation_id: Uuid,
    pub peer: PeerDto,
    pub last_message: Option<MessageDto>,
    pub updated_at: DateTime<Utc>,
    pub pinned: bool,
    pub cleared_at: Option<DateTime<Utc>>,
    pub hidden_at: Option<DateTime<Utc>>,
    pub pinned_message_ids: Vec<Uuid>,
}

/// Inbox list: every direct conversation of the caller with the peer and the
/// latest message. Message content stays encrypted here; the desktop client
/// decrypts the single preview message per conversation in the Rust layer.
pub async fn list_conversations(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<ConversationSummaryDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT c.id AS conversation_id, c.updated_at, mine.pinned, mine.cleared_at, mine.hidden_at, \
                ARRAY(SELECT p.message_id FROM personal_message_pins p JOIN messages mp ON mp.id=p.message_id WHERE p.user_id=mine.user_id AND mp.conversation_id=c.id AND mp.deleted_at IS NULL AND (mine.cleared_at IS NULL OR mp.created_at>mine.cleared_at) ORDER BY p.created_at DESC, p.message_id) AS pinned_message_ids, \
                u.id AS peer_id, u.username AS peer_username, u.display_name AS peer_display_name, u.status AS peer_status, \
                lm.id AS last_id, lm.sender_id AS last_sender_id, lm.content AS last_content, lm.created_at AS last_created_at, \
                lm.edited_at AS last_edited_at, lm.deleted_at AS last_deleted_at, lm.reply_to_message_id AS last_reply_to_message_id \
         FROM conversations c \
         JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1 \
         JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1 \
         JOIN users u ON u.id = other.user_id \
         LEFT JOIN LATERAL ( \
             SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id \
             FROM messages m WHERE m.conversation_id = c.id AND (mine.cleared_at IS NULL OR m.created_at>mine.cleared_at) \
             ORDER BY m.created_at DESC, m.id DESC LIMIT 1 \
         ) lm ON true \
         WHERE c.type = 'direct' AND mine.hidden_at IS NULL \
         ORDER BY mine.pinned DESC, COALESCE(lm.created_at, c.updated_at) DESC \
         LIMIT 200"
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await
    .map_err(|e| { tracing::error!(error = %e, "conversation list query failed"); AppError::Internal })?;

    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
        let updated_at: DateTime<Utc> = row.try_get("updated_at").map_err(|_| AppError::Internal)?;
        let peer = PeerDto {
            id: row.try_get("peer_id").map_err(|_| AppError::Internal)?,
            username: row.try_get("peer_username").map_err(|_| AppError::Internal)?,
            display_name: row.try_get("peer_display_name").map_err(|_| AppError::Internal)?,
            status: row.try_get("peer_status").map_err(|_| AppError::Internal)?,
        };
        let last_id: Option<Uuid> = row.try_get("last_id").map_err(|_| AppError::Internal)?;
        let last_message = match last_id {
            Some(id) => Some(MessageDto {
                id,
                sender_id: row.try_get::<Option<Uuid>, _>("last_sender_id").map_err(|_| AppError::Internal)?.ok_or(AppError::Internal)?,
                content: row.try_get::<Option<String>, _>("last_content").map_err(|_| AppError::Internal)?.unwrap_or_default(),
                created_at: row.try_get::<Option<DateTime<Utc>>, _>("last_created_at").map_err(|_| AppError::Internal)?.ok_or(AppError::Internal)?,
                edited_at: row.try_get("last_edited_at").map_err(|_| AppError::Internal)?,
                deleted_at: row.try_get("last_deleted_at").map_err(|_| AppError::Internal)?,
                reply_to_message_id: row.try_get("last_reply_to_message_id").map_err(|_| AppError::Internal)?,
                reply_to_author: None,
                reply_to_content: None,
                reactions: Vec::new(),
                receipts: Vec::new(),
                message_lifecycle: None,
                client_id: None,
            }),
            None => None,
        };
        items.push(ConversationSummaryDto {
            conversation_id, peer, last_message, updated_at,
            pinned: row.try_get("pinned").map_err(|_| AppError::Internal)?,
            cleared_at: row.try_get("cleared_at").map_err(|_| AppError::Internal)?,
            hidden_at: row.try_get("hidden_at").map_err(|_| AppError::Internal)?,
            pinned_message_ids: row.try_get("pinned_message_ids").map_err(|_| AppError::Internal)?,
        });
    }
    let mut previews:Vec<MessageDto>=items.iter().filter_map(|i|i.last_message.clone()).collect();
    super::message_lifecycle::hydrate(&state.db,&mut previews).await?;
    let mut by_id:std::collections::HashMap<Uuid,MessageDto>=previews.into_iter().map(|m|(m.id,m)).collect();
    for item in &mut items { if let Some(message)=&item.last_message { if let Some(hydrated)=by_id.remove(&message.id) { item.last_message=Some(hydrated); } } }
    Ok(Json(items))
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
        sqlx::query("SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_author, (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_content FROM messages m JOIN conversation_members cv ON cv.conversation_id=m.conversation_id AND cv.user_id=$4 WHERE m.conversation_id = $1 AND m.created_at < $2 AND (cv.cleared_at IS NULL OR m.created_at>cv.cleared_at) ORDER BY m.created_at DESC, m.id DESC LIMIT $3")
            .bind(conversation_id).bind(before).bind(limit).bind(user_id).fetch_all(&state.db).await
    } else {
        sqlx::query("SELECT m.id, m.sender_id, m.content, m.created_at, m.edited_at, m.deleted_at, m.reply_to_message_id, (SELECT u.display_name FROM messages original JOIN users u ON u.id = original.sender_id WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_author, (SELECT CASE WHEN original.deleted_at IS NOT NULL THEN 'Сообщение удалено' ELSE original.content END FROM messages original WHERE original.id = m.reply_to_message_id AND (cv.cleared_at IS NULL OR original.created_at>cv.cleared_at)) AS reply_to_content FROM messages m JOIN conversation_members cv ON cv.conversation_id=m.conversation_id AND cv.user_id=$3 WHERE m.conversation_id = $1 AND (cv.cleared_at IS NULL OR m.created_at>cv.cleared_at) ORDER BY m.created_at DESC, m.id DESC LIMIT $2")
            .bind(conversation_id).bind(limit).bind(user_id).fetch_all(&state.db).await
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
        reactions: Vec::new(),
        receipts: Vec::new(),
        message_lifecycle: None,
        client_id: None,
    })).collect::<Result<Vec<_>, AppError>>()?;
    messages.reverse();
    hydrate_message_actions(&state.db, &mut messages).await?;
    Ok(Json(messages))
}

pub async fn send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<SendMessageRequest>,
) -> Result<(StatusCode, Json<MessageDto>), AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let content = input.content.trim();
    if content.is_empty() || content.chars().count() > 10_000 || content.starts_with("ocp061:") {
        return Err(AppError::BadRequest);
    }

    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2)"
    )
    .bind(input.conversation_id).bind(user_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if !is_member { return Err(AppError::Unauthorized); }
    let is_direct: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE id=$1 AND type='direct')"
    ).bind(input.conversation_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if is_direct {
        // Existing conversation membership authorizes the chat. Pending or
        // legacy conversations without a friendship row must remain usable
        // after upgrades; an explicit block is the relationship state that
        // closes sending.
        let relationship: Option<String> = sqlx::query_scalar(
            "SELECT f.status FROM conversation_members other JOIN friendships f \
             ON f.user_low=CASE WHEN $1 < other.user_id THEN $1 ELSE other.user_id END \
             AND f.user_high=CASE WHEN $1 < other.user_id THEN other.user_id ELSE $1 END \
             WHERE other.conversation_id=$2 AND other.user_id<>$1 LIMIT 1"
        ).bind(user_id).bind(input.conversation_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
        if !direct_message_allowed(relationship.as_deref()) { return Err(AppError::Forbidden); }
    }

    // Idempotent retry: the same client-generated UUID must return the already
    // stored message instead of inserting a duplicate.
    if let Some(client_id) = input.client_id {
        if let Some(row) = sqlx::query("SELECT m.id, m.conversation_id, (m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)) AS visible FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 WHERE m.sender_id=$1 AND m.client_id=$2")
            .bind(user_id).bind(client_id).fetch_optional(&state.db).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency lookup failed"); AppError::Internal })?
        {
            let existing_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
            let existing_conversation: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
            if existing_conversation != input.conversation_id { return Err(AppError::BadRequest); }
            if !row.try_get::<bool, _>("visible").map_err(|_| AppError::Internal)? { return Err(AppError::Conflict); }
            let message = fetch_message(&state.db, existing_id).await?;
            return Ok((StatusCode::OK, Json(message)));
        }
    }

    if let Some(reply_id) = input.reply_to_message_id {
        let reply_is_valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND cm.user_id=$3 AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at))"
        )
        .bind(reply_id).bind(input.conversation_id).bind(user_id)
        .fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
        if !reply_is_valid { return Err(AppError::BadRequest); }
    }

    let id = Uuid::new_v4();
    let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error = %e, "message transaction begin failed"); AppError::Internal })?;
    // A clear-for-both and an in-flight message must order unambiguously.
    sqlx::query("SELECT id FROM conversations WHERE id=$1 FOR UPDATE")
        .bind(input.conversation_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;

    if let Some(client_id) = input.client_id {
        // Serialize concurrent retries of the same client id on a transaction
        // scoped advisory lock, then check again inside the transaction.
        let lock_key = format!("message-send:{user_id}:{client_id}");
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(&lock_key).execute(&mut *tx).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency lock failed"); AppError::Internal })?;
        if let Some(row) = sqlx::query("SELECT m.id, m.conversation_id, (m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)) AS visible FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 WHERE m.sender_id=$1 AND m.client_id=$2")
            .bind(user_id).bind(client_id).fetch_optional(&mut *tx).await
            .map_err(|e| { tracing::error!(error = %e, "message idempotency recheck failed"); AppError::Internal })?
        {
            let existing_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
            let existing_conversation: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
            if existing_conversation != input.conversation_id { return Err(AppError::BadRequest); }
            if !row.try_get::<bool, _>("visible").map_err(|_| AppError::Internal)? { return Err(AppError::Conflict); }
            tx.rollback().await.ok();
            let message = fetch_message(&state.db, existing_id).await?;
            return Ok((StatusCode::OK, Json(message)));
        }
    }

    if let Some(reply_id)=input.reply_to_message_id {
        let reply_is_valid: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND cm.user_id=$3 AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at))")
            .bind(reply_id).bind(input.conversation_id).bind(user_id).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
        if !reply_is_valid { return Err(AppError::BadRequest); }
    }
    sqlx::query(
        "INSERT INTO messages (id, conversation_id, sender_id, content, reply_to_message_id, client_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())"
    )
    .bind(id).bind(input.conversation_id).bind(user_id).bind(content).bind(input.reply_to_message_id).bind(input.client_id)
    .execute(&mut *tx).await.map_err(|e| { tracing::error!(error = %e, "message insert failed"); AppError::Internal })?;

    // A genuinely new committed message restores a hidden conversation for
    // both members; idempotent retries above never execute this update.
    sqlx::query("UPDATE conversation_members SET hidden_at=NULL WHERE conversation_id=$1 AND hidden_at IS NOT NULL")
        .bind(input.conversation_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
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
        let active = state.has_active_dialog(recipient_id, input.conversation_id).await;
        let _ = state.message_events.send(crate::state::MessageEvent {
            recipient_id,
            conversation_id: input.conversation_id,
            message: message.clone(),
            event: "message.created",
            notify: !active && message.sender_id != recipient_id,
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
    if content.is_empty() || content.chars().count() > 10_000 || content.starts_with("ocp061:") { return Err(AppError::BadRequest); }
    let row = sqlx::query(
        "UPDATE messages SET content=$1, edited_at=now() WHERE id=$2 AND sender_id=$3 AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=messages.id) \
         RETURNING conversation_id"
    ).bind(content).bind(message_id).bind(user_id).fetch_optional(&state.db).await
      .map_err(|e| { tracing::error!(error=%e, "message edit failed"); AppError::Internal })?
      .ok_or(AppError::BadRequest)?;
    let conversation_id: Uuid = row.try_get("conversation_id").map_err(|_| AppError::Internal)?;
    let message = fetch_message(&state.db, message_id).await?;
    let members = sqlx::query_scalar::<_, Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1")
        .bind(conversation_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let recipients: Vec<Uuid> = if fanout_to_self(&headers) { members } else { members.into_iter().filter(|id| *id != user_id).collect() };
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.updated", notify: false }); }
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
    for recipient_id in recipients { let _ = state.message_events.send(crate::state::MessageEvent { recipient_id, conversation_id, message: message.clone(), event: "message.deleted", notify: false }); }
    Ok(Json(message))
}

/// Only a server-generated UUID storage key maps to a file inside storage_dir;
/// anything else (path separators, relative segments) is rejected.
pub(crate) fn attachment_storage_path(storage_dir: &std::path::Path, storage_key: &str) -> Option<std::path::PathBuf> {
    let id = Uuid::parse_str(storage_key).ok()?;
    Some(storage_dir.join(id.to_string()))
}

#[cfg(test)]
mod tests {
    use super::{attachment_storage_path, direct_message_allowed, fanout_to_self, SendMessageRequest};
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
    fn existing_direct_chats_remain_writable_unless_explicitly_blocked() {
        assert!(direct_message_allowed(None));
        assert!(direct_message_allowed(Some("pending")));
        assert!(direct_message_allowed(Some("accepted")));
        assert!(!direct_message_allowed(Some("blocked")));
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
