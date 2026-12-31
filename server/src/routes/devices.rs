use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, state::AppState};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ring::signature::{UnparsedPublicKey, ED25519};

use super::messages::authenticated_user;

pub const DEVICE_ID_HEADER: &str = "x-opencord-device-id";
pub const DEVICE_NAME_HEADER: &str = "x-opencord-device-name";
pub const DEVICE_PLATFORM_HEADER: &str = "x-opencord-device-platform";

pub(crate) fn header_device_key(headers: &HeaderMap) -> Option<Uuid> {
    headers.get(DEVICE_ID_HEADER).and_then(|value| value.to_str().ok()).and_then(|value| Uuid::parse_str(value.trim()).ok())
}

pub(crate) fn header_device_name(headers: &HeaderMap) -> String {
    let raw = headers.get(DEVICE_NAME_HEADER).and_then(|value| value.to_str().ok()).unwrap_or("Unknown device");
    let cleaned: String = raw.chars().filter(|ch| !ch.is_control()).take(80).collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() { "Unknown device".to_string() } else { cleaned.to_string() }
}

pub(crate) fn header_device_platform(headers: &HeaderMap) -> String {
    match headers.get(DEVICE_PLATFORM_HEADER).and_then(|value| value.to_str().ok()).map(|value| value.trim().to_ascii_lowercase()).as_deref() {
        Some("android") => "android".to_string(),
        Some("windows") => "windows".to_string(),
        _ => "unknown".to_string(),
    }
}

/// A device public key is a raw 32-byte Ed25519 public key, base64-encoded.
pub(crate) fn header_device_public_key(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get("x-opencord-device-public-key")?.to_str().ok()?.trim();
    let bytes = B64.decode(raw).ok()?;
    if bytes.len() != 32 { return None; }
    Some(B64.encode(bytes))
}

/// Fresh password-authenticated login only. A legitimate key reset revokes
/// old sessions and prekeys atomically before binding the replacement key.
pub(crate) async fn register_login_device(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user_id: Uuid, headers: &HeaderMap) -> Result<Option<Uuid>, AppError> {
    let Some(key) = header_device_key(headers) else { return Ok(None); };
    let name = header_device_name(headers);
    let platform = header_device_platform(headers);
    let public_key = header_device_public_key(headers);
    // Installed clients preserve device.json when clearing the local signing key.
    // After fresh password verification, accept that key reset without leaving
    // sessions, stale prekeys or pending history transfers tied to the old key.
    let existing = sqlx::query("SELECT id, public_key FROM devices WHERE user_id=$1 AND device_key=$2 FOR UPDATE")
        .bind(user_id).bind(key).fetch_optional(&mut **tx).await.map_err(|_| AppError::Internal)?;
    if let Some(existing) = existing {
        let id: Uuid = existing.try_get("id").map_err(|_| AppError::Internal)?;
        let old: Option<String> = existing.try_get("public_key").map_err(|_| AppError::Internal)?;
        if let (Some(old), Some(new)) = (old.as_ref(), public_key.as_ref()) {
            if old != new {
                sqlx::query("DELETE FROM presence_connections WHERE session_id IN (SELECT id FROM sessions WHERE device_id=$1)")
                    .bind(id).execute(&mut **tx).await.map_err(|_| AppError::Internal)?;
                sqlx::query("UPDATE sessions SET revoked_at=now() WHERE device_id=$1 AND revoked_at IS NULL")
                    .bind(id).execute(&mut **tx).await.map_err(|_| AppError::Internal)?;
                sqlx::query("DELETE FROM device_one_time_prekeys WHERE device_id=$1")
                    .bind(id).execute(&mut **tx).await.map_err(|_| AppError::Internal)?;
                sqlx::query("UPDATE device_history_transfers SET revoked_at=now(), ciphertext=NULL WHERE (source_device_id=$1 OR target_device_id=$1 OR claimed_by_device_id=$1) AND revoked_at IS NULL AND completed_at IS NULL")
                    .bind(id).execute(&mut **tx).await.map_err(|_| AppError::Internal)?;
                sqlx::query("UPDATE devices SET public_key=$2, public_key_updated_at=now(), x25519_identity_public=NULL, signed_prekey_public=NULL, signed_prekey_signature=NULL, signed_prekey_created_at=NULL WHERE id=$1")
                    .bind(id).bind(new).execute(&mut **tx).await.map_err(|_| AppError::Internal)?;
            }
        }
    }
    let row = sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO devices (id,user_id,device_key,name,platform,public_key,public_key_updated_at) VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $6 IS NULL THEN NULL ELSE now() END) \
         ON CONFLICT (user_id,device_key) DO UPDATE SET name=EXCLUDED.name,platform=EXCLUDED.platform,last_seen_at=now(),revoked_at=NULL, \
         public_key=COALESCE(devices.public_key,EXCLUDED.public_key), \
         public_key_updated_at=CASE WHEN devices.public_key IS NULL AND EXCLUDED.public_key IS NOT NULL THEN now() ELSE devices.public_key_updated_at END \
         WHERE devices.public_key IS NULL OR EXCLUDED.public_key IS NULL OR devices.public_key=EXCLUDED.public_key RETURNING id"
    ).bind(Uuid::new_v4()).bind(user_id).bind(key).bind(&name).bind(&platform).bind(public_key).fetch_optional(&mut **tx).await.map_err(|_| AppError::Internal)?;
    row.map(Some).ok_or(AppError::Forbidden)
}

