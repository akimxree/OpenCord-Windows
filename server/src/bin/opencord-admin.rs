use std::io::{self, Write};
use argon2::{password_hash::{rand_core::OsRng, PasswordHasher, SaltString}, Argon2};
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
    dotenvy::from_path(root)?;
    let database_url = std::env::var("DATABASE_URL")?;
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
    let mut tx = pool.begin().await?;
    sqlx::query("LOCK TABLE users IN EXCLUSIVE MODE").execute(&mut *tx).await?;
    let user_count: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&mut *tx).await?;
    if user_count >= 2 { return Err("this private OpenCord server is limited to two accounts".into()); }
    let result = sqlx::query("INSERT INTO users (id, username, display_name, password_hash) VALUES ($1, $2, $3, $4)")
        .bind(Uuid::new_v4()).bind(username).bind(display_name).bind(password_hash).execute(&mut *tx).await;
    match result {
        Ok(_) => { tx.commit().await?; println!("User created."); },
        Err(error) if error.to_string().contains("users_username_lower_uq") => return Err("username already exists (case-insensitive)".into()),
        Err(error) => return Err(error.into()),
    }
    Ok(())
}
