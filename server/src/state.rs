use sqlx::PgPool;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;
use crate::rate_limit::RateLimiter;

#[derive(Clone)]
pub struct AppState {
    pub service_name: &'static str,
    pub version: &'static str,
    pub db: PgPool,
    pub storage_dir: PathBuf,
    pub message_events: broadcast::Sender<MessageEvent>,
    pub message_action_events: broadcast::Sender<serde_json::Value>,
    pub call_events: broadcast::Sender<CallEvent>,
    pub presence_events: broadcast::Sender<PresenceEvent>,
    /// Friend-graph changes: the recipient id is the user whose UI must refresh
    /// (both sides of a request/accept/block get their own event).
    pub friend_events: broadcast::Sender<FriendEvent>,
    pub login_limiter: Arc<RateLimiter>,
    pub upload_limiter: Arc<RateLimiter>,
    pub sticker_limiter: Arc<RateLimiter>,
    pub remote_input_limiter: Arc<RateLimiter>,
    pub password_limiter: Arc<RateLimiter>,
    pub friend_request_limiter: Arc<RateLimiter>,
    pub registration_limiter: Arc<RateLimiter>,
}

#[derive(Clone, Debug)]
pub struct CallEvent {
    pub recipient_id: uuid::Uuid,
    pub call_id: uuid::Uuid,
    pub conversation_id: uuid::Uuid,
    pub from_user_id: uuid::Uuid,
    pub signal_type: String,
    pub payload: serde_json::Value,
}

#[derive(Clone, Debug)]
pub struct PresenceEvent {
    pub user_id: uuid::Uuid,
    pub status: String,
    pub last_seen_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Clone, Debug)]
pub struct FriendEvent {
    pub recipient_id: uuid::Uuid,
    pub kind: &'static str,
    pub from_user_id: uuid::Uuid,
}

#[derive(Clone, Debug)]
pub struct MessageEvent {
    pub recipient_id: uuid::Uuid,
    pub conversation_id: uuid::Uuid,
    pub message: crate::routes::messages::MessageDto,
    pub event: &'static str,
}

impl AppState {
    pub fn new(db: PgPool) -> Self {
        Self::with_storage_dir(db, PathBuf::from("storage"))
    }

    pub fn with_storage_dir(db: PgPool, storage_dir: PathBuf) -> Self {
        let (message_events, _) = broadcast::channel(256);
        let (message_action_events, _) = broadcast::channel(256);
        let (call_events, _) = broadcast::channel(256);
        let (presence_events, _) = broadcast::channel(256);
        let (friend_events, _) = broadcast::channel(256);
        Self {
            service_name: "OpenCord",
            version: env!("CARGO_PKG_VERSION"),
            db,
            storage_dir,
            message_events,
            message_action_events,
            call_events,
            presence_events,
            friend_events,
            login_limiter: Arc::new(RateLimiter::new(10, Duration::from_secs(60))),
            upload_limiter: Arc::new(RateLimiter::new(30, Duration::from_secs(300))),
            sticker_limiter: Arc::new(RateLimiter::new(20, Duration::from_secs(10))),
            remote_input_limiter: Arc::new(RateLimiter::new(1200, Duration::from_secs(10))),
            password_limiter: Arc::new(RateLimiter::new(5, Duration::from_secs(300))),
            friend_request_limiter: Arc::new(RateLimiter::new(20, Duration::from_secs(60))),
            registration_limiter: Arc::new(RateLimiter::new(10, Duration::from_secs(3600))),
        }
    }
}
