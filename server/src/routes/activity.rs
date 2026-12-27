use axum::{extract::State, http::{HeaderMap, StatusCode}, Json};
use serde::Deserialize;
use uuid::Uuid;
use std::time::Duration;
use crate::{error::AppError, state::AppState};
use super::messages::authenticated_session;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityInput {
    pub conversation_id: Option<Uuid>,
    pub active: bool,
}

/// Heartbeat for the currently visible/focused dialog. Entries expire after
/// 45 seconds, so a crashed or backgrounded client cannot suppress push forever.
pub async fn set(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ActivityInput>,
) -> Result<StatusCode, AppError> {
    let (user_id, session_id) = authenticated_session(&state, &headers).await?;
    let conversation = if input.active { input.conversation_id } else { None };
    state.set_active_dialog(user_id, session_id, conversation, Duration::from_secs(45)).await;
    Ok(StatusCode::NO_CONTENT)
}
