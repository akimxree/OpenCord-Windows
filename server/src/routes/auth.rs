use axum::{body::Body, extract::{Path, State}, http::{header::{AUTHORIZATION, CONTENT_TYPE}, HeaderMap, HeaderValue, StatusCode}, response::IntoResponse, Json};
use rand::RngCore;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::{auth::{generate_session_token, hash_password, hash_session_token, verify_password}, error::AppError, state::AppState};

const SESSION_DAYS: i64 = 30;

#[derive(Deserialize)]
pub struct LoginRequest { pub username: String, pub password: String }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDto { pub id: Uuid, pub username: String, pub display_name: String, pub status: String, pub bio: String, pub show_bio: bool, pub show_avatar: bool, pub show_banner: bool, pub show_last_seen: bool, pub is_admin: bool }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicProfileDto { pub id: Uuid, pub username: String, pub display_name: String, pub status: String, pub bio: String, pub last_seen_at: Option<chrono::DateTime<chrono::Utc>> }
#[derive(Serialize)]
pub struct LoginResponse { pub token: String, pub expires_at: String, pub user: UserDto }

fn bearer(headers: &HeaderMap) -> Result<&str, AppError> {
    let value = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()).ok_or(AppError::Unauthorized)?;
    value.strip_prefix("Bearer ").filter(|v| !v.is_empty()).ok_or(AppError::Unauthorized)
}

/// Run memory-hard password work off the async runtime. A cancelled HTTP request
/// cannot release the owned permit while the blocking work is still running.
async fn password_work<T:Send+'static>(state:&AppState,work:impl FnOnce()->Result<T,AppError>+Send+'static)->Result<T,AppError>{
    let permit=state.password_cpu.clone().try_acquire_owned().map_err(|_|AppError::RateLimited(2))?;
    tokio::task::spawn_blocking(move||{let _permit=permit;work()}).await.map_err(|_|AppError::Internal)?
}