/// Device-sensitive requests must match the device bound to the bearer session.
/// Legacy sessions lacking a bound device may use account APIs, but need fresh
/// password login before publishing prekeys or transferring device history.
pub(crate) async fn authenticated_device_key(state: &AppState, headers: &HeaderMap, user_id: Uuid) -> Result<Uuid, AppError> {
    let key=header_device_key(headers).ok_or(AppError::BadRequest)?;
    let (owner,session)=super::messages::authenticated_session(state,headers).await?;
    if owner!=user_id { return Err(AppError::Unauthorized); }
    let registered: Option<Option<String>>=sqlx::query_scalar("SELECT d.public_key FROM sessions s JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id WHERE s.id=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND d.device_key=$2 AND d.revoked_at IS NULL")
        .bind(session).bind(key).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    let Some(registered)=registered else { return Err(AppError::Unauthorized); };
    if headers.contains_key("x-opencord-device-public-key") && header_device_public_key(headers)!=registered { return Err(AppError::Unauthorized); }
    Ok(key)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDto {
    pub id: Uuid,
    pub name: String,
    pub platform: String,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub current: bool,
    pub public_key: Option<String>,
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<axum::Json<Vec<DeviceDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let current_key = authenticated_device_key(&state,&headers,user_id).await.ok();
    let rows = sqlx::query(
        "SELECT id, device_key, name, platform, created_at, last_seen_at, revoked_at, public_key FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC"
    ).bind(user_id).fetch_all(&state.db).await.map_err(|e| { tracing::error!(error = %e, "device list failed"); AppError::Internal })?;
    let devices = rows.into_iter().map(|row| {
        let key: Uuid = row.try_get("device_key").map_err(|_| AppError::Internal)?;
        Ok(DeviceDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
            platform: row.try_get("platform").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
            last_seen_at: row.try_get("last_seen_at").map_err(|_| AppError::Internal)?,
            revoked_at: row.try_get("revoked_at").map_err(|_| AppError::Internal)?,
            current: current_key == Some(key),
            public_key: row.try_get("public_key").map_err(|_| AppError::Internal)?,
        })
    }).collect::<Result<Vec<_>, AppError>>()?;
    Ok(axum::Json(devices))
}

