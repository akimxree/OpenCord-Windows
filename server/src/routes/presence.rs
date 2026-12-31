use axum::{extract::State, http::{header::AUTHORIZATION, HeaderMap}, Json};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::{auth::hash_session_token, error::AppError, state::{AppState, PresenceEvent}};

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    headers.get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| !value.is_empty())
        .ok_or(AppError::Unauthorized)
}

async fn user_id(state: &AppState, headers: &HeaderMap) -> Result<Uuid, AppError> {
    let hash = hash_session_token(bearer(headers)?);
    sqlx::query_scalar(
        "SELECT user_id FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()"
    )
    .bind(hash)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| AppError::Internal)?
    .ok_or(AppError::Unauthorized)
}

#[derive(Deserialize)]
pub struct UpdatePresence {
    status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceDto {
    user_id: Uuid,
    status: String,
    last_seen_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// Account presence is public only when both the persistent profile toggle
/// and the current preference allow it. Actual offline status alone is not
/// Invisible: normal disconnected users retain their permitted last-seen.
pub(super) fn visible_last_seen(show_last_seen: bool, preference: &str, last_seen_at: Option<chrono::DateTime<chrono::Utc>>) -> Option<chrono::DateTime<chrono::Utc>> {
    if show_last_seen && preference != "offline" { last_seen_at } else { None }
}

pub(super) fn row_last_seen(row: &sqlx::postgres::PgRow) -> Result<Option<chrono::DateTime<chrono::Utc>>, sqlx::Error> {
    let show: bool = row.try_get("show_last_seen")?;
    let preference: String = row.try_get("status_preference")?;
    Ok(visible_last_seen(show, &preference, row.try_get("last_seen_at")?))
}
fn emit_presence(state: &AppState, user_id: Uuid, status: String, last_seen_at: Option<chrono::DateTime<chrono::Utc>>) {
    let _ = state.presence_events.send(PresenceEvent { user_id, status, last_seen_at });
}

/// Called once for every authenticated WebSocket connection. The database row
/// lock serializes simultaneous devices for the same account.
pub async fn socket_connected(state: &AppState, user_id: Uuid, session_id: Uuid, connection_id: Uuid) -> Result<bool, sqlx::Error> {
    let mut tx = state.db.begin().await?;
    let previous: Option<String> = sqlx::query_scalar("SELECT status FROM users WHERE id=$1 FOR UPDATE")
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(previous) = previous else {
        tx.rollback().await?;
        return Ok(false);
    };

    // Keep the lock order user -> session consistent with revoke_session.
    let active_session: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE"
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?;
    if active_session.is_none() {
        tx.rollback().await?;
        return Ok(false);
    }

    sqlx::query("INSERT INTO presence_connections (id, user_id, session_id) VALUES ($1, $2, $3)")
        .bind(connection_id)
        .bind(user_id)
        .bind(session_id)
        .execute(&mut *tx)
        .await?;

    let row = sqlx::query(
        "UPDATE users SET status = CASE WHEN status_preference='offline' THEN 'offline' ELSE status_preference END, updated_at=now() WHERE id=$1 RETURNING status,last_seen_at,show_last_seen,status_preference"
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    let status: String = row.try_get("status")?;
    let last_seen_at = row_last_seen(&row)?;
    tx.commit().await?;

    if previous != status {
        emit_presence(state, user_id, status, last_seen_at);
    }
    Ok(true)
}

/// A user becomes offline only after their final authenticated socket closes.
pub async fn socket_disconnected(state: &AppState, user_id: Uuid, connection_id: Uuid) -> Result<(), sqlx::Error> {
    let mut tx = state.db.begin().await?;
    let previous: Option<String> = sqlx::query_scalar("SELECT status FROM users WHERE id=$1 FOR UPDATE")
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(previous) = previous else {
        tx.rollback().await?;
        return Ok(());
    };

    let removed = sqlx::query("DELETE FROM presence_connections WHERE id=$1 AND user_id=$2")
        .bind(connection_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    // Revocation or server-side cleanup can remove a socket before its late
    // close callback arrives. It is not a new account disconnect and must not
    // rewrite last-seen after the user has left Invisible mode.
    if removed.rows_affected() == 0 {
        tx.commit().await?;
        return Ok(());
    }

    let remaining: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM presence_connections WHERE user_id=$1)")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await?;

    let row = if remaining {
        sqlx::query("SELECT status,last_seen_at,show_last_seen,status_preference FROM users WHERE id=$1")
            .bind(user_id).fetch_one(&mut *tx).await?
    } else {
        sqlx::query("UPDATE users SET status='offline', last_seen_at=CASE WHEN status_preference <> 'offline' THEN now() ELSE last_seen_at END, updated_at=now() WHERE id=$1 RETURNING status,last_seen_at,show_last_seen,status_preference")
            .bind(user_id).fetch_one(&mut *tx).await?
    };
    let status: String = row.try_get("status")?;
    let last_seen_at = row_last_seen(&row)?;
    tx.commit().await?;

    if previous != status {
        emit_presence(state, user_id, status, last_seen_at);
    }
    Ok(())
}

/// Revoke one device session and remove only the live sockets owned by it.
/// Other authenticated devices keep the account online.
pub async fn revoke_session(state: &AppState, token_hash: &str) -> Result<bool, sqlx::Error> {
    let mut tx = state.db.begin().await?;
    let session = sqlx::query(
        "SELECT id,user_id FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL"
    )
    .bind(token_hash)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(session) = session else {
        tx.rollback().await?;
        return Ok(false);
    };
    let session_id: Uuid = session.try_get("id")?;
    let uid: Uuid = session.try_get("user_id")?;

    let previous: Option<String> = sqlx::query_scalar("SELECT status FROM users WHERE id=$1 FOR UPDATE")
        .bind(uid)
        .fetch_optional(&mut *tx)
        .await?;
    let Some(previous) = previous else {
        tx.rollback().await?;
        return Ok(false);
    };

    // Re-check and lock the session after locking its user. This serializes
    // logout against a concurrent WebSocket registration without lock inversion.
    let active_session: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL FOR UPDATE"
    )
    .bind(session_id)
    .bind(uid)
    .fetch_optional(&mut *tx)
    .await?;
    if active_session.is_none() {
        tx.rollback().await?;
        return Ok(false);
    }

    sqlx::query("UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL")
        .bind(session_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM presence_connections WHERE session_id=$1")
        .bind(session_id)
        .execute(&mut *tx)
        .await?;

    let row = sqlx::query(
        "UPDATE users SET status=CASE WHEN status_preference='offline' THEN 'offline' WHEN EXISTS(SELECT 1 FROM presence_connections WHERE user_id=$1) THEN status_preference ELSE 'offline' END, last_seen_at=CASE WHEN status_preference<>'offline' AND NOT EXISTS(SELECT 1 FROM presence_connections WHERE user_id=$1) THEN now() ELSE last_seen_at END, updated_at=now() WHERE id=$1 RETURNING status,last_seen_at,show_last_seen,status_preference"
    )
    .bind(uid)
    .fetch_one(&mut *tx)
    .await?;
    let status: String = row.try_get("status")?;
    let last_seen_at = row_last_seen(&row)?;
    tx.commit().await?;

    if previous != status {
        emit_presence(state, uid, status, last_seen_at);
    }
    Ok(true)
}

pub async fn update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpdatePresence>,
) -> Result<Json<PresenceDto>, AppError> {
    let uid = user_id(&state, &headers).await?;
    let preference = match input.status.as_str() {
        "online" => "online",
        "busy" | "dnd" => "dnd",
        "offline" | "invisible" => "offline",
        "playing" => "playing",
        _ => return Err(AppError::BadRequest),
    };

    let row = sqlx::query(
        "UPDATE users SET status_preference=$2, status=CASE WHEN $2='offline' THEN 'offline' WHEN EXISTS(SELECT 1 FROM presence_connections WHERE user_id=$1) THEN $2 ELSE 'offline' END, last_seen_at=CASE WHEN $2='offline' AND status_preference<>'offline' AND status<>'offline' THEN now() WHEN status_preference='offline' OR $2='offline' THEN last_seen_at WHEN NOT EXISTS(SELECT 1 FROM presence_connections WHERE user_id=$1) THEN now() ELSE last_seen_at END, updated_at=now() WHERE id=$1 RETURNING id,status,last_seen_at,show_last_seen,status_preference"
    )
    .bind(uid)
    .bind(preference)
    .fetch_one(&state.db)
    .await
    .map_err(|_| AppError::Internal)?;

    let dto = PresenceDto {
        user_id: row.try_get("id").map_err(|_| AppError::Internal)?,
        status: row.try_get("status").map_err(|_| AppError::Internal)?,
        last_seen_at: row_last_seen(&row).map_err(|_| AppError::Internal)?,
    };
    emit_presence(&state, dto.user_id, dto.status.clone(), dto.last_seen_at.clone());
    Ok(Json(dto))
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<PresenceDto>>, AppError> {
    let uid = user_id(&state, &headers).await?;
    let rows = sqlx::query(
        "SELECT u.id,u.status,u.last_seen_at,u.show_last_seen,u.status_preference FROM users u WHERE u.id<>$1 AND EXISTS (SELECT 1 FROM conversation_members mine JOIN conversation_members theirs ON theirs.conversation_id=mine.conversation_id WHERE mine.user_id=$1 AND theirs.user_id=u.id) ORDER BY u.created_at"
    )
    .bind(uid)
    .fetch_all(&state.db)
    .await
    .map_err(|_| AppError::Internal)?;

    let values = rows.into_iter().map(|row| Ok(PresenceDto {
        user_id: row.try_get("id").map_err(|_| AppError::Internal)?,
        status: row.try_get("status").map_err(|_| AppError::Internal)?,
        last_seen_at: row_last_seen(&row).map_err(|_| AppError::Internal)?,
    })).collect::<Result<Vec<_>, AppError>>()?;
    Ok(Json(values))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invisible_masks_last_seen_without_modifying_profile_preference() {
        let last = chrono::DateTime::from_timestamp(1_700_000_000, 0).unwrap();
        for show in [false, true] {
            assert_eq!(visible_last_seen(show, "offline", Some(last)), None);
            for preference in ["online", "dnd", "playing"] {
                assert_eq!(visible_last_seen(show, preference, Some(last)), show.then_some(last));
                assert_eq!(visible_last_seen(show, preference, None), None);
            }
        }
        // Exiting Invisible returns to the original persistent toggle.
        assert_eq!(visible_last_seen(true, "online", Some(last)), Some(last));
        assert_eq!(visible_last_seen(false, "dnd", Some(last)), None);
    }
}
