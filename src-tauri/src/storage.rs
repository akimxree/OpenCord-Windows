use serde::{de::DeserializeOwned, Serialize};
use keyring::Entry;
use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::Manager;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use ring::rand::{SecureRandom, SystemRandom};

const CACHE_MAGIC: &[u8; 4] = b"OCE1";
const CACHE_KEYRING_USER: &str = "local-cache-key";
static CACHE_KEY: OnceLock<Vec<u8>> = OnceLock::new();

/// 256-bit key for the local cache, stored in the platform credential store
/// (Windows Credential Manager or the Android keyring-core store).
///
/// The cache is disposable data, so a missing, unreadable or damaged key entry
/// must never block sign-in (it happens after an app reinstall or an OS
/// keystore reset). In that case a fresh key is generated and stored again;
/// if the store cannot be written either, an in-memory key is used for this
/// run and 'load_json' discards unreadable cache files instead of failing.
fn cache_key() -> Result<Vec<u8>, String> {
    if let Some(key) = CACHE_KEY.get() { return Ok(key.clone()); }
    let mut found: Option<Vec<u8>> = None;
    if let Ok(entry) = Entry::new("com.opencord.desktop", CACHE_KEYRING_USER) {
        match entry.get_password() {
            Ok(value) => {
                use base64::Engine;
                if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(value.as_bytes()) {
                    if bytes.len() == 32 { found = Some(bytes); }
                }
            }
            Err(_) => { /* NoEntry, damaged ciphertext, keystore reset: rotate below. */ }
        }
        if found.is_none() {
            let mut fresh = [0u8; 32];
            if SystemRandom::new().fill(&mut fresh).is_ok() {
                use base64::Engine;
                let encoded = base64::engine::general_purpose::STANDARD.encode(fresh);
                // Best effort: when the credential store is unavailable the
                // fresh key lives only for this run and caches are rebuilt.
                let _ = entry.set_password(&encoded);
                found = Some(fresh.to_vec());
            }
        }
    }
    let key = found.ok_or_else(|| "Не удалось создать ключ локального кэша.".to_string())?;
    let _ = CACHE_KEY.set(key.clone());
    Ok(key)
}

fn encrypt_cache(data: &[u8]) -> Result<Vec<u8>, String> {
    let key_bytes = cache_key()?;
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, &key_bytes)
        .map_err(|_| "Ключ локального кэша непригоден.".to_string())?);
    let mut nonce_bytes = [0u8; 12];
    SystemRandom::new().fill(&mut nonce_bytes).map_err(|_| "Не удалось создать nonce.".to_string())?;
    let mut payload = data.to_vec();
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce_bytes), Aad::empty(), &mut payload)
        .map_err(|_| "Не удалось зашифровать локальный кэш.".to_string())?;
    let mut result = Vec::with_capacity(CACHE_MAGIC.len() + nonce_bytes.len() + payload.len());
    result.extend_from_slice(CACHE_MAGIC);
    result.extend_from_slice(&nonce_bytes);
    result.extend_from_slice(&payload);
    Ok(result)
}

fn decrypt_cache(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < CACHE_MAGIC.len() + 12 + 16 { return Err("Локальный кэш повреждён.".to_string()); }
    let key_bytes = cache_key()?;
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, &key_bytes)
        .map_err(|_| "Ключ локального кэша непригоден.".to_string())?);
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes.copy_from_slice(&data[4..16]);
    let mut payload = data[16..].to_vec();
    let plain = key.open_in_place(Nonce::assume_unique_for_key(nonce_bytes), Aad::empty(), &mut payload)
        .map_err(|_| "Локальный кэш не прошёл проверку целостности.".to_string())?;
    Ok(plain.to_vec())
}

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
    let sealed = encrypt_cache(&data)?;
    tokio::fs::write(&temp, &sealed).await.map_err(|_| "Не удалось записать локальный кэш.".to_string())?;
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        tokio::fs::remove_file(&path).await.map_err(|_| "Не удалось обновить локальный кэш.".to_string())?;
    }
    tokio::fs::rename(&temp, &path).await.map_err(|_| "Не удалось зафиксировать локальный кэш.".to_string())
}

/// Returns Ok(None) when the cache does not exist yet. A cache file that can
/// no longer be opened (key rotated after reinstall, damaged file or old
/// format) is discarded and treated as empty: it is only a local convenience
/// copy, while the server and the encrypted E2EE keys remain the source of
/// truth. This keeps a broken cache from blocking sign-in.
pub async fn load_json<T: DeserializeOwned>(app: &tauri::AppHandle, file: &str) -> Result<Option<T>, String> {
    let path = cache_dir(app)?.join(file);
    match tokio::fs::read(&path).await {
        Ok(data) => {
            // Existing plaintext caches (v3.1–3.4) stay readable once; the next
            // save rewrites them in the encrypted format.
            let plain = if data.starts_with(CACHE_MAGIC) {
                match decrypt_cache(&data) {
                    Ok(plain) => plain,
                    Err(_) => { let _ = tokio::fs::remove_file(&path).await; return Ok(None); }
                }
            } else { data };
            match serde_json::from_slice(&plain) {
                Ok(value) => Ok(Some(value)),
                Err(_) => { let _ = tokio::fs::remove_file(&path).await; Ok(None) }
            }
        }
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
