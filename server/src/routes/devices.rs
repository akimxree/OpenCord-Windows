use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, state::AppState};
use base64::{engine::general_purpose::STANDARD as B64, Engine};

use super::messages::authenticated_user;

pub const DEVICE_ID_HEADER: &str = "x-opencord-device-id";
pub const DEVICE_NAME_HEADER: &str = "x-opencord-device-name";

pub(crate) fn header_device_key(headers: &HeaderMap) -> Option<Uuid> {
    headers.get(DEVICE_ID_HEADER).and_then(|value| value.to_str().ok()).and_then(|value| Uuid::parse_str(value.trim()).ok())
}

pub(crate) fn header_device_name(headers: &HeaderMap) -> String {
    let raw = headers.get(DEVICE_NAME_HEADER).and_then(|value| value.to_str().ok()).unwrap_or("Windows PC");
    let cleaned: String = raw.chars().filter(|ch| !ch.is_control()).take(80).collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() { "Windows PC".to_string() } else { cleaned.to_string() }
}

/// A device public key is a raw 32-byte Ed25519 public key, base64-encoded.
pub(crate) fn header_device_public_key(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get("x-opencord-device-public-key")?.to_str().ok()?.trim();
    let bytes = B64.decode(raw).ok()?;
    if bytes.len() != 32 { return None; }
    Some(B64.encode(bytes))
}

/// Registers or updates the device identified by request headers for a user.
pub(crate) async fn upsert_current_device(state: &AppState, user_id: Uuid, headers: &HeaderMap) -> Result<Option<Uuid>, sqlx::Error> {
    let Some(key) = header_device_key(headers) else { return Ok(None); };
    let name = header_device_name(headers);
    let public_key = header_device_public_key(headers);
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO devices (id, user_id, device_key, name, public_key, public_key_updated_at) VALUES ($1,$2,$3,$4,$5,CASE WHEN $5 IS NULL THEN NULL ELSE now() END) \
         ON CONFLICT (user_id, device_key) DO UPDATE SET name=EXCLUDED.name, last_seen_at=now(), revoked_at=NULL, \
         public_key=COALESCE(EXCLUDED.public_key, devices.public_key), \
         public_key_updated_at=CASE WHEN EXCLUDED.public_key IS NOT NULL THEN now() ELSE devices.public_key_updated_at END RETURNING id"
    ).bind(Uuid::new_v4()).bind(user_id).bind(key).bind(&name).bind(public_key).fetch_one(&state.db).await.map(Some)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDto {
    pub id: Uuid,
    pub name: String,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub current: bool,
    pub public_key: Option<String>,
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<axum::Json<Vec<DeviceDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let current_key = header_device_key(&headers);
    let rows = sqlx::query(
        "SELECT id, device_key, name, created_at, last_seen_at, revoked_at, public_key FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC"
    ).bind(user_id).fetch_all(&state.db).await.map_err(|e| { tracing::error!(error = %e, "device list failed"); AppError::Internal })?;
    let devices = rows.into_iter().map(|row| {
        let key: Uuid = row.try_get("device_key").map_err(|_| AppError::Internal)?;
        Ok(DeviceDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            name: row.try_get("name").map_err(|_| AppError::Internal)?,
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
        assert_eq!(header_device_name(&HeaderMap::new()), "Windows PC");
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
