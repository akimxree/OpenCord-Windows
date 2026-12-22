use axum::{extract::State, http::StatusCode, Json};
use serde::Serialize;

use crate::state::AppState;

#[derive(Serialize)]
pub struct Health {
    status: &'static str,
    service: &'static str,
}

pub async fn health(State(state): State<AppState>) -> Json<Health> {
    Json(Health { status: "ok", service: state.service_name })
}

#[derive(Serialize)]
pub struct Readiness {
    status: &'static str,
    database: &'static str,
}

pub async fn readiness(State(state): State<AppState>) -> Result<Json<Readiness>, StatusCode> {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(&state.db)
        .await
        .map_err(|error| {
            tracing::error!(%error, "database readiness check failed");
            StatusCode::SERVICE_UNAVAILABLE
        })?;

    Ok(Json(Readiness { status: "ready", database: "connected" }))
}
