use std::{env, net::SocketAddr, path::{Path, PathBuf}};

#[derive(Clone, Debug)]
pub struct Config {
    pub address: SocketAddr,
    pub database_url: String,
    pub storage_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let env_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");

        // Local development may use a project-root .env file. In containers,
        // Compose injects environment variables directly, so the file is optional.
        if env_path.is_file() {
            dotenvy::from_path(&env_path).map_err(|error| {
                format!("Failed to load .env from {}: {error}", env_path.display())
            })?;
        }

        let host = env::var("OPENCORD_HOST")
            .unwrap_or_else(|_| "127.0.0.1".into());

        let port = env::var("OPENCORD_PORT")
            .unwrap_or_else(|_| "3000".into());

        let address = format!("{host}:{port}")
            .parse()
            .map_err(|error| {
                format!("invalid OPENCORD_HOST/OPENCORD_PORT: {error}")
            })?;

        let mut database_url = env::var("DATABASE_URL").unwrap_or_default();
        if database_url.trim().is_empty() {
            // Self-host compose writes the URL (with the generated password)
            // to a 0600 file instead of passing it through the environment.
            if let Ok(path) = env::var("DATABASE_URL_FILE") {
                if !path.trim().is_empty() {
                    database_url = std::fs::read_to_string(path.trim())
                        .map_err(|error| format!("cannot read DATABASE_URL_FILE: {error}"))?
                        .trim()
                        .to_string();
                }
            }
        }
        if database_url.trim().is_empty() {
            return Err("DATABASE_URL is required".to_string());
        }

        if database_url.trim().is_empty() {
            return Err("DATABASE_URL must not be empty".into());
        }

        let storage_dir = env::var_os("OPENCORD_STORAGE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../storage"));

        Ok(Self {
            address,
            database_url,
            storage_dir,
        })
    }
}
