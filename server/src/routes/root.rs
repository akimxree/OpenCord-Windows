use axum::Json;
use serde::Serialize;
use crate::state::AppState;

#[derive(Serialize)]
pub struct ServiceInfo<'a> {
    pub name: &'a str,
    pub description: &'static str,
    pub version: &'a str,
    pub status: &'static str,
}

pub async fn root(axum::extract::State(state): axum::extract::State<AppState>) -> Json<ServiceInfo<'static>> {
    Json(ServiceInfo { name: state.service_name, description: "Private communication platform", version: state.version, status: "running" })
}
