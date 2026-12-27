//! Local administration CLI: creates an account directly in the database.
//! Self-hosted servers no longer limit the number of accounts. Pass --admin to
//! grant the administrator flag (needed for /admin/registration-invites).

use std::io::{self, Write};
use argon2::{password_hash::{rand_core::OsRng, PasswordHasher, SaltString}, Argon2};
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
    if root.is_file() {
        dotenvy::from_path(&root)?;
    }
    let database_url = std::env::var("DATABASE_URL")?;
    let make_admin = std::env::args().any(|arg| arg == "--admin");
    let mut username = String::new(); let mut display_name = String::new();
    print!("Username: "); io::stdout().flush()?; io::stdin().read_line(&mut username)?;
    print!("Display name: "); io::stdout().flush()?; io::stdin().read_line(&mut display_name)?;
    let username = username.trim(); let display_name = display_name.trim();
    if username.is_empty() || display_name.is_empty() { return Err("username and display name are required".into()); }
    let password = rpassword::prompt_password("Password (minimum 12 characters): ")?;
    if password.len() < 12 { return Err("password must contain at least 12 characters".into()); }
    let salt = SaltString::generate(&mut OsRng);
    let password_hash = Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|error| io::Error::other(format!("password hashing failed: {error}")))?
        .to_string();
    let pool = PgPoolOptions::new().max_connections(2).connect(&database_url).await?;
    let result = sqlx::query("INSERT INTO users (id, username, display_name, password_hash, is_admin) VALUES ($1, $2, $3, $4, $5)")
        .bind(Uuid::new_v4()).bind(username).bind(display_name).bind(password_hash).bind(make_admin).execute(&pool).await;
    match result {
        Ok(_) => println!("User created{}.", if make_admin { " (administrator)" } else { "" }),
        Err(error) if error.to_string().contains("users_username_lower_uq") => return Err("username already exists (case-insensitive)".into()),
        Err(error) => return Err(error.into()),
    }
    Ok(())
}
