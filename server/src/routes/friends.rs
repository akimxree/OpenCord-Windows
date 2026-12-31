use axum::{extract::{Path, Query, State}, http::{HeaderMap, StatusCode}, Json};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, routes::messages::authenticated_user, state::AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendUserDto {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub status: String,
}

#[derive(Serialize)]
pub struct FriendsOverviewDto {
    pub friends: Vec<FriendUserDto>,
    pub incoming: Vec<FriendUserDto>,
    pub outgoing: Vec<FriendUserDto>,
    pub blocked: Vec<FriendUserDto>,
}

#[derive(Deserialize)]
pub struct FriendRequest {
    #[serde(alias = "userId")]
    pub user_id: Uuid,
}

#[derive(Deserialize)]
pub struct SearchQuery { pub q: String }

fn ordered(left: Uuid, right: Uuid) -> (Uuid, Uuid) {
    if left < right { (left, right) } else { (right, left) }
}

fn map_user(row: &sqlx::postgres::PgRow) -> Result<FriendUserDto, AppError> {
    Ok(FriendUserDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        username: row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: row.try_get("status").map_err(|_| AppError::Internal)?,
    })
}

const OTHER_USER: &str = "CASE WHEN f.user_low=$1 THEN f.user_high ELSE f.user_low END";

pub async fn overview(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<FriendsOverviewDto>, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let friends_sql = format!(
        "SELECT u.id, u.username, u.display_name, u.status AS status \
         FROM friendships f JOIN users u ON u.id = {OTHER_USER} \
         WHERE (f.user_low=$1 OR f.user_high=$1) AND f.status='accepted' ORDER BY u.display_name"
    );
    let incoming_sql = format!(
        "SELECT u.id, u.username, u.display_name, u.status AS status \
         FROM friendships f JOIN users u ON u.id = {OTHER_USER} \
         WHERE (f.user_low=$1 OR f.user_high=$1) AND f.status='pending' AND f.requested_by<>$1 \
         ORDER BY f.updated_at DESC"
    );
    let outgoing_sql = format!(
        "SELECT u.id, u.username, u.display_name, u.status AS status \
         FROM friendships f JOIN users u ON u.id = {OTHER_USER} \
         WHERE (f.user_low=$1 OR f.user_high=$1) AND f.status='pending' AND f.requested_by=$1 \
         ORDER BY f.updated_at DESC"
    );
    let blocked_sql = format!(
        "SELECT u.id, u.username, u.display_name, u.status AS status \
         FROM friendships f JOIN users u ON u.id = {OTHER_USER} \
         WHERE (f.user_low=$1 OR f.user_high=$1) AND f.status='blocked' AND f.requested_by=$1 \
         ORDER BY u.display_name"
    );
    let friends = sqlx::query(&friends_sql).bind(me).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?
        .iter().map(map_user).collect::<Result<Vec<_>, _>>()?;
    let incoming = sqlx::query(&incoming_sql).bind(me).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?
        .iter().map(map_user).collect::<Result<Vec<_>, _>>()?;
    let outgoing = sqlx::query(&outgoing_sql).bind(me).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?
        .iter().map(map_user).collect::<Result<Vec<_>, _>>()?;
    let blocked = sqlx::query(&blocked_sql).bind(me).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?
        .iter().map(map_user).collect::<Result<Vec<_>, _>>()?;
    Ok(Json(FriendsOverviewDto { friends, incoming, outgoing, blocked }))
}

pub async fn search(State(state): State<AppState>, headers: HeaderMap, Query(query): Query<SearchQuery>) -> Result<Json<Vec<FriendUserDto>>, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let term = query.q.trim();
    if term.is_empty() { return Ok(Json(Vec::new())); }
    if term.chars().count() > 64 { return Err(AppError::BadRequest); }
    let pattern = format!("%{}%", term.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let rows = sqlx::query(
        "SELECT id, username, display_name, status AS status FROM users \
         WHERE id<>$1 AND (username ILIKE $2 ESCAPE '\\' OR display_name ILIKE $2 ESCAPE '\\') \
         AND NOT EXISTS(SELECT 1 FROM friendships f \
           WHERE f.user_low = CASE WHEN $1 < users.id THEN $1 ELSE users.id END \
           AND f.user_high = CASE WHEN $1 < users.id THEN users.id ELSE $1 END \
           AND f.status='blocked') \
         ORDER BY (lower(username)=lower($3)) DESC, username LIMIT 20"
    ).bind(me).bind(pattern).bind(term).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let users = rows.iter().map(map_user).collect::<Result<Vec<_>, _>>()?;
    Ok(Json(users))
}


