use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use sha1::Sha1;
use std::{env, time::{SystemTime, UNIX_EPOCH}};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, routes::messages::authenticated_user, state::{AppState, CallEvent}};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalRequest {
    pub call_id: Uuid,
    pub conversation_id: Uuid,
    pub target_user_id: Uuid,
    pub signal_type: String,
    pub payload: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalAccepted { accepted: bool, call_id: Uuid }

pub async fn signal(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<SignalRequest>,
) -> Result<(StatusCode, Json<SignalAccepted>), AppError> {
    let sender_id = authenticated_user(&state, &headers).await?;
const ALLOWED: &[&str] = &["invite", "accept", "reject", "end", "offer", "answer", "ice", "screen_state", "sticker", "remote_request", "remote_consent", "remote_stop", "remote_input", "remote_input_drop"];
    if !ALLOWED.contains(&input.signal_type.as_str()) || input.target_user_id == sender_id {
        return Err(AppError::BadRequest);
    }
    let payload_size = serde_json::to_vec(&input.payload).map_err(|_| AppError::BadRequest)?.len();
    if payload_size > 64 * 1024 { return Err(AppError::PayloadTooLarge); }
    if input.signal_type == "sticker" && !state.sticker_limiter.try_acquire(&sender_id.to_string()) {
        return Err(AppError::TooManyRequests);
    }
    if input.signal_type == "remote_input" {
        // One bucket per authenticated sender: keying by a client-supplied
        // call_id let a caller rotate the id to get a fresh budget every time
        // and grow the limiter map without bound. The budget is sized for a
        // paced input stream (the client sends at most one signal per 16 ms
        // and backs off on 429), so a long session does not run dry.
        if !state.remote_input_limiter.try_acquire(&sender_id.to_string()) {
            return Err(AppError::TooManyRequests);
        }
    }

    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM conversation_members a JOIN conversation_members b \
         ON b.conversation_id = a.conversation_id WHERE a.conversation_id = $1 \
         AND a.user_id = $2 AND b.user_id = $3)"
    )
    .bind(input.conversation_id).bind(sender_id).bind(input.target_user_id)
    .fetch_one(&state.db).await.map_err(|e| { tracing::error!(error = %e, "call membership check failed"); AppError::Internal })?;
    if !valid { return Err(AppError::Unauthorized); }
    let blocked: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM friendships WHERE status='blocked' \
         AND ((user_low=$1 AND user_high=$2) OR (user_low=$2 AND user_high=$1)))"
    ).bind(sender_id).bind(input.target_user_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    if blocked { return Err(AppError::BadRequest); }

    if input.signal_type.starts_with("remote_") {
        // Every remote-control signal is audited server-side, including each
        // remote_input command (only the action itself is stored; the signed
        // envelope is reduced to its payload, capped to keep rows small).
        let payload_text = match input.signal_type.as_str() {
            "remote_input" | "remote_input_drop" => {
                let compact = serde_json::to_string(&input.payload).unwrap_or_else(|_| "{}".to_string());
                if compact.len() > 512 { compact.chars().take(512).collect() } else { compact }
            }
            _ => serde_json::to_string(&input.payload).unwrap_or_else(|_| "{}".to_string()),
        };
        if let Err(error) = sqlx::query("INSERT INTO remote_audit_events (id,actor_id,peer_id,call_id,conversation_id,signal_type,payload) VALUES ($1,$2,$3,$4,$5,$6,$7)")
            .bind(Uuid::new_v4()).bind(sender_id).bind(input.target_user_id).bind(input.call_id).bind(input.conversation_id).bind(&input.signal_type).bind(payload_text)
            .execute(&state.db).await
        { tracing::error!(error = %error, "remote audit insert failed"); }
    }

    let _ = state.call_events.send(CallEvent {
        recipient_id: input.target_user_id,
        call_id: input.call_id,
        conversation_id: input.conversation_id,
        from_user_id: sender_id,
        signal_type: input.signal_type,
        payload: input.payload,
    });
    Ok((StatusCode::ACCEPTED, Json(SignalAccepted { accepted: true, call_id: input.call_id })))
}


