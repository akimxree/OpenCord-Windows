use std::time::Duration;

use sqlx::{postgres::PgPoolOptions, PgPool};

pub async fn connect(database_url: &str) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(5)
        .min_connections(0)
        .acquire_timeout(Duration::from_secs(5))
        .idle_timeout(Duration::from_secs(300))
        .connect(database_url)
        .await
}

pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}

/// Clear stale socket registrations after a process restart. A fresh WebSocket
/// connection will restore the account's preferred visible status.
pub async fn reset_presence(pool: &PgPool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM presence_connections").execute(&mut *tx).await?;
    sqlx::query("UPDATE users SET status='offline', last_seen_at=CASE WHEN status <> 'offline' AND status_preference <> 'offline' THEN now() ELSE last_seen_at END, updated_at=now() WHERE status <> 'offline'")
        .execute(&mut *tx).await?;
    tx.commit().await
}
