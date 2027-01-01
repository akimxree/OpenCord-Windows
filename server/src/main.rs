use opencord_server::{app, config::Config, db, state::AppState};
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"))).init();
    let config = Config::from_env().map_err(std::io::Error::other)?;
    let pool = db::connect(&config.database_url).await?;
    db::migrate(&pool).await?;
    db::reset_presence(&pool).await?;
    tracing::info!("database connected, migrations are up to date, and stale presence sessions were cleared");

    let listener = TcpListener::bind(config.address).await?;
    tracing::info!(address = %config.address, "OpenCord server listening");
    let state=AppState::with_storage_dir(pool,config.storage_dir);
    let expiry=tokio::spawn(opencord_server::routes::message_lifecycle::run_expiry(state.clone()));
    axum::serve(listener, app(state))
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    expiry.abort();
    tracing::info!("server stopped");
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async { tokio::signal::ctrl_c().await.expect("failed to install Ctrl+C handler") };
    #[cfg(unix)]
    let terminate = async { tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("failed to install signal handler").recv().await; };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = terminate => {} }
}

#[cfg(test)]
mod tests {
    use opencord_server::{app, state::AppState};
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;
    use axum::body::Body;
    use http_body_util::BodyExt;

    fn test_state() -> AppState {
        let pool = PgPoolOptions::new().connect_lazy("postgres://opencord:opencord@localhost/opencord").unwrap();
        AppState::new(pool)
    }

    #[tokio::test]
    async fn root_returns_service_metadata() {
        let response = app(test_state()).oneshot(axum::http::Request::builder().uri("/").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), axum::http::StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["name"], "OpenCord");
        assert_eq!(json["status"], "running");
    }

    #[tokio::test]
    async fn health_returns_ok() {
        let response = app(test_state()).oneshot(axum::http::Request::builder().uri("/health").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), axum::http::StatusCode::OK);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["status"], "ok");
    }
}