#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IceConfigResponse {
    ice_servers: Vec<IceServer>,
    expires_at: u64,
    turn_configured: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IceServer {
    urls: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    credential: Option<String>,
}

/// Returns short-lived TURN REST credentials. The shared secret never leaves the server.
pub async fn ice_config(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<IceConfigResponse>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let stun_urls = env::var("STUN_URLS")
        .unwrap_or_else(|_| "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302".into());
    let mut ice_servers = Vec::new();
    let stun: Vec<String> = stun_urls.split(',').map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned).collect();
    if !stun.is_empty() {
        ice_servers.push(IceServer { urls: stun, username: None, credential: None });
    }

    let turn_urls: Vec<String> = env::var("TURN_URLS").unwrap_or_default()
        .split(',').map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned).collect();
    let mut secret = env::var("TURN_SHARED_SECRET").unwrap_or_default();
    if secret.is_empty() {
        // Self-host compose keeps the shared secret in a 0600 file.
        if let Ok(path) = env::var("TURN_SHARED_SECRET_FILE") {
            if !path.trim().is_empty() {
                if let Ok(text) = std::fs::read_to_string(path.trim()) {
                    secret = text.trim().to_string();
                }
            }
        }
    }
    if turn_urls.is_empty() || secret.is_empty() {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        return Ok(Json(IceConfigResponse { ice_servers, expires_at: now, turn_configured: false }));
    }
    if secret.len() < 32 {
        tracing::error!("TURN_SHARED_SECRET must contain at least 32 characters");
        return Err(AppError::Internal);
    }

    let ttl = env::var("TURN_CREDENTIAL_TTL_SECONDS").ok()
        .and_then(|v| v.parse::<u64>().ok()).unwrap_or(3600).clamp(300, 86400);
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let expires_at = now.saturating_add(ttl);
    // Coturn REST API username format: "<expiry-unix>:<user-id>".
    let username = format!("{expires_at}:{user_id}");
    let mut mac = Hmac::<Sha1>::new_from_slice(secret.as_bytes()).map_err(|_| AppError::Internal)?;
    mac.update(username.as_bytes());
    let credential = STANDARD.encode(mac.finalize().into_bytes());
    ice_servers.push(IceServer {
        urls: turn_urls,
        username: Some(username),
        credential: Some(credential),
    });

    Ok(Json(IceConfigResponse { ice_servers, expires_at, turn_configured: true }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAuditDto {
    id: Uuid,
    actor_id: Uuid,
    peer_id: Uuid,
    call_id: Uuid,
    conversation_id: Uuid,
    signal_type: String,
    payload: String,
    created_at: chrono::DateTime<chrono::Utc>,
}

pub async fn remote_audit(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<RemoteAuditDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let rows = sqlx::query("SELECT id,actor_id,peer_id,call_id,conversation_id,signal_type,payload,created_at FROM remote_audit_events WHERE actor_id=$1 OR peer_id=$1 ORDER BY created_at DESC LIMIT 100")
        .bind(user_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let events = rows.iter().map(|row| Ok(RemoteAuditDto {
        id: row.try_get("id").map_err(|_| AppError::Internal)?,
        actor_id: row.try_get("actor_id").map_err(|_| AppError::Internal)?,
        peer_id: row.try_get("peer_id").map_err(|_| AppError::Internal)?,
        call_id: row.try_get("call_id").map_err(|_| AppError::Internal)?,
        conversation_id: row.try_get("conversation_id").map_err(|_| AppError::Internal)?,
        signal_type: row.try_get("signal_type").map_err(|_| AppError::Internal)?,
        payload: row.try_get("payload").map_err(|_| AppError::Internal)?,
        created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
    })).collect::<Result<Vec<_>, AppError>>()?;
    Ok(Json(events))
}
