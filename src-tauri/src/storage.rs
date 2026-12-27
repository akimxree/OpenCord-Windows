use serde::{de::DeserializeOwned, Serialize};
#[cfg(target_os = "android")]
use keyring_core::{Entry, Error as KeyringError};
#[cfg(not(target_os = "android"))]
use keyring::{Entry, Error as KeyringError};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use ring::rand::{SecureRandom, SystemRandom};

const CACHE_MAGIC: &[u8; 4] = b"OCE1";
const CACHE_KEYRING_USER: &str = "local-cache-key";
static CACHE_KEY: OnceLock<Vec<u8>> = OnceLock::new();
static CACHE_KEY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static CACHE_WRITE_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn decode_cache_key(value: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(value.as_bytes()).ok()?;
    (bytes.len() == 32).then_some(bytes)
}

fn create_cache_key(entry: &Entry) -> Result<Vec<u8>, String> {
    let mut fresh = [0u8; 32];
    SystemRandom::new().fill(&mut fresh)
        .map_err(|_| "Не удалось создать ключ локального кэша.".to_string())?;
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(fresh);
    entry.set_password(&encoded)
        .map_err(|error| format!("Не удалось сохранить ключ локального кэша: {error}"))?;
    Ok(fresh.to_vec())
}

/// 256-bit key for the local cache, stored in the platform credential store
/// (Windows Credential Manager or the Android keyring-core store).
///
/// This key protects the E2EE ratchet state as well as disposable previews.
/// A transient access error must never rotate it because that would strand
/// single-use message keys. A structurally malformed entry, however, cannot
/// be decrypted after an Android restore without its non-backed-up Keystore
/// key. Replace only that unrecoverable entry so sign-in is not blocked.
fn cache_key() -> Result<Vec<u8>, String> {
    if let Some(key) = CACHE_KEY.get() { return Ok(key.clone()); }
    let _guard = CACHE_KEY_LOCK.get_or_init(|| Mutex::new(())).lock()
        .map_err(|_| "Не удалось синхронизировать доступ к ключу локального кэша.".to_string())?;
    if let Some(key) = CACHE_KEY.get() { return Ok(key.clone()); }

    let entry = Entry::new("com.opencord.desktop", CACHE_KEYRING_USER)
        .map_err(|error| format!("Не удалось открыть хранилище ключа локального кэша: {error}"))?;
    let key = match entry.get_password() {
        Ok(value) => match decode_cache_key(&value) {
            Some(bytes) => bytes,
            None => {
                eprintln!("[OpenCord][secure-storage] Replacing an invalid local-cache key");
                let _ = entry.delete_credential();
                create_cache_key(&entry)?
            }
        },
        Err(KeyringError::NoEntry) => create_cache_key(&entry)?,
        Err(error) if crate::is_malformed_credential(&error) => {
            eprintln!("[OpenCord][secure-storage] Replacing an unreadable local-cache key");
            let _ = entry.delete_credential();
            create_cache_key(&entry)?
        }
        Err(error) => return Err(format!("Не удалось прочитать ключ локального кэша: {error}")),
    };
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

fn decode_cached_json<T: DeserializeOwned>(data: &[u8]) -> Option<T> {
    // Existing plaintext caches (v3.1–3.4) stay readable once; the next save
    // rewrites them in the encrypted format.
    let plain = if data.starts_with(CACHE_MAGIC) {
        decrypt_cache(data).ok()?
    } else {
        data.to_vec()
    };
    serde_json::from_slice(&plain).ok()
}

/// Per-user application data directory for local cache files. The path is
/// resolved by Tauri (on Windows: %APPDATA%/<bundle identifier>/cache).
fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|_| "Не удалось определить каталог данных приложения.".to_string())?;
    Ok(dir.join("cache"))
}

fn backup_path(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.bak", path.to_string_lossy()))
}

fn temp_path(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.tmp", path.to_string_lossy()))
}

