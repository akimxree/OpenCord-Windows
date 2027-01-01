use axum::{
    extract::{ws::{Message, WebSocket, WebSocketUpgrade}, State},
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::Serialize;
use sqlx::Row;
use uuid::Uuid;
use std::time::Duration;
use tokio::time::Instant;

use crate::{auth::hash_session_token, state::AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IncomingEvent<'a> {
    event: &'static str,
    conversation_id: Uuid,
    message: &'a crate::routes::messages::MessageDto,
    notify: bool,
    active_elsewhere: bool,
}

fn extract_token(headers: &HeaderMap) -> Option<String> {
    headers.get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_owned)
        .filter(|v| !v.is_empty())
}

pub async fn connect(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    tracing::info!("WebSocket handshake request received");
    let Some(token) = extract_token(&headers) else {
        return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({"error":"unauthorized"}))).into_response();
    };
    let token_hash = hash_session_token(&token);
    let session = match sqlx::query(
        "SELECT id,user_id FROM sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()"
    ).bind(token_hash).fetch_optional(&state.db).await {
        Ok(Some(row)) => row,
        _ => return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({"error":"unauthorized"}))).into_response(),
    };
    let session_id: Uuid = match session.try_get("id") {
        Ok(id) => id,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let user_id: Uuid = match session.try_get("user_id") {
        Ok(id) => id,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    tracing::info!(%user_id, %session_id, "WebSocket authentication successful");
    // Clients only send control/heartbeat frames here; signaling and messages use HTTP.
    ws.max_message_size(64*1024).max_frame_size(64*1024).on_upgrade(move |socket| handle_socket(socket, state, user_id, session_id)).into_response()
}

// A revoked socket may still be alive until the next heartbeat; never deliver
// new user-addressed data in that gap.
async fn session_is_active(state:&AppState, session_id:Uuid)->bool {
    sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1 AND revoked_at IS NULL AND expires_at>now())")
        .bind(session_id).fetch_one(&state.db).await.unwrap_or(false)
}

/// Ordinary message revisions are authoritative at delivery time. A stale queued
/// ciphertext must never reappear after deletion, nor overwrite a newer edit.
async fn current_queued_message(state:&AppState,user:Uuid,session:Uuid,conversation:Uuid,mut message:crate::routes::messages::MessageDto)->Option<crate::routes::messages::MessageDto>{
    let row=sqlx::query("SELECT m.content,m.edited_at,m.deleted_at FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 JOIN sessions s ON s.id=$3 AND s.user_id=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() WHERE m.conversation_id=$1 AND m.id=$4 AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)")
        .bind(conversation).bind(user).bind(session).bind(message.id).fetch_optional(&state.db).await.ok()??;
    message.content=row.try_get("content").ok()?;message.edited_at=row.try_get("edited_at").ok()?;message.deleted_at=row.try_get("deleted_at").ok()?;
    if message.deleted_at.is_some(){message.reply_to_content=None;}
    Some(message)
}

