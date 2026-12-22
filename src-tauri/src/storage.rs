use serde::{de::DeserializeOwned, Serialize};
use std::path::PathBuf;
use tauri::Manager;

/// Per-user application data directory for local cache files. The path is
/// resolved by Tauri (on Windows: %APPDATA%/<bundle identifier>/cache).
fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|_| "Не удалось определить каталог данных приложения.".to_string())?;
    Ok(dir.join("cache"))
}

/// Writes JSON through a temporary file and rename, so a crash cannot leave a
/// half-written cache file. The cache is bounded by the caller (history only).
pub async fn save_json<T: Serialize>(app: &tauri::AppHandle, file: &str, value: &T) -> Result<(), String> {
    let dir = cache_dir(app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|_| "Не удалось создать локальный кэш.".to_string())?;
    let path = dir.join(file);
    let temp = dir.join(format!("{file}.tmp"));
    let data = serde_json::to_vec(value).map_err(|_| "Не удалось сериализовать локальный кэш.".to_string())?;
    tokio::fs::write(&temp, &data).await.map_err(|_| "Не удалось записать локальный кэш.".to_string())?;
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        tokio::fs::remove_file(&path).await.map_err(|_| "Не удалось обновить локальный кэш.".to_string())?;
    }
    tokio::fs::rename(&temp, &path).await.map_err(|_| "Не удалось зафиксировать локальный кэш.".to_string())
}

/// Returns Ok(None) when the cache does not exist yet. Corrupted cache is
/// reported as an error (never silently treated as an empty history).
pub async fn load_json<T: DeserializeOwned>(app: &tauri::AppHandle, file: &str) -> Result<Option<T>, String> {
    let path = cache_dir(app)?.join(file);
    match tokio::fs::read(&path).await {
        Ok(data) => serde_json::from_slice(&data).map(Some).map_err(|_| "Локальный кэш повреждён.".to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Не удалось прочитать локальный кэш.".to_string()),
    }
}

/// Removes known cache files (e.g. a future "clear local data" action).
#[allow(dead_code)]
pub async fn clear_cache(app: &tauri::AppHandle, files: &[&str]) -> Result<(), String> {
    let dir = cache_dir(app)?;
    for file in files {
        let _ = tokio::fs::remove_file(dir.join(file)).await;
    }
    Ok(())
}