/// Notifies both users over WebSocket that their friend graph changed.
fn notify_friend_change(state: &AppState, me: Uuid, other: Uuid, kind: &'static str) {
    let _ = state.friend_events.send(crate::state::FriendEvent { recipient_id: me, kind, from_user_id: other });
    let _ = state.friend_events.send(crate::state::FriendEvent { recipient_id: other, kind, from_user_id: me });
}

pub async fn request(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<FriendRequest>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    if input.user_id == me { return Err(AppError::BadRequest); }
    let limiter_key = format!("friend:{me}");
    if !state.friend_request_limiter.try_acquire(&limiter_key) { return Err(AppError::TooManyRequests); }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE id=$1)").bind(input.user_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if !exists { return Err(AppError::NotFound); }
    let (low, high) = ordered(me, input.user_id);
    let existing: Option<(String, Uuid)> = sqlx::query_as("SELECT status, requested_by FROM friendships WHERE user_low=$1 AND user_high=$2")
        .bind(low).bind(high).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    match existing {
        None => {
            sqlx::query("INSERT INTO friendships (user_low,user_high,requested_by,status) VALUES ($1,$2,$3,'pending')")
                .bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
            notify_friend_change(&state, me, input.user_id, "request");
            Ok(StatusCode::NO_CONTENT)
        }
        Some((status, _)) if status == "accepted" || status == "blocked" => Err(AppError::BadRequest),
        Some((_, requested_by)) if requested_by == me => Ok(StatusCode::NO_CONTENT),
        Some(_) => Err(AppError::BadRequest),
    }
}

pub async fn accept(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let (low, high) = ordered(me, other);
    let result = sqlx::query("UPDATE friendships SET status='accepted', updated_at=now() WHERE user_low=$1 AND user_high=$2 AND status='pending' AND requested_by<>$3")
        .bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    notify_friend_change(&state, me, other, "accepted");
    Ok(StatusCode::NO_CONTENT)
}

pub async fn decline(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let (low, high) = ordered(me, other);
    let result = sqlx::query("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='pending' AND requested_by<>$3")
        .bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    notify_friend_change(&state, me, other, "declined");
    Ok(StatusCode::NO_CONTENT)
}

pub async fn cancel(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let (low, high) = ordered(me, other);
    let result = sqlx::query("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='pending' AND requested_by=$3")
        .bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    notify_friend_change(&state, me, other, "cancelled");
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let (low, high) = ordered(me, other);
    let result = sqlx::query("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='accepted'")
        .bind(low).bind(high).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    notify_friend_change(&state, me, other, "removed");
    Ok(StatusCode::NO_CONTENT)
}

pub async fn block(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    if other == me { return Err(AppError::BadRequest); }
    let (low, high) = ordered(me, other);
    sqlx::query(
        "INSERT INTO friendships (user_low,user_high,requested_by,status) VALUES ($1,$2,$3,'blocked') \
         ON CONFLICT (user_low,user_high) DO UPDATE SET status='blocked', requested_by=$3, updated_at=now()"
    ).bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    notify_friend_change(&state, me, other, "blocked");
    Ok(StatusCode::NO_CONTENT)
}

pub async fn unblock(State(state): State<AppState>, headers: HeaderMap, Path(other): Path<Uuid>) -> Result<StatusCode, AppError> {
    let me = authenticated_user(&state, &headers).await?;
    let (low, high) = ordered(me, other);
    let result = sqlx::query("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='blocked' AND requested_by=$3")
        .bind(low).bind(high).bind(me).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    notify_friend_change(&state, me, other, "unblocked");
    Ok(StatusCode::NO_CONTENT)
}