pub async fn revoke(
    State(state): State<AppState>,
    Path(device_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    sqlx::query("SELECT id FROM users WHERE id=$1 FOR UPDATE").bind(user_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let revoked: Option<Uuid> = sqlx::query_scalar(
        "UPDATE devices SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id"
    ).bind(device_id).bind(user_id).fetch_optional(&mut *tx).await.map_err(|e| { tracing::error!(error = %e, "device revoke failed"); AppError::Internal })?;
    if revoked.is_none() { return Err(AppError::NotFound); }
    sqlx::query("DELETE FROM presence_connections WHERE session_id IN (SELECT id FROM sessions WHERE device_id=$1)")
        .bind(device_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    sqlx::query("UPDATE sessions SET revoked_at=now() WHERE device_id=$1 AND revoked_at IS NULL")
        .bind(device_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    tx.commit().await.map_err(|_| AppError::Internal)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneTimePrekeyInput { pub key_id: i32, pub public_key: String }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrekeyPublishInput {
    pub signed_prekey_public: String,
    pub signed_prekey_signature: String,
    #[serde(default)]
    pub identity_key_public: Option<String>,
    pub one_time_prekeys: Vec<OneTimePrekeyInput>,
}

fn raw_32(value: &str) -> Option<Vec<u8>> {
    let bytes = B64.decode(value.trim()).ok()?;
    if bytes.len() == 32 { Some(bytes) } else { None }
}

fn raw_64(value: &str) -> Option<Vec<u8>> {
    let bytes = B64.decode(value.trim()).ok()?;
    if bytes.len() == 64 { Some(bytes) } else { None }
}

pub async fn publish_prekeys(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::Json(input): axum::Json<PrekeyPublishInput>,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let key = authenticated_device_key(&state,&headers,user_id).await?;
    let row = sqlx::query("SELECT id, public_key FROM devices WHERE user_id=$1 AND device_key=$2 AND revoked_at IS NULL")
        .bind(user_id).bind(key).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::BadRequest)?;
    let device_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
    let public_key: String = row.try_get::<Option<String>, _>("public_key").map_err(|_| AppError::Internal)?.ok_or(AppError::BadRequest)?;
    if input.one_time_prekeys.len() > 100 { return Err(AppError::BadRequest); }
    let identity_key = raw_32(&public_key).ok_or(AppError::BadRequest)?;
    raw_32(&input.signed_prekey_public).ok_or(AppError::BadRequest)?;
    if let Some(ref identity) = input.identity_key_public { raw_32(identity).ok_or(AppError::BadRequest)?; }
    let signature = raw_64(&input.signed_prekey_signature).ok_or(AppError::BadRequest)?;
    let signed = format!("opencord-prekey-v1|{key}|{}", input.signed_prekey_public);
    UnparsedPublicKey::new(&ED25519, &identity_key).verify(signed.as_bytes(), &signature).map_err(|_| AppError::BadRequest)?;
    let mut seen = std::collections::HashSet::new();
    for otp in &input.one_time_prekeys {
        if !seen.insert(otp.key_id) || raw_32(&otp.public_key).is_none() { return Err(AppError::BadRequest); }
    }
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    sqlx::query("UPDATE devices SET signed_prekey_public=$1, signed_prekey_signature=$2, signed_prekey_created_at=now(), x25519_identity_public=COALESCE($3, x25519_identity_public) WHERE id=$4")
        .bind(&input.signed_prekey_public).bind(&input.signed_prekey_signature).bind(&input.identity_key_public).bind(device_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    sqlx::query("DELETE FROM device_one_time_prekeys WHERE device_id=$1").bind(device_id).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    for otp in &input.one_time_prekeys {
        sqlx::query("INSERT INTO device_one_time_prekeys (device_id, key_id, public_key) VALUES ($1,$2,$3)")
            .bind(device_id).bind(otp.key_id).bind(&otp.public_key).execute(&mut *tx).await.map_err(|_| AppError::Internal)?;
    }
    tx.commit().await.map_err(|_| AppError::Internal)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrekeyBundleDto {
    pub device_id: Uuid,
    pub device_key: Uuid,
    pub user_id: Uuid,
    pub public_key: String,
    pub identity_key_public: String,
    pub signed_prekey_public: String,
    pub signed_prekey_signature: String,
    pub signed_prekey_created_at: Option<DateTime<Utc>>,
    pub one_time_prekey: Option<OneTimePrekeyOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OneTimePrekeyOutput { pub key_id: i32, pub public_key: String }

async fn load_prekey_bundle(state: &AppState, requester_id: Uuid, device_id: Uuid) -> Result<PrekeyBundleDto, AppError> {
    let row = sqlx::query(
        "SELECT d.user_id, d.device_key, d.public_key, d.x25519_identity_public, d.signed_prekey_public, d.signed_prekey_signature, d.signed_prekey_created_at \
         FROM devices d WHERE d.id=$1 AND d.revoked_at IS NULL AND EXISTS ( \
           SELECT 1 FROM conversation_members a JOIN conversation_members b ON a.conversation_id=b.conversation_id \
           WHERE a.user_id=$2 AND b.user_id=d.user_id)"
    ).bind(device_id).bind(requester_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?;
    let owner_id: Uuid = row.try_get("user_id").map_err(|_| AppError::Internal)?;
    let device_key: Uuid = row.try_get("device_key").map_err(|_| AppError::Internal)?;
    let public_key: Option<String> = row.try_get("public_key").map_err(|_| AppError::Internal)?;
    let identity_key_public: Option<String> = row.try_get("x25519_identity_public").map_err(|_| AppError::Internal)?;
    let signed_public: Option<String> = row.try_get("signed_prekey_public").map_err(|_| AppError::Internal)?;
    let signed_signature: Option<String> = row.try_get("signed_prekey_signature").map_err(|_| AppError::Internal)?;
    let created_at: Option<DateTime<Utc>> = row.try_get("signed_prekey_created_at").map_err(|_| AppError::Internal)?;
    let (Some(public_key), Some(identity_key_public), Some(signed_prekey_public), Some(signed_prekey_signature)) = (public_key, identity_key_public, signed_public, signed_signature) else { return Err(AppError::NotFound); };
    let mut tx = state.db.begin().await.map_err(|_| AppError::Internal)?;
    let otp = sqlx::query(
        "UPDATE device_one_time_prekeys SET used_at=now() WHERE device_id=$1 AND used_at IS NULL AND key_id=( \
           SELECT key_id FROM device_one_time_prekeys WHERE device_id=$1 AND used_at IS NULL ORDER BY key_id LIMIT 1 \
         ) RETURNING key_id, public_key"
    ).bind(device_id).fetch_optional(&mut *tx).await.map_err(|_| AppError::Internal)?;
    let one_time_prekey = match otp {
        Some(otp) => Some(OneTimePrekeyOutput { key_id: otp.try_get("key_id").map_err(|_| AppError::Internal)?, public_key: otp.try_get("public_key").map_err(|_| AppError::Internal)? }),
        None => None,
    };
    tx.commit().await.map_err(|_| AppError::Internal)?;
    Ok(PrekeyBundleDto {
        device_id, device_key, user_id: owner_id, public_key, identity_key_public, signed_prekey_public, signed_prekey_signature, signed_prekey_created_at: created_at, one_time_prekey,
    })
}

pub async fn prekey_bundle(
    State(state): State<AppState>,
    Path(device_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<axum::Json<PrekeyBundleDto>, AppError> {
    let requester_id = authenticated_user(&state, &headers).await?;
    Ok(axum::Json(load_prekey_bundle(&state, requester_id, device_id).await?))
}

/// Returns a bundle of the peer device with prekeys in this conversation.
pub async fn conversation_prekey_bundle(
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<axum::Json<PrekeyBundleDto>, AppError> {
    let requester_id = authenticated_user(&state, &headers).await?;
    let device_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT d.id FROM devices d JOIN conversation_members m ON m.user_id=d.user_id \
         WHERE m.conversation_id=$1 AND d.user_id<>$2 AND d.revoked_at IS NULL \
         AND EXISTS (SELECT 1 FROM conversation_members own WHERE own.conversation_id=$1 AND own.user_id=$2) \
         AND d.public_key IS NOT NULL AND d.x25519_identity_public IS NOT NULL AND d.signed_prekey_public IS NOT NULL \
         ORDER BY d.last_seen_at DESC LIMIT 1"
    ).bind(conversation_id).bind(requester_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?;
    let device_id = device_id.ok_or(AppError::NotFound)?;
    Ok(axum::Json(load_prekey_bundle(&state, requester_id, device_id).await?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationIdentityDto {
    pub user_id: Uuid,
    pub device_id: Uuid,
    pub device_key: Uuid,
    pub public_key: String,
    pub identity_key_public: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrekeyStatusDto { pub available_otp: i64 }

pub async fn prekey_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<axum::Json<PrekeyStatusDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let key = authenticated_device_key(&state,&headers,user_id).await?;
    let available_otp: i64 = sqlx::query_scalar(
        "SELECT COUNT(o.key_id) FROM devices d LEFT JOIN device_one_time_prekeys o \
         ON o.device_id=d.id AND o.used_at IS NULL \
         WHERE d.user_id=$1 AND d.device_key=$2 AND d.revoked_at IS NULL"
    ).bind(user_id).bind(key).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    Ok(axum::Json(PrekeyStatusDto { available_otp }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDeviceDto {
    pub user_id: Uuid,
    pub device_id: Uuid,
    pub device_key: Uuid,
    pub public_key: String,
    pub identity_key_public: String,
    pub own: bool,
    pub last_seen_at: DateTime<Utc>,
}

/// Lists every active device (with E2EE keys) of all members of a conversation
/// so clients can fan a message envelope out to each device. No OTP is consumed.
/// Peer devices come first (most recently active first), own devices after.
pub async fn conversation_roster(
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<axum::Json<Vec<ConversationDeviceDto>>, AppError> {
    let requester_id = authenticated_user(&state, &headers).await?;
    let member: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2)"
    ).bind(conversation_id).bind(requester_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if !member { return Err(AppError::Unauthorized); }
    let rows = sqlx::query(
        "SELECT d.user_id, d.id, d.device_key, d.public_key, d.x25519_identity_public, d.last_seen_at \
         FROM devices d JOIN conversation_members m ON m.user_id=d.user_id \
         WHERE m.conversation_id=$1 AND d.revoked_at IS NULL \
         AND d.public_key IS NOT NULL AND d.x25519_identity_public IS NOT NULL AND d.signed_prekey_public IS NOT NULL \
         ORDER BY (d.user_id=$2) ASC, d.last_seen_at DESC LIMIT 32"
    ).bind(conversation_id).bind(requester_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let mut devices = Vec::with_capacity(rows.len());
    for row in rows {
        let user_id: Uuid = row.try_get("user_id").map_err(|_| AppError::Internal)?;
        devices.push(ConversationDeviceDto {
            user_id,
            device_id: row.try_get("id").map_err(|_| AppError::Internal)?,
            device_key: row.try_get("device_key").map_err(|_| AppError::Internal)?,
            public_key: row.try_get("public_key").map_err(|_| AppError::Internal)?,
            identity_key_public: row.try_get("x25519_identity_public").map_err(|_| AppError::Internal)?,
            own: user_id == requester_id,
            last_seen_at: row.try_get("last_seen_at").map_err(|_| AppError::Internal)?,
        });
    }
    Ok(axum::Json(devices))
}

/// Peer identity keys for manual safety-number verification; no OTP is consumed.
pub async fn conversation_identity(
    State(state): State<AppState>,
    Path(conversation_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<axum::Json<ConversationIdentityDto>, AppError> {
    let requester_id = authenticated_user(&state, &headers).await?;
    let row = sqlx::query(
        "SELECT d.user_id, d.id, d.device_key, d.public_key, d.x25519_identity_public \
         FROM devices d JOIN conversation_members m ON m.user_id=d.user_id \
         WHERE m.conversation_id=$1 AND d.user_id<>$2 AND d.revoked_at IS NULL \
         AND EXISTS (SELECT 1 FROM conversation_members own WHERE own.conversation_id=$1 AND own.user_id=$2) \
         AND d.public_key IS NOT NULL AND d.x25519_identity_public IS NOT NULL \
         ORDER BY d.last_seen_at DESC LIMIT 1"
    ).bind(conversation_id).bind(requester_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?;
    Ok(axum::Json(ConversationIdentityDto {
        user_id: row.try_get("user_id").map_err(|_| AppError::Internal)?,
        device_id: row.try_get("id").map_err(|_| AppError::Internal)?,
        device_key: row.try_get("device_key").map_err(|_| AppError::Internal)?,
        public_key: row.try_get("public_key").map_err(|_| AppError::Internal)?,
        identity_key_public: row.try_get("x25519_identity_public").map_err(|_| AppError::Internal)?,
    }))
}

#[cfg(test)]
mod tests {
    use super::{header_device_key, header_device_name, B64};
    use base64::Engine;
    use axum::http::{HeaderMap, HeaderValue};
    use uuid::Uuid;

    #[test]
    fn device_headers_are_validated_and_sanitized() {
        let mut headers = HeaderMap::new();
        assert!(header_device_key(&headers).is_none());
        let key = Uuid::new_v4();
        headers.insert("x-opencord-device-id", HeaderValue::from_str(&key.to_string()).unwrap());
        assert_eq!(header_device_key(&headers), Some(key));
        headers.insert("x-opencord-device-id", HeaderValue::from_static("not-a-uuid"));
        assert!(header_device_key(&headers).is_none());
        assert_eq!(header_device_name(&HeaderMap::new()), "Unknown device");
        assert_eq!(super::header_device_platform(&HeaderMap::new()), "unknown");
        let mut platform_headers = HeaderMap::new();
        platform_headers.insert("x-opencord-device-platform", HeaderValue::from_static("android"));
        assert_eq!(super::header_device_platform(&platform_headers), "android");
        headers.insert("x-opencord-device-name", HeaderValue::from_str(&format!("  Desk {}  ", "x".repeat(100))).unwrap());
        let name = header_device_name(&headers);
        assert!(name.chars().count() <= 80);
        assert!(name.starts_with("Desk"));
        let mut key_headers = HeaderMap::new();
        assert!(super::header_device_public_key(&key_headers).is_none());
        key_headers.insert("x-opencord-device-public-key", HeaderValue::from_static("not-base64"));
        assert!(super::header_device_public_key(&key_headers).is_none());
        let valid = B64.encode([7u8; 32]);
        key_headers.insert("x-opencord-device-public-key", HeaderValue::from_str(&valid).unwrap());
        assert_eq!(super::header_device_public_key(&key_headers), Some(valid));
    }
}