/// Writes JSON through a temp file and a recoverable backup. The old primary
/// is renamed to .bak before the new primary is installed, so an interruption
/// at any point leaves either a complete old file or a complete new file.
pub async fn save_json<T: Serialize>(app: &tauri::AppHandle, file: &str, value: &T) -> Result<(), String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let dir = cache_dir(app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|_| "Не удалось создать локальный кэш.".to_string())?;
    let path = dir.join(file);
    let temp = temp_path(&path);
    let backup = backup_path(&path);
    let data = serde_json::to_vec(value).map_err(|_| "Не удалось сериализовать локальный кэш.".to_string())?;
    let sealed = encrypt_cache(&data)?;
    tokio::fs::write(&temp, &sealed).await.map_err(|_| "Не удалось записать локальный кэш.".to_string())?;
    if let Ok(handle) = tokio::fs::OpenOptions::new().write(true).open(&temp).await {
        let _ = handle.sync_all().await;
    }

    let had_primary = tokio::fs::try_exists(&path).await.unwrap_or(false);
    if had_primary {
        // A stale .bak can remain after a crash between installing the new
        // primary and deleting the backup. It is safe to replace it.
        let _ = tokio::fs::remove_file(&backup).await;
        tokio::fs::rename(&path, &backup).await.map_err(|_| "Не удалось сохранить резервную копию локального кэша.".to_string())?;
    }
    if let Err(error) = tokio::fs::rename(&temp, &path).await {
        if had_primary {
            let _ = tokio::fs::rename(&backup, &path).await;
        }
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(format!("Не удалось зафиксировать локальный кэш: {error}"));
    }
    if had_primary {
        let _ = tokio::fs::remove_file(&backup).await;
    }
    Ok(())
}

/// Returns Ok(None) when the cache does not exist yet. If the primary cannot
/// be decoded, the last complete .bak is tried without deleting either file.
pub async fn load_json<T: DeserializeOwned>(app: &tauri::AppHandle, file: &str) -> Result<Option<T>, String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let path = cache_dir(app)?.join(file);
    let backup = backup_path(&path);
    let mut read_error: Option<std::io::Error> = None;
    for candidate in [&path, &backup] {
        match tokio::fs::read(candidate).await {
            Ok(data) => {
                if let Some(value) = decode_cached_json::<T>(&data) {
                    return Ok(Some(value));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => read_error = Some(error),
        }
    }
    if read_error.is_some() {
        return Err("Не удалось прочитать локальный кэш.".to_string());
    }
    Ok(None)
}

/// Removes known cache files and their atomic-write companions.
#[allow(dead_code)]
pub async fn clear_cache(app: &tauri::AppHandle, files: &[&str]) -> Result<(), String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let dir = cache_dir(app)?;
    for file in files {
        let path = dir.join(file);
        let _ = tokio::fs::remove_file(&path).await;
        let _ = tokio::fs::remove_file(backup_path(&path)).await;
        let _ = tokio::fs::remove_file(temp_path(&path)).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{decode_cache_key, decode_cached_json};

    #[derive(Debug, PartialEq, serde::Deserialize)]
    struct Sample { value: u32 }

    #[test]
    fn legacy_plain_json_remains_readable() {
        let parsed: Option<Sample> = decode_cached_json(br#"{"value":7}"#);
        assert_eq!(parsed, Some(Sample { value: 7 }));
    }

    #[test]
    fn truncated_json_is_rejected_without_panicking() {
        let parsed: Option<Sample> = decode_cached_json(br#"{"value":"#);
        assert!(parsed.is_none());
    }

    #[test]
    fn malformed_cache_key_is_rejected() {
        use base64::Engine;
        assert!(decode_cache_key("not-base64!").is_none());
        assert!(decode_cache_key(&base64::engine::general_purpose::STANDARD.encode([0u8; 31])).is_none());
        assert_eq!(decode_cache_key(&base64::engine::general_purpose::STANDARD.encode([7u8; 32])), Some(vec![7u8; 32]));
    }
}
