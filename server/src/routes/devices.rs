use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, state::AppState};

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDto {
    pub id: Uuid,
    pub name: String,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub current: bool,
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<axum::Json<Vec<DeviceDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let current_key = header_device_key(&headers);
    let rows = sqlx::query(
        "SELECT id, device_key, name, created_at, last_seen_at, revoked_at FROM devices WHERE user_id=$1 ORDER BY last_seen_at DESC"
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
    use super::{header_device_key, header_device_name};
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
    }
}
