pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod rate_limit;
pub mod routes;
pub mod state;

use axum::{routing::{get, post}, Router};
use tower_http::trace::TraceLayer;
use state::AppState;

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/", get(routes::root::root))
        .route("/health", get(routes::health::health))
        .route("/health/ready", get(routes::health::readiness))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/register", post(routes::auth::register))
        .route("/auth/recovery-codes", post(routes::auth::generate_recovery_codes))
        .route("/auth/recover", post(routes::auth::recover))
        .route("/auth/me", get(routes::auth::me))
        .route("/auth/profile", axum::routing::patch(routes::auth::update_profile))
        .route("/users/{id}/profile", get(routes::auth::profile_by_id))
        .route("/users/{id}/avatar", get(routes::auth::get_avatar))
        .route("/users/search", get(routes::friends::search))
        .route("/friends", get(routes::friends::overview))
        .route("/friends/request", post(routes::friends::request))
        .route("/friends/{id}/accept", post(routes::friends::accept))
        .route("/friends/{id}/decline", post(routes::friends::decline))
        .route("/friends/{id}/cancel", post(routes::friends::cancel))
        .route("/friends/{id}/remove", post(routes::friends::remove))
        .route("/friends/{id}/block", post(routes::friends::block))
        .route("/friends/{id}/unblock", post(routes::friends::unblock))
        .route("/auth/avatar", post(routes::auth::upload_avatar))
        .route("/auth/banner", post(routes::auth::upload_banner))
        .route("/users/{id}/banner", get(routes::auth::get_banner))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/auth/password", post(routes::auth::change_password))
        .route("/push/token", post(routes::push::register).delete(routes::push::unregister))
        .route("/messages/direct", get(routes::messages::direct_conversation))
        .route("/messages/conversations/{id}", get(routes::messages::conversation_by_id))
        .route("/messages", get(routes::messages::history).post(routes::messages::send))
        .route("/messages/{id}", axum::routing::put(routes::messages::edit).delete(routes::messages::delete))
        .route("/messages/{id}/reactions", get(routes::message_actions::list_reactions).post(routes::message_actions::add_reaction).delete(routes::message_actions::remove_reaction))
        .route("/messages/{id}/receipts", get(routes::message_actions::list_receipts))
        .route("/messages/{id}/delivered", post(routes::message_actions::mark_delivered))
        .route("/messages/{id}/read", post(routes::message_actions::mark_read))
        .route("/attachments", get(routes::attachments::list).post(routes::attachments::upload))
        .route("/attachments/{id}", get(routes::attachments::download))
        .route("/presence", get(routes::presence::list).put(routes::presence::update))
        .route("/devices", get(routes::devices::list))
        .route("/devices/prekeys", post(routes::devices::publish_prekeys))
        .route("/devices/prekeys/status", get(routes::devices::prekey_status))
        .route("/devices/{id}/prekey-bundle", get(routes::devices::prekey_bundle))
        .route("/devices/conversation/{id}/bundle", get(routes::devices::conversation_prekey_bundle))
        .route("/devices/conversation/{id}/identity", get(routes::devices::conversation_identity))
        .route("/devices/conversation/{id}/roster", get(routes::devices::conversation_roster))
        .route("/devices/{id}", axum::routing::delete(routes::devices::revoke))
        .route("/calls/signal", post(routes::calls::signal))
        .route("/calls/ice-config", get(routes::calls::ice_config))
        .route("/calls/remote-audit", get(routes::calls::remote_audit))
        .route("/ws", get(routes::ws::connect))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