pub async fn login(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<LoginRequest>) -> Result<Json<LoginResponse>, AppError> {
    if input.username.trim().is_empty() || input.password.is_empty() || input.username.len() > 64 || input.password.len() > 1024 { return Err(AppError::BadRequest); }
    let limiter_key = input.username.trim().to_lowercase();
    if !state.login_limiter.try_acquire(&limiter_key) {
        tracing::warn!("login rate limit reached for a username");
        return Err(AppError::RateLimited(state.login_limiter.retry_after_seconds(&limiter_key)));
    }
    let row = sqlx::query("SELECT id, username, display_name, bio, show_bio, show_avatar, show_banner, show_last_seen, is_admin, password_hash, status_preference AS status FROM users WHERE lower(username) = lower($1)")
        .bind(input.username.trim()).fetch_optional(&state.db).await.map_err(|e| { tracing::error!(error = %e, "login query failed"); AppError::Internal })?;
    let Some(row) = row else { return Err(AppError::Unauthorized); };
    let password_hash: String = row.try_get("password_hash").map_err(|_| AppError::Internal)?;
    let candidate=input.password;let checked_hash=password_hash.clone();
    if !password_work(&state,move||Ok(verify_password(&candidate,&checked_hash))).await? {return Err(AppError::Unauthorized);}

    let user_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
    // Serialize password recovery/change, fresh login and device revocation.
    // The verified hash may have changed while Argon2 was running.
    let mut tx=state.db.begin().await.map_err(|_| AppError::Internal)?;
    let current: Option<String>=sqlx::query_scalar("SELECT password_hash FROM users WHERE id=$1 FOR UPDATE")
        .bind(user_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if current.as_deref()!=Some(password_hash.as_str()) { return Err(AppError::Unauthorized); }
    let device_row_id=super::devices::register_login_device(&mut tx,user_id,&headers).await?;

    let token = generate_session_token();
    let token_hash = hash_session_token(&token);
    let session_id = Uuid::new_v4();
    let expires_at: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("INSERT INTO sessions (id, user_id, token_hash, expires_at, device_id) VALUES ($1, $2, $3, now() + make_interval(days => $4), $5) RETURNING expires_at")
        .bind(session_id).bind(user_id).bind(token_hash).bind(SESSION_DAYS as i32).bind(device_row_id)
        .fetch_one(&mut *tx).await.map_err(|e| { tracing::error!(error = %e, "session creation failed"); AppError::Internal })?;
    tx.commit().await.map_err(|_| AppError::Internal)?;
    let user = UserDto { id: row.try_get("id").map_err(|_| AppError::Internal)?, username: row.try_get("username").map_err(|_| AppError::Internal)?, display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?, status: row.try_get("status").map_err(|_| AppError::Internal)?, bio: row.try_get("bio").map_err(|_| AppError::Internal)?, show_bio: row.try_get("show_bio").map_err(|_| AppError::Internal)?, show_avatar: row.try_get("show_avatar").map_err(|_| AppError::Internal)?, show_banner: row.try_get("show_banner").map_err(|_| AppError::Internal)?, show_last_seen: row.try_get("show_last_seen").map_err(|_| AppError::Internal)?, is_admin: row.try_get("is_admin").map_err(|_| AppError::Internal)? };
    state.login_limiter.reset(&limiter_key);
    Ok(Json(LoginResponse { token, expires_at: expires_at.to_rfc3339(), user }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest { pub username: String, pub password: String, pub display_name: String, #[serde(default)] pub invite_code: Option<String>, #[serde(default)] pub bootstrap_token: Option<String> }

fn valid_registration_username(value: &str) -> bool {
    (3..=32).contains(&value.len()) && value.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && value.bytes().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, b'_' | b'.' | b'-'))
}

fn valid_registration_password(value: &str) -> bool {
    (12..=128).contains(&value.len()) && value.bytes().all(|ch| ch.is_ascii_graphic() || ch == b' ')
}

pub async fn register(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<RegisterRequest>) -> Result<Json<LoginResponse>, AppError> {
    if !state.registration_limiter.try_acquire("registration:global") { return Err(AppError::RateLimited(state.registration_limiter.retry_after_seconds("registration:global"))); }
    let username = input.username.trim().to_string();
    let display_name = input.display_name.trim().to_string();
    if !valid_registration_username(&username) {
        return Err(AppError::BadRequest);
    }
    if display_name.is_empty() || display_name.chars().count() > 64 || display_name.chars().any(|ch| ch.is_control()) { return Err(AppError::BadRequest); }
    if !valid_registration_password(&input.password) { return Err(AppError::BadRequest); }
    let password=input.password.clone();let hashed=password_work(&state,move||hash_password(&password).map_err(|_|AppError::Internal)).await?;
    let user_id = Uuid::new_v4();
    let mode = super::selfhost::registration_mode();
    let bootstrap_env = super::selfhost::bootstrap_token();
    let mut tx = state.db.begin().await.map_err(|e| { tracing::error!(error = %e, "registration tx begin failed"); AppError::Internal })?;
    // Serialize first-user and invite decisions so a one-time token or invite
    // cannot be redeemed twice by concurrent registrations.
    sqlx::query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE").execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let user_count: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE lower(username)=lower($1))").bind(&username).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if exists { return Err(AppError::BadRequest); }
    let mut make_admin = false;
    let mut invite_id: Option<Uuid> = None;
    if user_count == 0 && bootstrap_env.is_some() {
        // One-time setup token: the first account becomes administrator.
        let expected = bootstrap_env.clone().unwrap_or_default();
        let provided = input.bootstrap_token.as_deref().unwrap_or("");
        if !super::guilds::constant_time_eq(expected.as_bytes(), provided.as_bytes()) {
            return Err(AppError::Forbidden);
        }
        make_admin = true;
    } else {
        match mode.as_str() {
            "closed" => return Err(AppError::Forbidden),
            "invite" => {
                let code = input.invite_code.as_deref().map(str::trim).unwrap_or("");
                if code.is_empty() { return Err(AppError::Forbidden); }
                let code_hash = super::guilds::sha256_hex(code.as_bytes());
                let row = sqlx::query("SELECT id, expires_at, max_uses, uses FROM registration_invites WHERE code_hash=$1 FOR UPDATE")
                    .bind(&code_hash).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?
                    .ok_or(AppError::Forbidden)?;
                let id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
                let expires_at: Option<chrono::DateTime<chrono::Utc>> = row.try_get("expires_at").map_err(|_| AppError::Internal)?;
                let max_uses: i32 = row.try_get("max_uses").map_err(|_| AppError::Internal)?;
                let uses: i32 = row.try_get("uses").map_err(|_| AppError::Internal)?;
                if uses >= max_uses || expires_at.map(|value| value <= chrono::Utc::now()).unwrap_or(false) {
                    return Err(AppError::Forbidden);
                }
                invite_id = Some(id);
            }
            _ => {}
        }
    }
    sqlx::query("INSERT INTO users (id, username, display_name, password_hash, is_admin) VALUES ($1,$2,$3,$4,$5)")
        .bind(user_id).bind(&username).bind(&display_name).bind(&hashed).bind(make_admin)
        .execute(&mut *tx).await.map_err(|_| AppError::BadRequest)?;
    if let Some(id) = invite_id {
        sqlx::query("UPDATE registration_invites SET uses=uses+1 WHERE id=$1").bind(id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    if make_admin {
        sqlx::query("INSERT INTO server_meta (key, value) VALUES ('bootstrap_completed', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()")
            .bind(user_id.to_string()).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
        tracing::info!(%user_id, "first administrator created via bootstrap token");
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    login(State(state), headers, Json(LoginRequest { username, password: input.password })).await
}
pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<UserDto>, AppError> {
    let token_hash = hash_session_token(bearer(&headers)?);
    let row = sqlx::query("SELECT u.id, u.username, u.display_name, u.bio, u.show_bio, u.show_avatar, u.show_banner, u.show_last_seen, u.is_admin, u.status_preference AS status FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()")
        .bind(&token_hash).fetch_optional(&state.db).await.map_err(|e| { tracing::error!(error = %e, "session lookup failed"); AppError::Internal })?
        .ok_or(AppError::Unauthorized)?;
    let user_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
    if headers.contains_key(super::devices::DEVICE_ID_HEADER) {
        let key=super::devices::authenticated_device_key(&state,&headers,user_id).await?;
        let name=super::devices::header_device_name(&headers);
        let platform=super::devices::header_device_platform(&headers);
        sqlx::query("UPDATE devices SET name=$1,platform=$2,last_seen_at=now() WHERE device_key=$3 AND user_id=$4 AND revoked_at IS NULL")
            .bind(name).bind(platform).bind(key).bind(user_id).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    }
    Ok(Json(UserDto { id: row.try_get("id").map_err(|_| AppError::Internal)?, username: row.try_get("username").map_err(|_| AppError::Internal)?, display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?, status: row.try_get("status").map_err(|_| AppError::Internal)?, bio: row.try_get("bio").map_err(|_| AppError::Internal)?, show_bio: row.try_get("show_bio").map_err(|_| AppError::Internal)?, show_avatar: row.try_get("show_avatar").map_err(|_| AppError::Internal)?, show_banner: row.try_get("show_banner").map_err(|_| AppError::Internal)?, show_last_seen: row.try_get("show_last_seen").map_err(|_| AppError::Internal)?, is_admin: row.try_get("is_admin").map_err(|_| AppError::Internal)? }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileUpdate { #[serde(default)] pub display_name: Option<String>, #[serde(default)] pub bio: Option<String>, #[serde(default)] pub show_bio: Option<bool>, #[serde(default)] pub show_avatar: Option<bool>, #[serde(default)] pub show_banner: Option<bool>, #[serde(default)] pub show_last_seen: Option<bool> }

pub async fn update_profile(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<ProfileUpdate>) -> Result<Json<UserDto>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    if let Some(display_name) = input.display_name {
        let display_name = display_name.trim().to_string();
        if display_name.is_empty() || display_name.chars().count() > 64 || display_name.chars().any(|ch| ch.is_control()) { return Err(AppError::BadRequest); }
        sqlx::query("UPDATE users SET display_name=$1 WHERE id=$2").bind(&display_name).bind(user_id).execute(&state.db).await
            .map_err(|error| { tracing::error!(error = %error, "display name update failed"); AppError::Internal })?;
    }
    if let Some(bio) = input.bio {
        let bio = bio.trim().to_string();
        if bio.chars().count() > 500 || bio.chars().any(|ch| ch.is_control() && ch != '\n' && ch != '\t') { return Err(AppError::BadRequest); }
        sqlx::query("UPDATE users SET bio=$1 WHERE id=$2").bind(&bio).bind(user_id).execute(&state.db).await
            .map_err(|error| { tracing::error!(error = %error, "bio update failed"); AppError::Internal })?;
    }
    if input.show_bio.is_some() || input.show_avatar.is_some() || input.show_banner.is_some() || input.show_last_seen.is_some() {
        sqlx::query("UPDATE users SET show_bio=COALESCE($1,show_bio), show_avatar=COALESCE($2,show_avatar), show_banner=COALESCE($3,show_banner), show_last_seen=COALESCE($4,show_last_seen) WHERE id=$5")
            .bind(input.show_bio).bind(input.show_avatar).bind(input.show_banner).bind(input.show_last_seen).bind(user_id).execute(&state.db).await
            .map_err(|error| { tracing::error!(error = %error, "profile privacy update failed"); AppError::Internal })?;
    }
    let row = sqlx::query("SELECT id, username, display_name, bio, show_bio, show_avatar, show_banner, show_last_seen, is_admin, status_preference AS status FROM users WHERE id=$1").bind(user_id).fetch_one(&state.db).await
        .map_err(|error| { tracing::error!(error = %error, "profile reload failed"); AppError::Internal })?;
    Ok(Json(UserDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        username: row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: row.try_get("status").map_err(|_| AppError::Internal)?,
        bio: row.try_get("bio").map_err(|_| AppError::Internal)?,
        show_bio: row.try_get("show_bio").map_err(|_| AppError::Internal)?,
        show_avatar: row.try_get("show_avatar").map_err(|_| AppError::Internal)?,
        show_banner: row.try_get("show_banner").map_err(|_| AppError::Internal)?,
        show_last_seen: row.try_get("show_last_seen").map_err(|_| AppError::Internal)?, is_admin: row.try_get("is_admin").map_err(|_| AppError::Internal)?,
    }))
}

pub async fn profile_by_id(State(state): State<AppState>, Path(user_id): Path<Uuid>, headers: HeaderMap) -> Result<Json<PublicProfileDto>, AppError> {
    let _requester = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let row = sqlx::query("SELECT id, username, display_name, bio, show_bio, status, last_seen_at, show_last_seen, status_preference FROM users WHERE id=$1")
        .bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?;
    let show_bio: bool = row.try_get("show_bio").map_err(|_| AppError::Internal)?;
    let bio: String = if show_bio { row.try_get("bio").map_err(|_| AppError::Internal)? } else { String::new() };
    Ok(Json(PublicProfileDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        username: row.try_get("username").map_err(|_| AppError::Internal)?,
        display_name: row.try_get("display_name").map_err(|_| AppError::Internal)?,
        status: row.try_get("status").map_err(|_| AppError::Internal)?,
        bio,
        last_seen_at: super::presence::row_last_seen(&row).map_err(|_| AppError::Internal)?,
    }))
}

const MAX_AVATAR_BYTES: usize = 2 * 1024 * 1024;

fn avatar_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) { Some("image/png") }
    else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { Some("image/jpeg") }
    else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" { Some("image/webp") }
    else { None }
}

pub async fn upload_avatar(State(state): State<AppState>, headers: HeaderMap, body: Body) -> Result<StatusCode, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let bytes = axum::body::to_bytes(body, MAX_AVATAR_BYTES + 1).await.map_err(|_| AppError::BadRequest)?;
    if bytes.is_empty() || bytes.len() > MAX_AVATAR_BYTES || avatar_mime(&bytes).is_none() { return Err(AppError::BadRequest); }
    let dir = state.storage_dir.join("avatars");
    tokio::fs::create_dir_all(&dir).await.map_err(|_| AppError::Internal)?;
    let path = dir.join(user_id.to_string());
    let temp = dir.join(format!(".{user_id}.part"));
    tokio::fs::write(&temp, &bytes).await.map_err(|_| AppError::Internal)?;
    tokio::fs::rename(&temp, &path).await.map_err(|_| AppError::Internal)?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn get_avatar(State(state): State<AppState>, Path(user_id): Path<Uuid>, headers: HeaderMap) -> Result<impl IntoResponse, AppError> {
    let requester = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let show: Option<bool> = sqlx::query_scalar("SELECT show_avatar FROM users WHERE id=$1").bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    if show.is_none() || (show == Some(false) && requester != user_id) { return Err(AppError::NotFound); }
    let path = state.storage_dir.join("avatars").join(user_id.to_string());
    let bytes = match tokio::fs::read(&path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(AppError::NotFound),
        Err(_) => return Err(AppError::Internal),
    };
    let mime = avatar_mime(&bytes).ok_or(AppError::Internal)?;
    let mut response = bytes.into_response();
    response.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static(mime));
    Ok(response)
}

const MAX_BANNER_BYTES: usize = 4 * 1024 * 1024;

pub async fn upload_banner(State(state): State<AppState>, headers: HeaderMap, body: Body) -> Result<StatusCode, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let bytes = axum::body::to_bytes(body, MAX_BANNER_BYTES + 1).await.map_err(|_| AppError::BadRequest)?;
    if bytes.is_empty() || bytes.len() > MAX_BANNER_BYTES || avatar_mime(&bytes).is_none() { return Err(AppError::BadRequest); }
    let dir = state.storage_dir.join("banners");
    tokio::fs::create_dir_all(&dir).await.map_err(|_| AppError::Internal)?;
    let path = dir.join(user_id.to_string());
    let temp = dir.join(format!(".{user_id}.part"));
    tokio::fs::write(&temp, &bytes).await.map_err(|_| AppError::Internal)?;
    tokio::fs::rename(&temp, &path).await.map_err(|_| AppError::Internal)?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn get_banner(State(state): State<AppState>, Path(user_id): Path<Uuid>, headers: HeaderMap) -> Result<impl IntoResponse, AppError> {
    let requester = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let show: Option<bool> = sqlx::query_scalar("SELECT show_banner FROM users WHERE id=$1").bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    if show.is_none() || (show == Some(false) && requester != user_id) { return Err(AppError::NotFound); }
    let path = state.storage_dir.join("banners").join(user_id.to_string());
    let bytes = match tokio::fs::read(&path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(AppError::NotFound),
        Err(_) => return Err(AppError::Internal),
    };
    let mime = avatar_mime(&bytes).ok_or(AppError::Internal)?;
    let mut response = bytes.into_response();
    response.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static(mime));
    Ok(response)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordChange { pub current_password: String, pub new_password: String }

pub async fn change_password(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<PasswordChange>) -> Result<StatusCode, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let new_password = input.new_password;
    if input.current_password.len()>1024 || new_password.chars().count() < 8 || new_password.chars().count() > 128 { return Err(AppError::BadRequest); }
    let stored: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id=$1").bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    let Some(stored) = stored else { return Err(AppError::Unauthorized); };
    let limiter_key = format!("password:{user_id}");
    if !state.password_limiter.try_acquire(&limiter_key) { return Err(AppError::TooManyRequests); }
    let previous=input.current_password;let checked=stored.clone();
    let hashed=password_work(&state,move||{if !verify_password(&previous,&checked){return Err(AppError::Unauthorized);}if verify_password(&new_password,&checked){return Err(AppError::BadRequest);}hash_password(&new_password).map_err(|_|AppError::Internal)}).await?;
    let current_hash = hash_session_token(bearer(&headers)?);
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let locked_hash: Option<String>=sqlx::query_scalar("SELECT password_hash FROM users WHERE id=$1 FOR UPDATE").bind(user_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if locked_hash.as_deref()!=Some(stored.as_str()) { return Err(AppError::Unauthorized); }
    let active: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>now())").bind(user_id).bind(&current_hash).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if !active { return Err(AppError::Unauthorized); }
    sqlx::query("UPDATE users SET password_hash=$1 WHERE id=$2").bind(hashed).bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let revoked: Vec<Uuid> = sqlx::query_scalar("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND token_hash<>$2 RETURNING id")
        .bind(user_id).bind(&current_hash).fetch_all(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if !revoked.is_empty() {
        sqlx::query("DELETE FROM presence_connections WHERE session_id = ANY($1)").bind(&revoked).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    state.password_limiter.reset(&limiter_key);
    Ok(StatusCode::NO_CONTENT)
}

fn normalize_recovery_code(code: &str) -> String { code.trim().replace('-', "").to_uppercase() }

fn new_recovery_code() -> String {
    let mut bytes = [0u8; 9];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
    format!("{}-{}-{}", &raw[0..4], &raw[4..8], &raw[8..12])
}

pub async fn generate_recovery_codes(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = crate::routes::messages::authenticated_user(&state, &headers).await?;
    let limiter_key = format!("recovery_generate:{user_id}");
    if !state.password_limiter.try_acquire(&limiter_key) { return Err(AppError::TooManyRequests); }
    let codes: Vec<String> = (0..10).map(|_| new_recovery_code()).collect();
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    sqlx::query("SELECT id FROM users WHERE id=$1 FOR UPDATE").bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let token_hash=hash_session_token(bearer(&headers)?);
    let active: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>now())").bind(user_id).bind(token_hash).fetch_one(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if !active { return Err(AppError::Unauthorized); }
    sqlx::query("DELETE FROM recovery_codes WHERE user_id=$1").bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    for code in &codes {
        let hash = hash_session_token(&normalize_recovery_code(code));
        sqlx::query("INSERT INTO recovery_codes (id, user_id, code_hash) VALUES ($1,$2,$3)")
            .bind(Uuid::new_v4()).bind(user_id).bind(hash).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    Ok(Json(serde_json::json!({ "codes": codes })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverRequest { pub username: String, pub code: String, pub new_password: String }

pub async fn recover(State(state): State<AppState>, Json(input): Json<RecoverRequest>) -> Result<StatusCode, AppError> {
    let username = input.username.trim().to_string();
    if username.is_empty() || username.len()>64 || input.code.len()>128 || input.new_password.chars().count() < 12 || input.new_password.chars().count() > 128 { return Err(AppError::BadRequest); }
    let limiter_key = format!("recover:{}", username.to_lowercase());
    if !state.password_limiter.try_acquire(&limiter_key) { return Err(AppError::TooManyRequests); }
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let user_id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE lower(username)=lower($1) FOR UPDATE").bind(&username).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let Some(user_id) = user_id else { return Err(AppError::BadRequest); };
    let code_hash = hash_session_token(&normalize_recovery_code(&input.code));
    let code_id: Option<Uuid> = sqlx::query_scalar("UPDATE recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id")
        .bind(user_id).bind(&code_hash).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if code_id.is_none() { return Err(AppError::BadRequest); }
    let password=input.new_password;let hashed=password_work(&state,move||hash_password(&password).map_err(|_|AppError::Internal)).await?;
    sqlx::query("UPDATE users SET password_hash=$1 WHERE id=$2").bind(hashed).bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let revoked: Vec<Uuid> = sqlx::query_scalar("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL RETURNING id")
        .bind(user_id).fetch_all(&mut *tx).await.map_err(|_| AppError::Internal)?;
    if !revoked.is_empty() {
        sqlx::query("DELETE FROM presence_connections WHERE session_id = ANY($1)").bind(&revoked).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    state.password_limiter.reset(&limiter_key);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Result<StatusCode, AppError> {
    let token_hash = hash_session_token(bearer(&headers)?);
    let revoked = super::presence::revoke_session(&state, &token_hash)
        .await
        .map_err(|error| { tracing::error!(error = %error, "session revocation failed"); AppError::Internal })?;
    if !revoked { return Err(AppError::Unauthorized); }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod registration_validation_tests {
    use super::{valid_registration_username,valid_registration_password};
    #[test]
    fn username_is_lowercase_ascii_and_starts_with_letter() {
        for value in ["alice", "a_1.b-c", "abc"] { assert!(valid_registration_username(value)); }
        for value in ["Alice", "1alice", "_alice", "аlice", "ab", "a lice"] { assert!(!valid_registration_username(value)); }
    }
    #[test]
    fn password_accepts_printable_ascii_without_case_requirement() {
        for value in ["0123456789!?", "ABCDEF123456","abcd EF12345"] { assert!(valid_registration_password(value)); }
        for value in ["short","русскийpassword", "abcdefghijkl\n"] { assert!(!valid_registration_password(value)); }
    }
}
#[cfg(test)]
mod password_worker_tests {use super::*;#[tokio::test]
async fn cancelled_waiter_keeps_cpu_slot_until_blocking_work_finishes(){let pool=sqlx::postgres::PgPoolOptions::new().connect_lazy("postgres://synthetic:synthetic@127.0.0.1/synthetic").unwrap();let mut state=AppState::new(pool);state.password_cpu=std::sync::Arc::new(tokio::sync::Semaphore::new(1));let(started,wait_started)=tokio::sync::oneshot::channel();let(release,wait_release)=std::sync::mpsc::channel();let worker=state.clone();let task=tokio::spawn(async move{password_work(&worker,move||{started.send(()).unwrap();wait_release.recv().unwrap();Ok(7)}).await});wait_started.await.unwrap();task.abort();assert!(matches!(password_work(&state,||Ok(0)).await,Err(AppError::RateLimited(2))));release.send(()).unwrap();tokio::time::timeout(std::time::Duration::from_secs(2),async{loop{if state.password_cpu.available_permits()==1{break;}tokio::time::sleep(std::time::Duration::from_millis(5)).await;}}).await.unwrap();assert_eq!(password_work(&state,||Ok(9)).await.unwrap(),9);}}
