use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use sha1::Sha1;
use std::{env, time::{SystemTime, UNIX_EPOCH}};
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
const ALLOWED: &[&str] = &["invite", "accept", "reject", "end", "offer", "answer", "ice", "sticker", "remote_request", "remote_consent", "remote_stop", "remote_input"];
    if !ALLOWED.contains(&input.signal_type.as_str()) || input.target_user_id == sender_id {
        return Err(AppError::BadRequest);
    }
    let payload_size = serde_json::to_vec(&input.payload).map_err(|_| AppError::BadRequest)?.len();
    if payload_size > 64 * 1024 { return Err(AppError::PayloadTooLarge); }
    if input.signal_type == "sticker" && !state.sticker_limiter.try_acquire(&sender_id.to_string()) {
        return Err(AppError::TooManyRequests);
    }
    if input.signal_type == "remote_input" && !state.remote_input_limiter.try_acquire(&sender_id.to_string()) {
        return Err(AppError::TooManyRequests);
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
    let secret = env::var("TURN_SHARED_SECRET").unwrap_or_default();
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
