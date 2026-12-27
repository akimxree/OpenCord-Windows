use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use serde::Deserialize;
use sqlx::Row;
use uuid::Uuid;
use crate::{error::AppError, state::AppState};
use super::messages::authenticated_user;

#[derive(Deserialize)] #[serde(rename_all="camelCase")]
pub struct RegisterToken { token: String, platform: String, device_key: Option<String>, #[serde(default)] notify_messages: Option<bool> }

pub async fn register(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<RegisterToken>) -> Result<StatusCode, AppError> {
    let uid = authenticated_user(&state, &headers).await?;
    if input.token.trim().len() < 32 || input.token.len() > 4096 || !matches!(input.platform.as_str(), "android" | "windows") { return Err(AppError::BadRequest); }
    sqlx::query("INSERT INTO push_tokens(id,user_id,token,platform,device_key,notify_messages,updated_at) VALUES($1,$2,$3,$4,$5,COALESCE($6,true),now()) ON CONFLICT(token) DO UPDATE SET user_id=EXCLUDED.user_id,platform=EXCLUDED.platform,device_key=EXCLUDED.device_key,notify_messages=COALESCE($6,push_tokens.notify_messages),updated_at=now()")
        .bind(Uuid::new_v4()).bind(uid).bind(input.token.trim()).bind(input.platform).bind(input.device_key).bind(input.notify_messages)
        .execute(&state.db).await.map_err(|e| { tracing::error!(error=%e,"push token registration failed"); AppError::Internal })?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)] #[serde(rename_all="camelCase")] pub struct PushPreferences { pub notify_messages: bool }

pub async fn set_preferences(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<PushPreferences>) -> Result<StatusCode, AppError> {
    let uid = authenticated_user(&state, &headers).await?;
    let device_key = headers.get("x-opencord-device-id").and_then(|value| value.to_str().ok()).map(str::trim).filter(|value| !value.is_empty());
    if let Some(device_key) = device_key {
        sqlx::query("UPDATE push_tokens SET notify_messages=$3 WHERE user_id=$1 AND device_key=$2")
            .bind(uid).bind(device_key).bind(input.notify_messages).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    } else {
        sqlx::query("UPDATE push_tokens SET notify_messages=$2 WHERE user_id=$1")
            .bind(uid).bind(input.notify_messages).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Pure eligibility rule used by the FCM sender. Kept separate so suppression
/// can be regression-tested without contacting Google.
pub(crate) fn push_allowed(active_dialog: bool, busy: bool, notify_messages: bool) -> bool {
    !active_dialog && !busy && notify_messages
}

#[derive(Deserialize)] #[serde(rename_all="camelCase")] pub struct DeleteToken { token: String }
pub async fn unregister(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<DeleteToken>) -> Result<StatusCode, AppError> {
    let uid = authenticated_user(&state, &headers).await?;
    sqlx::query("DELETE FROM push_tokens WHERE user_id=$1 AND token=$2").bind(uid).bind(input.token).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Deserialize)] struct ServiceAccount { client_email:String, private_key:String, token_uri:String, project_id:String }
#[derive(serde::Serialize)] struct Claims<'a> { iss:&'a str, scope:&'static str, aud:&'a str, iat:usize, exp:usize }
#[derive(serde::Deserialize)] struct OAuthReply { access_token:String }

async fn access_token(sa:&ServiceAccount) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    let key = jsonwebtoken::EncodingKey::from_rsa_pem(sa.private_key.as_bytes())?;
    let now = chrono::Utc::now().timestamp() as usize;
    let jwt = jsonwebtoken::encode(&jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256), &Claims { iss:&sa.client_email, scope:"https://www.googleapis.com/auth/firebase.messaging", aud:&sa.token_uri, iat:now, exp:now+3600 }, &key)?;
    let client = reqwest::Client::new();
    let response:OAuthReply = client.post(&sa.token_uri).form(&[("grant_type","urn:ietf:params:oauth:grant-type:jwt-bearer"),("assertion",jwt.as_str())]).send().await?.error_for_status()?.json().await?;
    Ok(response.access_token)
}

pub async fn notify_new_message(state:&AppState, recipient:Uuid, conversation:Uuid, sender_name:&str) {
    let active = state.has_active_dialog(recipient, conversation).await;
    let busy = sqlx::query_scalar::<_, String>("SELECT status_preference FROM users WHERE id=$1")
        .bind(recipient).fetch_optional(&state.db).await.ok().flatten().as_deref() == Some("busy");
    if !push_allowed(active, busy, true) { return; }
    let path = match std::env::var("GOOGLE_APPLICATION_CREDENTIALS") {
        Ok(path) if !path.trim().is_empty() => path,
        _ => {
            tracing::warn!("FCM push skipped: GOOGLE_APPLICATION_CREDENTIALS is not configured");
            return;
        }
    };
    let raw = match tokio::fs::read_to_string(path).await { Ok(v)=>v, Err(e)=>{tracing::warn!(error=%e,"FCM credentials unavailable");return;} };
    let sa:ServiceAccount = match serde_json::from_str(&raw) { Ok(v)=>v, Err(e)=>{tracing::error!(error=%e,"invalid FCM service account");return;} };
    let rows = match sqlx::query("SELECT id,token FROM push_tokens WHERE user_id=$1 AND platform='android' AND notify_messages=TRUE").bind(recipient).fetch_all(&state.db).await { Ok(v)=>v, Err(e)=>{tracing::warn!(error=%e,"push token query failed");return;} };
    if rows.is_empty(){return;}
    let bearer = match access_token(&sa).await { Ok(v)=>v, Err(e)=>{tracing::error!(error=%e,"FCM OAuth failed");return;} };
    let client=reqwest::Client::new();
    for row in rows {
        let id:Uuid = match row.try_get("id"){Ok(v)=>v,Err(_)=>continue};
        let token:String=match row.try_get("token"){Ok(v)=>v,Err(_)=>continue};
        let title = "OpenCord";
        let notification_body = format!("Новое сообщение от {sender_name}");
        let body=serde_json::json!({"message":{"token":token,"notification":{"title":title,"body":notification_body},"data":{"title":title,"body":notification_body,"conversationId":conversation.to_string()},"android":{"priority":"high","notification":{"channel_id":"opencord_messages"}}}});
        let url=format!("https://fcm.googleapis.com/v1/projects/{}/messages:send",sa.project_id);
        match client.post(url).bearer_auth(&bearer).json(&body).send().await {
            Ok(resp) if resp.status().is_success()=>{let _=sqlx::query("UPDATE push_tokens SET last_used_at=now() WHERE id=$1").bind(id).execute(&state.db).await;},
            Ok(resp) => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if status.as_u16()==404 || status.as_u16()==410 || body.contains("UNREGISTERED") {
                    let _=sqlx::query("DELETE FROM push_tokens WHERE id=$1").bind(id).execute(&state.db).await;
                } else {
                    tracing::warn!(status=%status, response=%body, "FCM send failed");
                }
            }, Err(e)=>tracing::warn!(error=%e,"FCM request failed")
        }
    }
}


#[cfg(test)]
mod tests {
    use super::push_allowed;

    #[test]
    fn push_is_suppressed_for_active_dialog_busy_or_disabled_device() {
        assert!(push_allowed(false, false, true));
        assert!(!push_allowed(true, false, true));
        assert!(!push_allowed(false, true, true));
        assert!(!push_allowed(false, false, false));
    }
}