async fn handle_socket(mut socket: WebSocket, state: AppState, user_id: Uuid, session_id: Uuid) {
    let connection_id = Uuid::new_v4();
    match super::presence::socket_connected(&state, user_id, session_id, connection_id).await {
        Ok(true) => {}
        Ok(false) => {
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
        Err(error) => {
            tracing::error!(%user_id, error = %error, "failed to register presence connection");
            let _ = socket.send(Message::Close(None)).await;
            return;
        }
    }

    let mut events = state.message_events.subscribe();
    let mut message_action_events = state.message_action_events.subscribe();
    let mut call_events = state.call_events.subscribe();
    let mut presence_events = state.presence_events.subscribe();
    let mut friend_events = state.friend_events.subscribe();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut last_pong = Instant::now();
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_pong.elapsed() > Duration::from_secs(70) {
                    tracing::debug!(%user_id, %session_id, "WebSocket heartbeat timed out");
                    break;
                }
                let session_active = sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1 AND revoked_at IS NULL AND expires_at>now())"
                )
                .bind(session_id)
                .fetch_one(&state.db)
                .await
                .unwrap_or(false);
                if !session_active {
                    tracing::debug!(%user_id, %session_id, "WebSocket session was revoked or expired");
                    break;
                }
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() { break; }
                    }
                    Some(Ok(Message::Pong(_))) => { last_pong = Instant::now(); }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                }
            }
            call_event = call_events.recv() => {
                match call_event {
                    Ok(event) if event.recipient_id == user_id => {
                        if !session_is_active(&state,session_id).await { break; }
                        let payload = serde_json::json!({
                            "event": "call.signal",
                            "callId": event.call_id,
                            "conversationId": event.conversation_id,
                            "fromUserId": event.from_user_id,
                            "signalType": event.signal_type,
                            "payload": event.payload,
                        });
                        let Ok(json) = serde_json::to_string(&payload) else { continue; };
                        if socket.send(Message::Text(json.into())).await.is_err() { break; }
                    }
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            presence = presence_events.recv() => {
                match presence {
                    Ok(event) if event.user_id != user_id => {
                        // Recheck the target's current preference under the same
                        // conversation visibility condition before delivering a queued event.
                        let privacy = sqlx::query_as::<_, (String, bool)>(
                            "SELECT u.status_preference,u.show_last_seen FROM users u WHERE u.id=$2 AND EXISTS (SELECT 1 FROM conversation_members mine JOIN conversation_members theirs ON theirs.conversation_id=mine.conversation_id WHERE mine.user_id=$1 AND theirs.user_id=$2)"
                        )
                        .bind(user_id)
                        .bind(event.user_id)
                        .fetch_optional(&state.db)
                        .await;
                        if let Ok(Some((preference, show_last_seen))) = privacy {
                            if !session_is_active(&state,session_id).await { break; }
                            let status = if preference == "offline" { "offline" } else { event.status.as_str() };
                            let last_seen_at = super::presence::visible_last_seen(show_last_seen, &preference, event.last_seen_at);
                            let payload = serde_json::json!({"event":"presence.updated","userId":event.user_id,"status":status,"lastSeenAt":last_seen_at});
                            if let Ok(json) = serde_json::to_string(&payload) {
                                if socket.send(Message::Text(json.into())).await.is_err() { break; }
                            }
                        }
                    }
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            friend_event = friend_events.recv() => {
                match friend_event {
                    Ok(event) if event.recipient_id == user_id => {
                        if !session_is_active(&state,session_id).await { break; }
                        let payload = serde_json::json!({
                            "event": "friends.changed",
                            "kind": event.kind,
                            "fromUserId": event.from_user_id,
                        });
                        if let Ok(json) = serde_json::to_string(&payload) {
                            if socket.send(Message::Text(json.into())).await.is_err() { break; }
                        }
                    }
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) if event.recipient_id == user_id => {
                        // A queued body may precede a clear, edit or deletion. Read the current
                        // authorized revision and active session in one query (not two round trips).
                        let Some(mut message)=current_queued_message(&state,user_id,session_id,event.conversation_id,event.message).await else {continue;};
                        let active_elsewhere = state.has_active_dialog(user_id, event.conversation_id).await;
                        if message.message_lifecycle.is_some() && super::message_lifecycle::hydrate(&state.db,std::slice::from_mut(&mut message)).await.is_err() {continue;}
                        let terminal=message.deleted_at.is_some();
                        let payload = IncomingEvent {
                            event: if terminal {"message.deleted"}else{event.event},
                            conversation_id: event.conversation_id,
                            message: &message,
                            notify: event.notify && !active_elsewhere && !terminal,
                            active_elsewhere,
                        };
                        let Ok(json) = serde_json::to_string(&payload) else { continue; };
                        if socket.send(Message::Text(json.into())).await.is_err() { break; }
                    }
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            action_event = message_action_events.recv() => {
                match action_event {
                    Ok(payload) if payload.get("recipientId").and_then(|v| v.as_str()).and_then(|v| Uuid::parse_str(v).ok()) == Some(user_id) => {
                        if !session_is_active(&state,session_id).await { break; }
                        // Preference changes contain no message id; the recipient filter
                        // above is sufficient. Queued reaction/receipt events must also
                        // re-check the currently visible, undeleted message.
                        if let Some(value) = payload.get("messageId") {
                            let Some(message_id) = value.as_str().and_then(|id| Uuid::parse_str(id).ok()) else { continue; };
                            let visible = sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=$1 AND cm.user_id=$2 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at))")
                                .bind(message_id).bind(user_id).fetch_one(&state.db).await.unwrap_or(false);
                            if !visible { continue; }
                        }
                        let Ok(json) = serde_json::to_string(&payload) else { continue; };
                        if socket.send(Message::Text(json.into())).await.is_err() { break; }
                    }
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }

    if let Err(error) = super::presence::socket_disconnected(&state, user_id, connection_id).await {
        tracing::error!(%user_id, error = %error, "failed to unregister presence connection");
    }
}

#[cfg(test)]
mod queued_revision_tests {use super::*;
#[sqlx::test(migrations="./migrations")]
#[ignore="requires disposable isolated PostgreSQL with CREATE DATABASE privilege"]
async fn queued_ordinary_revision_never_replays_deleted_or_edited_body(pool:sqlx::PgPool){
 let db:String=sqlx::query_scalar("SELECT current_database()").fetch_one(&pool).await.unwrap();assert!(db.starts_with("_sqlx_test_"));let a=Uuid::new_v4();let b=Uuid::new_v4();let conversation=Uuid::new_v4();let session=Uuid::new_v4();let message=Uuid::new_v4();
 for (id,name) in [(a,"queued_sender"),(b,"queued_recipient")]{sqlx::query("INSERT INTO users(id,username,display_name,password_hash,status_preference) VALUES($1,$2,$2,'synthetic-only','dnd')").bind(id).bind(name).execute(&pool).await.unwrap();}
 sqlx::query("INSERT INTO conversations(id,type) VALUES($1,'direct')").bind(conversation).execute(&pool).await.unwrap();sqlx::query("INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)").bind(conversation).bind(a).bind(b).execute(&pool).await.unwrap();sqlx::query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')").bind(session).bind(b).bind(crate::auth::hash_session_token("synthetic-queued-token")).execute(&pool).await.unwrap();sqlx::query("INSERT INTO messages(id,conversation_id,sender_id,content) VALUES($1,$2,$3,'OCMDE2:synthetic-old')").bind(message).bind(conversation).bind(a).execute(&pool).await.unwrap();
 let state=AppState::new(pool.clone());let old=crate::routes::messages::fetch_message(&pool,message).await.unwrap();sqlx::query("UPDATE messages SET content='OCMDE2:synthetic-new',edited_at=now() WHERE id=$1").bind(message).execute(&pool).await.unwrap();let current=current_queued_message(&state,b,session,conversation,old.clone()).await.unwrap();assert_eq!(current.content,"OCMDE2:synthetic-new");assert!(current.edited_at.is_some());
 sqlx::query("UPDATE messages SET content='synthetic-deleted',deleted_at=now() WHERE id=$1").bind(message).execute(&pool).await.unwrap();let terminal=current_queued_message(&state,b,session,conversation,old.clone()).await.unwrap();assert_eq!(terminal.content,"synthetic-deleted");assert!(terminal.deleted_at.is_some());assert!(terminal.reply_to_content.is_none());
 sqlx::query("UPDATE sessions SET revoked_at=now() WHERE id=$1").bind(session).execute(&pool).await.unwrap();assert!(current_queued_message(&state,b,session,conversation,old.clone()).await.is_none());sqlx::query("UPDATE sessions SET revoked_at=NULL WHERE id=$1").bind(session).execute(&pool).await.unwrap();sqlx::query("UPDATE conversation_members SET cleared_at=now() WHERE conversation_id=$1 AND user_id=$2").bind(conversation).bind(b).execute(&pool).await.unwrap();assert!(current_queued_message(&state,b,session,conversation,old).await.is_none());
}}
