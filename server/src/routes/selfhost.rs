//! Self-host controls: registration mode (open | invite | closed), one-time
//! bootstrap token for the first administrator, and admin-issued registration
//! invites. No default administrator password ever exists.

use axum::{extract::State, http::HeaderMap, Json};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::error::AppError;
use crate::routes::guilds::{random_token, sha256_hex};
use crate::state::AppState;

pub fn registration_mode() -> String {
    match std::env::var("OPENCORD_REGISTRATION_MODE")
        .ok()
        .map(|v| v.trim().to_ascii_lowercase())
        .filter(|v| matches!(v.as_str(), "open" | "invite" | "closed"))
    {
        Some(mode) => mode,
        None => "open".to_string(),
    }
}

/// One-time bootstrap token from the environment. When set and no users exist
/// yet, the first registration must present it and becomes an administrator.
pub fn bootstrap_token() -> Option<String> {
    let direct = std::env::var("OPENCORD_BOOTSTRAP_TOKEN")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    if direct.is_some() {
        return direct;
    }
    let path = std::env::var("OPENCORD_BOOTSTRAP_TOKEN_FILE").ok()?;
    std::fs::read_to_string(path.trim())
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub registration_mode: String,
    pub bootstrap_required: bool,
    pub invite_required: bool,
    pub has_users: bool,
}

pub async fn server_info(State(state): State<AppState>) -> Result<Json<ServerInfo>, AppError> {
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&state.db)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "server info query failed");
            AppError::Internal
        })?;
    let mode = registration_mode();
    let has_token = bootstrap_token().is_some();
    Ok(Json(ServerInfo {
        bootstrap_required: users == 0 && has_token,
        invite_required: mode == "invite",
        registration_mode: mode,
        has_users: users > 0,
    }))
}

pub(crate) async fn require_admin(db: &sqlx::PgPool, user_id: Uuid) -> Result<(), AppError> {
    let is_admin: bool = sqlx::query_scalar("SELECT is_admin FROM users WHERE id=$1")
        .bind(user_id)
        .fetch_optional(db)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "admin lookup failed");
            AppError::Internal
        })?
        .ok_or(AppError::Unauthorized)?;
    if !is_admin {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRegistrationInviteInput {
    #[serde(default)]
    pub max_uses: Option<i32>,
    #[serde(default)]
    pub expires_in_seconds: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrationInviteResponse {
    pub code: String,
    pub expires_at: Option<DateTime<Utc>>,
    pub max_uses: i32,
}

pub async fn create_registration_invite(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Option<Json<CreateRegistrationInviteInput>>,
) -> Result<Json<RegistrationInviteResponse>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    require_admin(&state.db, user_id).await?;
    let input = body
        .map(|Json(v)| v)
        .unwrap_or(CreateRegistrationInviteInput { max_uses: None, expires_in_seconds: None });
    let max_uses = input.max_uses.unwrap_or(1);
    if !(1..=1000).contains(&max_uses) {
        return Err(AppError::BadRequest);
    }
    let ttl = input.expires_in_seconds.unwrap_or(7 * 24 * 3600);
    if !(300..=90 * 24 * 3600).contains(&ttl) {
        return Err(AppError::BadRequest);
    }
    let code = random_token(24);
    let code_hash = sha256_hex(code.as_bytes());
    let expires_at: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO registration_invites (id, code_hash, created_by, expires_at, max_uses) VALUES ($1,$2,$3, now() + make_interval(secs => $4), $5) RETURNING expires_at",
    )
    .bind(Uuid::new_v4())
    .bind(&code_hash)
    .bind(user_id)
    .bind(ttl as f64)
    .bind(max_uses)
    .fetch_one(&state.db)
    .await
    .map_err(|e| {
        tracing::error!(error = %e, "registration invite insert failed");
        AppError::Internal
    })?;
    Ok(Json(RegistrationInviteResponse { code, expires_at: Some(expires_at), max_uses }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrationInviteDto {
    pub id: Uuid,
    pub max_uses: i32,
    pub uses: i32,
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

pub async fn list_registration_invites(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RegistrationInviteDto>>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    require_admin(&state.db, user_id).await?;
    let rows = sqlx::query(
        "SELECT id, max_uses, uses, expires_at, created_at FROM registration_invites ORDER BY created_at DESC LIMIT 200",
    )
    .fetch_all(&state.db)
    .await
    .map_err(|e| {
        tracing::error!(error = %e, "registration invite list failed");
        AppError::Internal
    })?;
    let mut out = Vec::with_capacity(rows.len());
    for row in &rows {
        out.push(RegistrationInviteDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            max_uses: row.try_get("max_uses").map_err(|_| AppError::Internal)?,
            uses: row.try_get("uses").map_err(|_| AppError::Internal)?,
            expires_at: row.try_get("expires_at").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
        });
    }
    Ok(Json(out))
}
