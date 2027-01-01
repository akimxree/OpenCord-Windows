use sqlx::PgPool;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use std::collections::HashMap;
use std::collections::HashSet;
use tokio::sync::{broadcast, RwLock};
use crate::rate_limit::RateLimiter;

#[derive(Clone)]
pub struct AppState {
    pub service_name: &'static str,
    pub version: &'static str,
    pub db: PgPool,
    pub storage_dir: PathBuf,
    pub active_dialogs: Arc<RwLock<HashMap<(uuid::Uuid, uuid::Uuid), ActiveDialog>>>,
    pub message_events: broadcast::Sender<MessageEvent>,
    pub message_action_events: broadcast::Sender<serde_json::Value>,
    pub call_events: broadcast::Sender<CallEvent>,
    pub presence_events: broadcast::Sender<PresenceEvent>,
    /// Friend-graph changes: the recipient id is the user whose UI must refresh
    /// (both sides of a request/accept/block get their own event).
    pub friend_events: broadcast::Sender<FriendEvent>,
    pub login_limiter: Arc<RateLimiter>,
    pub upload_limiter: Arc<RateLimiter>,
    pub ordinary_upload_io:Arc<tokio::sync::Semaphore>,
    pub password_cpu:Arc<tokio::sync::Semaphore>,
    /// Bound large protected create/claim bodies including outbound streaming.
    pub protected_io: Arc<tokio::sync::Semaphore>,
    pub forward_io: Arc<tokio::sync::Semaphore>,
    pub protected_publish_limiter: Arc<RateLimiter>,
    pub protected_reserve_limiter: Arc<RateLimiter>,
    pub sticker_limiter: Arc<RateLimiter>,
    pub remote_input_limiter: Arc<RateLimiter>,
    pub remote_gate: Arc<crate::remote_gate::RemoteGate>,
    pub password_limiter: Arc<RateLimiter>,
    pub friend_request_limiter: Arc<RateLimiter>,
    pub registration_limiter: Arc<RateLimiter>,
    /// Single-flight guard for Git config sync: one sync per guild at a time.
    pub guild_sync_locks: Arc<tokio::sync::Mutex<HashSet<uuid::Uuid>>>,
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
pub struct ActiveDialog {
    pub conversation_id: uuid::Uuid,
    pub expires_at: Instant,
}

#[derive(Clone, Debug)]
pub struct MessageEvent {
    pub recipient_id: uuid::Uuid,
    pub conversation_id: uuid::Uuid,
    pub message: crate::routes::messages::MessageDto,
    pub event: &'static str,
    pub notify: bool,
}

impl AppState {
    /// Records a short-lived active dialog heartbeat. The tuple is keyed by
    /// user and session so a closed tab cannot clear another device's state.
    pub async fn set_active_dialog(&self, user_id: uuid::Uuid, session_id: uuid::Uuid, conversation_id: Option<uuid::Uuid>, ttl: Duration) {
        let mut entries = self.active_dialogs.write().await;
        let now = Instant::now();
        entries.retain(|_, value| value.expires_at > now);
        match conversation_id {
            Some(conversation_id) => {
                entries.insert((user_id, session_id), ActiveDialog { conversation_id, expires_at: now + ttl });
            }
            None => { entries.remove(&(user_id, session_id)); }
        }
    }

    pub async fn has_active_dialog(&self, user_id: uuid::Uuid, conversation_id: uuid::Uuid) -> bool {
        let now = Instant::now();
        let entries = self.active_dialogs.read().await;
        entries.iter().any(|((owner, _), dialog)| *owner == user_id && dialog.conversation_id == conversation_id && dialog.expires_at > now)
    }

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
            active_dialogs: Arc::new(RwLock::new(HashMap::new())),
            message_events,
            message_action_events,
            call_events,
            presence_events,
            friend_events,
            login_limiter: Arc::new(RateLimiter::new(10, Duration::from_secs(60))),
            upload_limiter: Arc::new(RateLimiter::new(30, Duration::from_secs(300))),
            // Streamed ordinary files are bounded independently of protected and forwarded uploads.
            ordinary_upload_io:Arc::new(tokio::sync::Semaphore::new(4)),
            // Argon2 is memory/CPU intensive. Never block Tokio network workers or queue unbounded work.
            password_cpu:Arc::new(tokio::sync::Semaphore::new(2)),
            protected_io: Arc::new(tokio::sync::Semaphore::new(1)),
            forward_io: Arc::new(tokio::sync::Semaphore::new(1)),
            protected_publish_limiter: Arc::new(RateLimiter::new(6,Duration::from_secs(60))),
            protected_reserve_limiter: Arc::new(RateLimiter::new(30,Duration::from_secs(300))),
            sticker_limiter: Arc::new(RateLimiter::new(20, Duration::from_secs(10))),
            // Per sender: 3000 remote_input signals per 10 second sliding
            // window (300/s). The client paces its input stream to one signal
            // per 16 ms, so a normal session stays well below this guard.
            remote_input_limiter: Arc::new(RateLimiter::new(3000, Duration::from_secs(10))),
            remote_gate: Arc::new(crate::remote_gate::RemoteGate::default()),
            password_limiter: Arc::new(RateLimiter::new(5, Duration::from_secs(300))),
            friend_request_limiter: Arc::new(RateLimiter::new(20, Duration::from_secs(60))),
            registration_limiter: Arc::new(RateLimiter::new(20, Duration::from_secs(3600))),
            guild_sync_locks: Arc::new(tokio::sync::Mutex::new(HashSet::new())),
        }
    }
}
