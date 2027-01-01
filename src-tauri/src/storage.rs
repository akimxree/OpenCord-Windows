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


// The ratchet, signing identity, prekeys and decrypted-file/message keys are
// not disposable caches. An unreadable record is not an empty installation.
const CRITICAL_CACHE_FILES:&[&str]=&["legacy-vault-origin.json","device-recovery-intent.json","device-signing-key.json","device-prekeys.json","e2ee-sessions.json","decrypted-messages.json","e2ee-attachment-keys.json"];
const PRESERVE_ERROR:&str="Защищённое локальное хранилище недоступно. Данные и ключи сохранены; не очищайте кэш и не переустанавливайте OpenCord.";
static CACHE_ROOT:OnceLock<PathBuf>=OnceLock::new();
pub(crate) fn critical_file(file:&str)->bool{
    CRITICAL_CACHE_FILES.contains(&file)||["e2ee-sessions-","decrypted-messages-","e2ee-attachment-keys-"].iter().any(|prefix|{
        file.strip_prefix(prefix).and_then(|v|v.strip_suffix(".json")).is_some_and(|hex|hex.len()==64&&hex.bytes().all(|b|b.is_ascii_hexdigit()))
    })
}
pub(crate) fn protected_state_exists(root:&Path)->Result<bool,String>{
    for file in CRITICAL_CACHE_FILES {
        let path=root.join("cache").join(file);
        for candidate in [&path,&backup_path(&path),&temp_path(&path)] {
            if candidate.try_exists().map_err(|_|PRESERVE_ERROR.to_string())?{return Ok(true);}
        }
    }
    for folder in ["p2p","schedule","p2p-scheduled","p2p-media","protected","forward"]{
        match std::fs::read_dir(root.join(folder)){
            Ok(mut entries)=>{if entries.next().transpose().map_err(|_|PRESERVE_ERROR.to_string())?.is_some(){return Ok(true);}},
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
            Err(_)=>return Err(PRESERVE_ERROR.into()),
        }
    }
    // A pre-account-scope upgrade may have only legacy encrypted history or
    // outbox; do not rotate a missing key while any encrypted data survives.
    match std::fs::read_dir(root.join("cache")){
        Ok(entries)=>for item in entries{
            let entry=item.map_err(|_|PRESERVE_ERROR.to_string())?;
            if !entry.file_type().map_err(|_|PRESERVE_ERROR.to_string())?.is_file(){continue;}
            let mut handle=std::fs::File::open(entry.path()).map_err(|_|PRESERVE_ERROR.to_string())?;
            use std::io::Read;
            let mut magic=[0u8;4];match handle.read_exact(&mut magic){
                Ok(()) if &magic==CACHE_MAGIC||&magic==b"OCP2"=>return Ok(true),
                Ok(())=>{},
                Err(e) if e.kind()==std::io::ErrorKind::UnexpectedEof=>{},
                Err(_)=>return Err(PRESERVE_ERROR.into()),
            }
        },
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
        Err(_)=>return Err(PRESERVE_ERROR.into()),
    }
    Ok(false)
}
fn may_create_cache_key()->Result<(),String>{
    let root=CACHE_ROOT.get().ok_or(PRESERVE_ERROR)?;
    if protected_state_exists(root)?{return Err(PRESERVE_ERROR.into());}
    Ok(())
}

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
/// key. Do not rotate while any previous encrypted data survives.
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
                may_create_cache_key()?;
                let _ = entry.delete_credential();
                create_cache_key(&entry)?
            }
        },
        Err(KeyringError::NoEntry) => {may_create_cache_key()?;create_cache_key(&entry)?},
        Err(error) if crate::is_malformed_credential(&error) => {
            eprintln!("[OpenCord][secure-storage] Replacing an unreadable local-cache key");
            may_create_cache_key()?;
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
    encrypt_cache_with_key(data,&key_bytes)
}
fn encrypt_cache_with_key(data:&[u8],key_bytes:&[u8])->Result<Vec<u8>,String>{
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key_bytes)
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
    decrypt_cache_with_key(data,&key_bytes)
}
fn decrypt_cache_with_key(data:&[u8],key_bytes:&[u8])->Result<Vec<u8>,String>{
    if data.len()<32||!data.starts_with(CACHE_MAGIC){return Err(PRESERVE_ERROR.into());}
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key_bytes)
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
    let _=CACHE_ROOT.set(dir.clone());
    Ok(dir.join("cache"))
}

fn backup_path(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.bak", path.to_string_lossy()))
}

fn temp_path(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.tmp", path.to_string_lossy()))
}


// Use the original OCE1 encryption format so upgrades do not rewrite or
// invalidate any valid existing key, identity or message. No keyring access
// in the pure storage tests.
fn decode_critical<T:DeserializeOwned>(data:&[u8],key:&[u8])->Result<T,String>{
    let plain=if data.starts_with(CACHE_MAGIC){decrypt_cache_with_key(data,key).map_err(|_|PRESERVE_ERROR.to_string())?}else{data.to_vec()};
    serde_json::from_slice(&plain).map_err(|_|PRESERVE_ERROR.into())
}
async fn read_critical<T:DeserializeOwned>(path:&Path,key:&[u8])->Result<Option<T>,String>{
    match tokio::fs::read(path).await{
        Ok(data)=>decode_critical(&data,key).map(Some),
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
        Err(_)=>Err(PRESERVE_ERROR.into()),
    }
}
async fn load_critical_at<T:DeserializeOwned>(dir:&Path,file:&str,key:&[u8])->Result<Option<T>,String>{
    let path=dir.join(file);
    // Present but damaged primary must not silently roll a ratchet back to an
    // older key snapshot. A missing primary can be recovered in the atomic
    // rename window, before the next snapshot was committed.
    if let Some(value)=read_critical(&path,key).await?{return Ok(Some(value));}
    if let Some(value)=read_critical(&backup_path(&path),key).await?{return Ok(Some(value));}
    read_critical(&temp_path(&path),key).await
}
async fn save_critical_at<T:Serialize>(dir:&Path,file:&str,key:&[u8],value:&T)->Result<(),String>{
    let path=dir.join(file);let backup=backup_path(&path);let temp=temp_path(&path);
    // Authenticate old state before any write, even if caller produced an
    // empty Vec after a failed read. Never replace an unrecoverable record.
    let primary=read_critical::<serde_json::Value>(&path,key).await?;
    if primary.is_none(){
        let previous=read_critical::<serde_json::Value>(&backup,key).await?;
        if previous.is_none()&&read_critical::<serde_json::Value>(&temp,key).await?.is_some(){
            tokio::fs::rename(&temp,&backup).await.map_err(|_|PRESERVE_ERROR.to_string())?;
        }
    }
    let plain=serde_json::to_vec(value).map_err(|_|PRESERVE_ERROR.to_string())?;
    let sealed=encrypt_cache_with_key(&plain,key)?;
    tokio::fs::create_dir_all(dir).await.map_err(|_|PRESERVE_ERROR.to_string())?;
    tokio::fs::write(&temp,&sealed).await.map_err(|_|PRESERVE_ERROR.to_string())?;
    let handle=tokio::fs::OpenOptions::new().write(true).open(&temp).await.map_err(|_|PRESERVE_ERROR.to_string())?;
    handle.sync_all().await.map_err(|_|PRESERVE_ERROR.to_string())?;drop(handle);
    if primary.is_some(){
        match tokio::fs::remove_file(&backup).await{Ok(())=>{},Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},Err(_)=>return Err(PRESERVE_ERROR.into())}
        tokio::fs::rename(&path,&backup).await.map_err(|_|PRESERVE_ERROR.to_string())?;
    }
    // When primary was missing, retain existing backup. If rename fails
    // leave the complete backup and staged ciphertext for recovery.
    tokio::fs::rename(&temp,&path).await.map_err(|_|PRESERVE_ERROR.to_string())?;
    let _=tokio::fs::remove_file(&backup).await;
    Ok(())
}

/// Writes JSON through a temp file and a recoverable backup. The old primary
/// is renamed to .bak before the new primary is installed, so an interruption
/// at any point leaves either a complete old file or a complete new file.
pub async fn save_json<T: Serialize>(app: &tauri::AppHandle, file: &str, value: &T) -> Result<(), String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let dir = cache_dir(app)?;
    if critical_file(file){let key=cache_key()?;return save_critical_at(&dir,file,&key,value).await;}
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
    let dir=cache_dir(app)?;
    if critical_file(file){let key=cache_key()?;return load_critical_at(&dir,file,&key).await;}
    let path=dir.join(file);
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

// Scoped persistent community data deliberately uses a different magic and
// authenticated slot name. Unlike the old disposable cache loader, it never
// accepts plaintext or treats a corrupt record as an absent one.
const SCOPED_MAGIC: &[u8; 4] = b"OCP2";
const SCOPED_OVERHEAD: usize = 4 + 12 + 16;

fn scoped_slot_valid(file: &str) -> bool {
    !file.is_empty() && file.len() <= 128 && file.ends_with(".json")
        && file.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.'))
}

fn seal_scoped(data: &[u8], slot: &str, key_bytes: &[u8]) -> Result<Vec<u8>, String> {
    if !scoped_slot_valid(slot) { return Err("Invalid encrypted storage slot.".into()); }
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key_bytes)
        .map_err(|_| "Invalid local encryption key.")?);
    let mut nonce = [0u8; 12];
    SystemRandom::new().fill(&mut nonce).map_err(|_| "Unable to generate encryption nonce.")?;
    let mut ciphertext = data.to_vec();
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(slot.as_bytes()), &mut ciphertext)
        .map_err(|_| "Unable to encrypt scoped storage.")?;
    let mut sealed = Vec::with_capacity(SCOPED_OVERHEAD + data.len());
    sealed.extend_from_slice(SCOPED_MAGIC);
    sealed.extend_from_slice(&nonce);
    sealed.extend_from_slice(&ciphertext);
    Ok(sealed)
}

fn open_scoped(data: &[u8], slot: &str, key_bytes: &[u8], max_bytes: usize) -> Result<Vec<u8>, String> {
    if !scoped_slot_valid(slot) || data.len() < SCOPED_OVERHEAD
        || data.len() > max_bytes.saturating_add(SCOPED_OVERHEAD)
        || !data.starts_with(SCOPED_MAGIC) {
        return Err("Invalid scoped encrypted record.".into());
    }
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key_bytes)
        .map_err(|_| "Invalid local encryption key.")?);
    let mut nonce = [0u8; 12];
    nonce.copy_from_slice(&data[4..16]);
    let mut ciphertext = data[16..].to_vec();
    let plain = key.open_in_place(Nonce::assume_unique_for_key(nonce), Aad::from(slot.as_bytes()), &mut ciphertext)
        .map_err(|_| "Scoped encrypted record failed authentication.")?;
    Ok(plain.to_vec())
}

async fn read_scoped_candidate<T: DeserializeOwned>(
    path: &Path, slot: &str, key_bytes: &[u8], max_bytes: usize,
) -> Result<Option<T>, String> {
    let metadata = match tokio::fs::metadata(path).await {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Unable to read scoped encrypted storage.".into()),
    };
    if !metadata.is_file() || metadata.len() > max_bytes.saturating_add(SCOPED_OVERHEAD) as u64 {
        return Err("Scoped encrypted record exceeds its storage limit.".into());
    }
    let encrypted = tokio::fs::read(path).await.map_err(|_| "Unable to read scoped encrypted storage.")?;
    let plain = open_scoped(&encrypted, slot, key_bytes, max_bytes)?;
    serde_json::from_slice(&plain).map(Some).map_err(|_| "Invalid scoped encrypted JSON.".into())
}

async fn load_scoped_at<T: DeserializeOwned>(
    dir: &Path, slot: &str, key_bytes: &[u8], max_bytes: usize,
) -> Result<Option<T>, String> {
    if !scoped_slot_valid(slot) { return Err("Invalid encrypted storage slot.".into()); }
    let path = dir.join(slot);
    let backup = backup_path(&path);
    let temp = temp_path(&path);
    let mut damaged = false;
    // A valid previous primary or backup wins over a temporary write. A
    // complete temp is recoverable only if neither prior copy can be opened.
    for candidate in [&path, &backup, &temp] {
        match read_scoped_candidate(candidate, slot, key_bytes, max_bytes).await {
            Ok(Some(value)) => return Ok(Some(value)),
            Ok(None) => {}
            Err(_) => damaged = true,
        }
    }
    if damaged { return Err("Scoped encrypted storage is damaged; no data was overwritten.".into()); }
    Ok(None)
}

async fn save_scoped_at<T: Serialize>(
    dir: &Path, slot: &str, key_bytes: &[u8], max_bytes: usize, value: &T,
) -> Result<(), String> {
    if !scoped_slot_valid(slot) { return Err("Invalid encrypted storage slot.".into()); }
    let plain = serde_json::to_vec(value).map_err(|_| "Unable to serialize scoped storage.")?;
    if plain.len() > max_bytes { return Err("Scoped storage exceeds its size limit.".into()); }
    let sealed = seal_scoped(&plain, slot, key_bytes)?;
    tokio::fs::create_dir_all(dir).await.map_err(|_| "Unable to create scoped storage.")?;
    let path = dir.join(slot);
    let temp = temp_path(&path);
    let backup = backup_path(&path);

    // Check existing copies before touching the temp/backup. In particular a
    // corrupt primary must never overwrite a usable backup, or a crash would
    // strand the previous committed state.
    let primary_valid = read_scoped_candidate::<serde_json::Value>(&path, slot, key_bytes, max_bytes).await;
    let backup_valid = read_scoped_candidate::<serde_json::Value>(&backup, slot, key_bytes, max_bytes).await;
    let temp_valid = read_scoped_candidate::<serde_json::Value>(&temp, slot, key_bytes, max_bytes).await;
    if !matches!(primary_valid, Ok(Some(_))) && !matches!(backup_valid, Ok(Some(_))) && !matches!(temp_valid, Ok(Some(_)))
        && (primary_valid.is_err() || backup_valid.is_err() || temp_valid.is_err()) {
        return Err("Scoped encrypted storage is damaged; no data was overwritten.".into());
    }
    // Preserve a recoverable interrupted first write before replacing temp.
    if !matches!(primary_valid, Ok(Some(_))) && !matches!(backup_valid, Ok(Some(_))) && matches!(temp_valid, Ok(Some(_))) {
        match tokio::fs::remove_file(&backup).await { Ok(()) => {}, Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{}, Err(_)=>return Err("Unable to recover scoped storage.".into()) }
        tokio::fs::rename(&temp, &backup).await.map_err(|_| "Unable to recover scoped storage.")?;
    }
    tokio::fs::write(&temp, &sealed).await.map_err(|_| "Unable to write scoped storage.")?;
    let handle = tokio::fs::OpenOptions::new().write(true).open(&temp).await
        .map_err(|_| "Unable to synchronize scoped storage.")?;
    handle.sync_all().await.map_err(|_| "Unable to synchronize scoped storage.")?;
    drop(handle);

    if matches!(primary_valid, Ok(Some(_))) {
        match tokio::fs::remove_file(&backup).await { Ok(()) => {}, Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{}, Err(_)=>return Err("Unable to rotate scoped backup.".into()) }
        tokio::fs::rename(&path, &backup).await.map_err(|_| "Unable to rotate scoped storage.")?;
    } else {
        // The backup, when present, stays intact until a new primary is
        // installed. Remove only the unreadable/absent primary, never backup.
        match tokio::fs::remove_file(&path).await { Ok(())=>{}, Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{}, Err(_)=>return Err("Unable to replace scoped storage.".into()) }
    }
    if tokio::fs::rename(&temp, &path).await.is_err() {
        // The old complete backup remains readable. Keep the complete temp
        // too; interruption recovery can choose a valid authenticated copy.
        return Err("Unable to commit scoped storage.".into());
    }
    let _ = tokio::fs::remove_file(&backup).await;
    Ok(())
}

pub async fn load_scoped_json<T: DeserializeOwned>(
    app: &tauri::AppHandle, slot: &str, max_bytes: usize,
) -> Result<Option<T>, String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let _=cache_dir(app)?;
    let key = cache_key()?;
    load_scoped_at(&app.path().app_data_dir().map_err(|_|"Unable to resolve persistent community storage.")?.join("p2p"), slot, &key, max_bytes).await
}

pub async fn save_scoped_json<T: Serialize>(
    app: &tauri::AppHandle, slot: &str, max_bytes: usize, value: &T,
) -> Result<(), String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(|| tokio::sync::Mutex::new(())).lock().await;
    let _=cache_dir(app)?;
    let key = cache_key()?;
    save_scoped_at(&app.path().app_data_dir().map_err(|_|"Unable to resolve persistent community storage.")?.join("p2p"), slot, &key, max_bytes, value).await
}

// Schedule queue uses the same authenticated, recoverable encrypted storage,
// but has its own persistent directory and per-slot process-shared lock.
fn schedule_dir(app: &tauri::AppHandle) -> Result<PathBuf,String> {
    Ok(app.path().app_data_dir().map_err(|_|"Unable to resolve persistent schedule storage.")?.join("schedule"))
}
fn lock_schedule_at(dir: &Path, slot: &str) -> Result<std::fs::File,String> {
    if !scoped_slot_valid(slot) { return Err("Invalid encrypted schedule storage slot.".into()); }
    std::fs::create_dir_all(dir).map_err(|_|"Unable to create schedule storage.")?;
    let file = std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true)
        .open(dir.join(format!("{slot}.lock"))).map_err(|_|"Unable to open schedule lock.")?;
    // Do not unlink the lock file: another process could have an open handle
    // to the old inode. Dropping the handle releases the OS lock on crash.
    file.try_lock().map_err(|_|"Schedule storage is busy; retry shortly.")?;
    Ok(file)
}
pub(crate) fn lock_schedule_slot(app: &tauri::AppHandle, slot: &str) -> Result<std::fs::File,String> {
    lock_schedule_at(&schedule_dir(app)?,slot)
}

// Unlike the general community store, a damaged *present* schedule primary
// must never roll back to an older backup: the old state might omit a claim
// whose message was already sent. A missing primary is recoverable during
// the pre-commit rename window, where the claim was not yet returned.
async fn load_schedule_at<T: DeserializeOwned>(dir: &Path, slot: &str, key: &[u8], max_bytes: usize) -> Result<Option<T>,String> {
    if !scoped_slot_valid(slot) { return Err("Invalid encrypted schedule storage slot.".into()); }
    let path=dir.join(slot);
    match read_scoped_candidate(&path,slot,key,max_bytes).await {
        Ok(Some(value)) => Ok(Some(value)),
        Ok(None) => load_scoped_at(dir,slot,key,max_bytes).await,
        Err(_) => Err("Encrypted schedule storage is damaged; sending is disabled.".into()),
    }
}

pub(crate) async fn load_schedule_json<T: DeserializeOwned>(app: &tauri::AppHandle, slot: &str, max_bytes: usize) -> Result<Option<T>,String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key = cache_key()?;
    load_schedule_at(&schedule_dir(app)?,slot,&key,max_bytes).await
}
pub(crate) async fn save_schedule_json<T: Serialize>(app: &tauri::AppHandle, slot: &str, max_bytes: usize, value: &T) -> Result<(),String> {
    let _guard = CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key = cache_key()?;
    save_scoped_at(&schedule_dir(app)?,slot,&key,max_bytes,value).await
}

// Separate persistent per-room receipt ledger, isolated from ordinary P2P room
// registry writes. Fail closed on a damaged present primary rather than
// accepting an older backup and duplicating an already acknowledged entry.
fn p2p_scheduled_dir(app:&tauri::AppHandle)->Result<PathBuf,String>{
    Ok(app.path().app_data_dir().map_err(|_|"Unable to resolve scheduled community storage.")?.join("p2p-scheduled"))
}
pub(crate) fn lock_p2p_scheduled_slot(app:&tauri::AppHandle,slot:&str)->Result<std::fs::File,String>{
    if !scoped_slot_valid(slot){return Err("Invalid scheduled community storage slot.".into());}
    let dir=p2p_scheduled_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|_|"Unable to create scheduled community storage.")?;
    let file=std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true)
        .open(dir.join(format!("{slot}.lock"))).map_err(|_|"Unable to open scheduled community lock.")?;
    file.try_lock().map_err(|_|"Scheduled community storage busy.")?;
    Ok(file)
}
pub(crate) async fn load_p2p_scheduled_json<T:DeserializeOwned>(app:&tauri::AppHandle,slot:&str,max_bytes:usize)->Result<Option<T>,String>{
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key=cache_key()?;let dir=p2p_scheduled_dir(app)?;
    if !scoped_slot_valid(slot){return Err("Invalid scheduled community storage slot.".into());}
    match read_scoped_candidate(&dir.join(slot),slot,&key,max_bytes).await{
        Ok(Some(value))=>Ok(Some(value)),
        Ok(None)=>load_scoped_at(&dir,slot,&key,max_bytes).await,
        Err(_)=>Err("Scheduled community storage damaged; delivery disabled.".into()),
    }
}
pub(crate) async fn save_p2p_scheduled_json<T:Serialize>(app:&tauri::AppHandle,slot:&str,max_bytes:usize,value:&T)->Result<(),String>{
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key=cache_key()?;
    save_scoped_at(&p2p_scheduled_dir(app)?,slot,&key,max_bytes,value).await
}

// Dedicated encrypted recorded-media frames. Each IPC/read holds at most one
// 24KiB block, authenticated by account scope + media UUID + exact index.
// The generic P2P file assembly and its 2MiB cap are unchanged.
pub(crate) const P2P_MEDIA_CHUNK:usize=24*1024;
const P2P_MEDIA_LIMIT:usize=50*1024*1024;
fn media_digest_hex(value:&str)->String{ring::digest::digest(&ring::digest::SHA256,value.as_bytes()).as_ref().iter().map(|b|format!("{b:02x}")).collect()}
fn media_slot(slot:&str,id:&str)->Result<String,String>{
    if !scoped_slot_valid(slot)||!uuid::Uuid::parse_str(id).is_ok_and(|v|!v.is_nil()&&v.to_string()==id){return Err("Invalid media storage slot.".into());}
    Ok(media_digest_hex(&format!("{slot}|{id}")))
}
fn media_frame_slot(scope:&str,index:usize)->String{format!("media-{}.json",media_digest_hex(&format!("{scope}|{index}")))}
fn media_chunk_len(total:usize,index:usize)->Result<usize,String>{
    if total==0||total>P2P_MEDIA_LIMIT{return Err("Invalid media size.".into());}
    let offset=index.checked_mul(P2P_MEDIA_CHUNK).ok_or("Invalid media block.")?;
    if offset>=total{return Err("Invalid media block.".into());}
    Ok(P2P_MEDIA_CHUNK.min(total-offset))
}
fn media_frame_offset(index:usize)->Result<u64,String>{index.checked_mul(P2P_MEDIA_CHUNK+SCOPED_OVERHEAD).map(|v|v as u64).ok_or("Invalid media offset.".into())}
fn media_path(dir:&Path,scope:&str)->PathBuf{dir.join(format!("media-{scope}.chunks"))}
fn media_dir(app:&tauri::AppHandle)->Result<PathBuf,String>{Ok(app.path().app_data_dir().map_err(|_|"Unable to resolve media storage.")?.join("p2p-media"))}
async fn media_append_at(dir:&Path,scope:&str,key:&[u8],total:usize,index:usize,bytes:&[u8])->Result<(),String>{
    use tokio::io::AsyncWriteExt;
    if bytes.len()!=media_chunk_len(total,index)?{return Err("Invalid media block length.".into());}
    let expected=media_frame_offset(index)?;let path=media_path(dir,scope);
    tokio::fs::create_dir_all(dir).await.map_err(|_|"Unable to create media storage.")?;
    let mut file=tokio::fs::OpenOptions::new().create(true).append(true).open(&path).await.map_err(|_|"Unable to open media storage.")?;
    if file.metadata().await.map_err(|_|"Unable to inspect media storage.")?.len()!=expected{return Err("Unexpected media block sequence.".into());}
    let protected=seal_scoped(bytes,&media_frame_slot(scope,index),key)?;
    file.write_all(&protected).await.map_err(|_|"Unable to store media block.")?;
    // Commit fsyncs the complete encrypted stream before acknowledging it.
    file.flush().await.map_err(|_|"Unable to flush media block.")?;Ok(())
}
async fn media_read_at(dir:&Path,scope:&str,key:&[u8],total:usize,index:usize)->Result<Vec<u8>,String>{
    use tokio::io::{AsyncReadExt,AsyncSeekExt};
    let size=media_chunk_len(total,index)?;let mut file=tokio::fs::File::open(media_path(dir,scope)).await.map_err(|_|"Media storage unavailable.")?;
    file.seek(std::io::SeekFrom::Start(media_frame_offset(index)?)).await.map_err(|_|"Invalid media offset.")?;
    let mut sealed=vec![0u8;size+SCOPED_OVERHEAD];file.read_exact(&mut sealed).await.map_err(|_|"Incomplete media block.")?;
    let bytes=open_scoped(&sealed,&media_frame_slot(scope,index),key,size)?;
    if bytes.len()!=size{return Err("Invalid media block.".into());}Ok(bytes)
}
include!("p2p_photo_dimensions.inc.rs");
async fn media_commit_at(dir:&Path,scope:&str,key:&[u8],total:usize,expected_hash:&str,mime:&str)->Result<(),String>{
    let count=total.div_ceil(P2P_MEDIA_CHUNK);
    let path=media_path(dir,scope);
    let file=tokio::fs::OpenOptions::new().read(true).write(true).open(&path).await.map_err(|_|"Media storage unavailable.")?;
    let expected=total.checked_add(count.checked_mul(SCOPED_OVERHEAD).ok_or("Invalid media size.")?).ok_or("Invalid media size.")? as u64;
    if file.metadata().await.map_err(|_|"Unable to inspect media storage.")?.len()!=expected{return Err("Incomplete or oversized recorded media.".into());}
    let mut digest=ring::digest::Context::new(&ring::digest::SHA256);
    let is_photo=matches!(mime,"image/png"|"image/jpeg"|"image/webp");
    if is_photo&&total>8*1024*1024{return Err("Protected photograph too large.".into());}
    let mut photo=zeroize::Zeroizing::new(Vec::with_capacity(if is_photo{total}else{0}));
    for index in 0..count{
        let bytes=media_read_at(dir,scope,key,total,index).await?;
        if is_photo{photo.extend_from_slice(&bytes);}else if index==0{
            let container=mime.split(';').next().unwrap_or("");
            let ok=match container{"audio/webm"|"video/webm"=>bytes.starts_with(&[0x1a,0x45,0xdf,0xa3]),
                "audio/mp4"|"video/mp4"=>bytes.get(4..8)==Some(b"ftyp"),"audio/ogg"=>bytes.starts_with(b"OggS"),_=>false};
            if !ok{return Err("Recorded media container does not match MIME.".into());}
        }
        digest.update(&bytes);
    }
    let actual:String=digest.finish().as_ref().iter().map(|b|format!("{b:02x}")).collect();
    if actual!=expected_hash{return Err("Recorded media integrity check failed.".into());}
    if is_photo{protected_photo_dimensions(&photo,mime)?;}
    file.sync_all().await.map_err(|_|"Unable to commit encrypted media.")?;Ok(())
}
pub(crate) async fn p2p_media_append(app:&tauri::AppHandle,slot:&str,id:&str,total:usize,index:usize,bytes:&[u8])->Result<(),String>{
    let scope=media_slot(slot,id)?;let key=cache_key()?;media_append_at(&media_dir(app)?,&scope,&key,total,index,bytes).await
}
pub(crate) async fn p2p_media_read(app:&tauri::AppHandle,slot:&str,id:&str,total:usize,index:usize)->Result<Vec<u8>,String>{
    let scope=media_slot(slot,id)?;let key=cache_key()?;media_read_at(&media_dir(app)?,&scope,&key,total,index).await
}
pub(crate) async fn p2p_media_commit(app:&tauri::AppHandle,slot:&str,id:&str,total:usize,hash:&str,mime:&str)->Result<(),String>{
    let scope=media_slot(slot,id)?;let key=cache_key()?;media_commit_at(&media_dir(app)?,&scope,&key,total,hash,mime).await
}
pub(crate) async fn p2p_media_delete(app:&tauri::AppHandle,slot:&str,id:&str)->Result<(),String>{
    let scope=media_slot(slot,id)?;let path=media_path(&media_dir(app)?,&scope);
    match tokio::fs::remove_file(path).await{Ok(())=>Ok(()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),Err(_)=>Err("Unable to remove encrypted media.".into())}
}
#[cfg(test)]
mod p2p_media_storage_tests{
    use super::*;
    #[tokio::test]
    async fn encrypted_media_stream_over_generic_limit_and_bounds(){
        let dir=std::env::temp_dir().join(format!("opencord-recorded-fixture-{}",uuid::Uuid::new_v4()));
        let total:usize=2*1024*1024+777;let scope="synthetic-media";let key=[23u8;32];
        let count=total.div_ceil(P2P_MEDIA_CHUNK);let mut digest=ring::digest::Context::new(&ring::digest::SHA256);
        for i in 0..count{let mut b=vec![(i%251) as u8;media_chunk_len(total,i).unwrap()];if i==0{b[..4].copy_from_slice(&[0x1a,0x45,0xdf,0xa3]);}digest.update(&b);media_append_at(&dir,scope,&key,total,i,&b).await.unwrap();}
        let hash:String=digest.finish().as_ref().iter().map(|b|format!("{b:02x}")).collect();
        media_commit_at(&dir,scope,&key,total,&hash,"audio/webm").await.unwrap();
        assert_eq!(media_read_at(&dir,scope,&key,total,count-1).await.unwrap().len(),777%P2P_MEDIA_CHUNK+((2*1024*1024)%P2P_MEDIA_CHUNK));
        assert!(media_read_at(&dir,scope,&[24u8;32],total,0).await.is_err());
        assert!(media_commit_at(&dir,scope,&key,total,&"0".repeat(64),"audio/webm").await.is_err());
        assert!(media_append_at(&dir,scope,&key,total,0,&vec![0;P2P_MEDIA_CHUNK]).await.is_err());
        assert!(media_chunk_len(P2P_MEDIA_LIMIT+1,0).is_err());assert!(media_chunk_len(P2P_MEDIA_LIMIT,P2P_MEDIA_LIMIT.div_ceil(P2P_MEDIA_CHUNK)-1).is_ok());
        tokio::fs::remove_file(media_path(&dir,scope)).await.unwrap();tokio::fs::remove_dir(dir).await.unwrap();
    }
}


// Protected private OTPs and scoped TTL content keys must never be restored
// from an old backup after authenticated consumption. Unlike community
// storage, this dedicated slot uses strict primary-only reads and atomic
// replacement; interruption/corruption fails closed rather than rolling back.
fn protected_slot(file:&str)->bool{
    scoped_slot_valid(file)&&file.starts_with("protected-")
}
fn protected_open(mut raw:zeroize::Zeroizing<Vec<u8>>,slot:&str,key_bytes:&[u8],max_bytes:usize)->Result<zeroize::Zeroizing<Vec<u8>>,String>{
    use zeroize::Zeroize;
    if !protected_slot(slot)||raw.len()<SCOPED_OVERHEAD||raw.len()>max_bytes.saturating_add(SCOPED_OVERHEAD)||!raw.starts_with(SCOPED_MAGIC){
        return Err("Invalid protected vault record.".into());
    }
    let key=LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305,key_bytes).map_err(|_|"Invalid protected vault key.")?);
    let nonce:[u8;12]=raw[4..16].try_into().map_err(|_|"Invalid protected vault nonce.")?;
    let len=key.open_in_place(Nonce::assume_unique_for_key(nonce),Aad::from(slot.as_bytes()),&mut raw[16..])
        .map_err(|_|"Protected vault authentication failed.")?.len();
    raw.copy_within(16..16+len,0);raw[len..].zeroize();raw.truncate(len);
    Ok(raw)
}
async fn protected_read_bytes(path:&Path,slot:&str,key_bytes:&[u8],max_bytes:usize)->Result<Option<zeroize::Zeroizing<Vec<u8>>>,String>{
    let metadata=match tokio::fs::metadata(path).await{
        Ok(value)=>value,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
        Err(_)=>return Err("Unable to read protected vault.".into()),
    };
    if !metadata.is_file()||metadata.len()>max_bytes.saturating_add(SCOPED_OVERHEAD) as u64{return Err("Protected vault size is invalid.".into());}
    let raw=zeroize::Zeroizing::new(tokio::fs::read(path).await.map_err(|_|"Unable to read protected vault.")?);
    protected_open(raw,slot,key_bytes,max_bytes).map(Some)
}
async fn load_protected_at<T:DeserializeOwned>(dir:&Path,slot:&str,key_bytes:&[u8],max_bytes:usize)->Result<Option<T>,String>{
    if !protected_slot(slot){return Err("Invalid protected vault slot.".into());}
    let path=dir.join(slot);
    match protected_read_bytes(&path,slot,key_bytes,max_bytes).await?{
        Some(plain)=>serde_json::from_slice(&plain).map(Some).map_err(|_|"Invalid protected vault JSON.".into()),
        None=>{
            // Never recover older .bak/.tmp copies of single-use secrets.
            if tokio::fs::try_exists(backup_path(&path)).await.map_err(|_|"Unable to inspect protected vault.")?
                ||tokio::fs::try_exists(temp_path(&path)).await.map_err(|_|"Unable to inspect protected vault.")?{
                return Err("Protected vault interrupted; no secret was restored.".into());
            }
            Ok(None)
        }
    }
}
async fn remove_if_exists(path:&Path)->Result<(),String>{
    match tokio::fs::remove_file(path).await{
        Ok(())=>Ok(()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),
        Err(_)=>Err("Unable to retire protected vault record.".into()),
    }
}
async fn save_protected_at<T:Serialize>(dir:&Path,slot:&str,key_bytes:&[u8],max_bytes:usize,value:&T)->Result<(),String>{
    if !protected_slot(slot){return Err("Invalid protected vault slot.".into());}
    tokio::fs::create_dir_all(dir).await.map_err(|_|"Unable to create protected vault.")?;
    let path=dir.join(slot);let temp=temp_path(&path);let backup=backup_path(&path);
    let existing=protected_read_bytes(&path,slot,key_bytes,max_bytes).await?;
    if existing.is_none()&&(tokio::fs::try_exists(&temp).await.map_err(|_|"Unable to inspect protected vault.")?
        ||tokio::fs::try_exists(&backup).await.map_err(|_|"Unable to inspect protected vault.")?){
        return Err("Protected vault interrupted; no secret was overwritten.".into());
    }
    drop(existing);
    // Strictly remove remnants before committing a new primary. No backup
    // of consumed keys remains available to the loader after success.
    remove_if_exists(&temp).await?;remove_if_exists(&backup).await?;
    let mut nonce=[0u8;12];SystemRandom::new().fill(&mut nonce).map_err(|_|"Unable to generate protected vault nonce.")?;
    let mut sealed=zeroize::Zeroizing::new(Vec::new());sealed.extend(SCOPED_MAGIC);sealed.extend(nonce);
    serde_json::to_writer(&mut *sealed,value).map_err(|_|"Unable to serialize protected vault.")?;
    if sealed.len().saturating_sub(16)>max_bytes{return Err("Protected vault exceeds its storage limit.".into());}
    let key=LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305,key_bytes).map_err(|_|"Invalid protected vault key.")?);
    let tag=key.seal_in_place_separate_tag(Nonce::assume_unique_for_key(nonce),Aad::from(slot.as_bytes()),&mut sealed[16..])
        .map_err(|_|"Unable to encrypt protected vault.")?;
    sealed.extend(tag.as_ref());
    tokio::fs::write(&temp,&sealed[..]).await.map_err(|_|"Unable to write protected vault.")?;
    let handle=tokio::fs::OpenOptions::new().write(true).open(&temp).await.map_err(|_|"Unable to synchronize protected vault.")?;
    handle.sync_all().await.map_err(|_|"Unable to synchronize protected vault.")?;drop(handle);
    // Atomic replacement on the same filesystem; never rename old primary
    // to a recoverable backup, never delete it first. Fail closed on error.
    tokio::fs::rename(&temp,&path).await.map_err(|_|"Unable to commit protected vault.")?;
    #[cfg(unix)]
    {
        let handle=std::fs::File::open(dir).map_err(|_|"Unable to synchronize protected vault directory.")?;
        handle.sync_all().map_err(|_|"Unable to synchronize protected vault directory.")?;
    }
    Ok(())
}
fn protected_dir(app:&tauri::AppHandle)->Result<PathBuf,String>{
    Ok(app.path().app_data_dir().map_err(|_|"Unable to resolve protected vault.")?.join("protected"))
}
pub(crate) async fn load_protected_json<T:DeserializeOwned>(app:&tauri::AppHandle,slot:&str,max_bytes:usize)->Result<Option<T>,String>{
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key=zeroize::Zeroizing::new(cache_key()?);
    load_protected_at(&protected_dir(app)?,slot,&key,max_bytes).await
}
pub(crate) async fn save_protected_json<T:Serialize>(app:&tauri::AppHandle,slot:&str,max_bytes:usize,value:&T)->Result<(),String>{
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let key=zeroize::Zeroizing::new(cache_key()?);
    save_protected_at(&protected_dir(app)?,slot,&key,max_bytes,value).await
}
pub(crate) async fn protected_slot_exists(app:&tauri::AppHandle,slot:&str)->Result<bool,String>{
    if !protected_slot(slot){return Err("Invalid protected vault slot.".into());}
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let path=protected_dir(app)?.join(slot);
    if tokio::fs::try_exists(&path).await.map_err(|_|"Unable to inspect protected vault.")?{return Ok(true);}
    if tokio::fs::try_exists(backup_path(&path)).await.map_err(|_|"Unable to inspect protected vault.")?
        ||tokio::fs::try_exists(temp_path(&path)).await.map_err(|_|"Unable to inspect protected vault.")?{
        return Err("Protected vault interrupted; no secret was restored.".into());
    }
    Ok(false)
}pub(crate) async fn remove_protected_json(app:&tauri::AppHandle,slot:&str)->Result<(),String>{
    if !protected_slot(slot){return Err("Invalid protected vault slot.".into());}
    let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let path=protected_dir(app)?.join(slot);
    remove_if_exists(&temp_path(&path)).await?;remove_if_exists(&backup_path(&path)).await?;remove_if_exists(&path).await
}

#[cfg(test)]
mod protected_storage_tests{
    use super::*;
    #[tokio::test]
    async fn consumed_key_is_never_restored_from_backup(){
        let dir=std::env::temp_dir().join(format!("opencord-protected-fixture-{}",uuid::Uuid::new_v4()));
        let slot="protected-vault-fixture.json";let key=[7u8;32];
        let old=serde_json::json!({"otp":"synthetic-private"});
        save_protected_at(&dir,slot,&key,1024,&old).await.unwrap();
        let old_cipher=tokio::fs::read(dir.join(slot)).await.unwrap();
        save_protected_at(&dir,slot,&key,1024,&serde_json::json!({"retired":true})).await.unwrap();
        assert_eq!(load_protected_at::<serde_json::Value>(&dir,slot,&key,1024).await.unwrap().unwrap(),serde_json::json!({"retired":true}));
        assert!(!tokio::fs::try_exists(backup_path(&dir.join(slot))).await.unwrap());
        assert!(!tokio::fs::try_exists(temp_path(&dir.join(slot))).await.unwrap());
        // A stale valid backup can never revive the consumed private OTP.
        tokio::fs::write(backup_path(&dir.join(slot)),old_cipher).await.unwrap();
        tokio::fs::write(dir.join(slot),b"broken").await.unwrap();
        assert!(load_protected_at::<serde_json::Value>(&dir,slot,&key,1024).await.is_err());
        assert!(save_protected_at(&dir,slot,&key,1024,&serde_json::json!({})).await.is_err());
        for path in [dir.join(slot),backup_path(&dir.join(slot)),temp_path(&dir.join(slot))]{let _=tokio::fs::remove_file(path).await;}
        let _=tokio::fs::remove_dir(&dir).await;
    }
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

#[cfg(test)]
mod scoped_storage_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn encrypted_slot_binding_rejects_plaintext_tampering_and_cross_account_copy() {
        let key = [7u8; 32];
        let value = br#"{"secret":"synthetic-room-secret"}"#;
        let slot = "p2p-rooms-account-a.json";
        let sealed = seal_scoped(value, slot, &key).unwrap();
        assert_ne!(sealed, value);
        assert!(sealed.starts_with(SCOPED_MAGIC));
        assert_eq!(open_scoped(&sealed, slot, &key, 1024).unwrap(), value);
        assert!(open_scoped(&sealed, "p2p-rooms-account-b.json", &key, 1024).is_err());
        assert!(open_scoped(&sealed, slot, &[8;32], 1024).is_err());
        assert!(open_scoped(value, slot, &key, 1024).is_err());
        assert!(open_scoped(&sealed, slot, &key, 8).is_err());
        let mut tampered = sealed;
        *tampered.last_mut().unwrap() ^= 1;
        assert!(open_scoped(&tampered, slot, &key, 1024).is_err());
        assert!(seal_scoped(value, "../outside.json", &key).is_err());
    }

    #[tokio::test]
    async fn encrypted_registry_recovers_complete_first_write_and_rejects_bad_temp_only() {
        let dir = std::env::temp_dir().join(format!("opencord-p2p-first-write-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let slot="p2p-rooms-first-write.json";
        let key=[31u8;32];
        let path=dir.join(slot);
        let temp=temp_path(&path);
        let previous=json!([{"title":"interrupted first write"}]);
        let next=json!([{"title":"next"}]);
        tokio::fs::write(&temp,seal_scoped(&serde_json::to_vec(&previous).unwrap(),slot,&key).unwrap()).await.unwrap();
        assert_eq!(load_scoped_at(&dir,slot,&key,4096).await.unwrap(),Some(previous));
        save_scoped_at(&dir,slot,&key,4096,&next).await.unwrap();
        assert_eq!(load_scoped_at(&dir,slot,&key,4096).await.unwrap(),Some(next.clone()));
        tokio::fs::remove_file(&path).await.unwrap();
        tokio::fs::write(&temp,b"bad temp").await.unwrap();
        assert!(load_scoped_at::<serde_json::Value>(&dir,slot,&key,4096).await.is_err());
        assert!(save_scoped_at(&dir,slot,&key,4096,&next).await.is_err());
        assert_eq!(tokio::fs::read(&temp).await.unwrap(),b"bad temp");
        tokio::fs::remove_file(temp).await.unwrap();
        tokio::fs::remove_dir(dir).await.unwrap();
    }
    #[tokio::test]
    async fn encrypted_registry_recovers_backup_and_never_treats_damage_as_empty() {
        let dir = std::env::temp_dir().join(format!("opencord-p2p-storage-test-{}", uuid::Uuid::new_v4()));
        let slot = "p2p-rooms-synthetic-test.json";
        let key = [19u8;32];
        let old = json!([{"title":"old"}]);
        let fresh = json!([{"title":"fresh"}]);
        assert_eq!(load_scoped_at::<serde_json::Value>(&dir,slot,&key,4096).await.unwrap(),None);
        save_scoped_at(&dir,slot,&key,4096,&old).await.unwrap();
        let path = dir.join(slot);
        let backup = backup_path(&path);
        tokio::fs::rename(&path,&backup).await.unwrap();
        tokio::fs::write(&path,b"not authenticated").await.unwrap();
        assert_eq!(load_scoped_at(&dir,slot,&key,4096).await.unwrap(), Some(old));
        save_scoped_at(&dir,slot,&key,4096,&fresh).await.unwrap();
        assert_eq!(load_scoped_at(&dir,slot,&key,4096).await.unwrap(), Some(fresh.clone()));
        assert!(save_scoped_at(&dir,slot,&key,1,&fresh).await.is_err());
        tokio::fs::write(&path,b"damaged").await.unwrap();
        assert!(load_scoped_at::<serde_json::Value>(&dir,slot,&key,4096).await.is_err());
        assert!(save_scoped_at(&dir,slot,&key,4096,&fresh).await.is_err());
        assert_eq!(tokio::fs::read(&path).await.unwrap(), b"damaged");
        tokio::fs::remove_file(path).await.unwrap();
        tokio::fs::remove_dir(dir).await.unwrap();
    }

    #[tokio::test]
    async fn schedule_storage_is_encrypted_exclusive_and_recovers_claim() {
        let dir=std::env::temp_dir().join(format!("opencord-schedule-synthetic-{}",uuid::Uuid::new_v4()));
        let slot="scheduled-messages-v1-account-a.json";
        let key=[49u8;32];
        let lock=lock_schedule_at(&dir,slot).unwrap();
        assert!(lock_schedule_at(&dir,slot).is_err());
        let old=json!({"v":1,"rows":[{"text":"private synthetic draft","clientId":"stable occurrence","claimId":"first claim"}]});
        save_scoped_at(&dir,slot,&key,4096,&old).await.unwrap();
        let bytes=tokio::fs::read(dir.join(slot)).await.unwrap();
        assert!(bytes.starts_with(SCOPED_MAGIC));
        assert!(!bytes.windows(b"private synthetic draft".len()).any(|x|x==b"private synthetic draft"));
        assert!(open_scoped(&bytes,"scheduled-messages-v1-account-b.json",&key,4096).is_err());
        assert!(open_scoped(&bytes,slot,&[50u8;32],4096).is_err());
        // Interrupted replacement: after releasing the old process handle,
        // reopening reads the previous committed occurrence, not a new ID.
        tokio::fs::rename(dir.join(slot),backup_path(&dir.join(slot))).await.unwrap();
        drop(lock);
        let again=lock_schedule_at(&dir,slot).unwrap();
        assert_eq!(load_schedule_at(&dir,slot,&key,4096).await.unwrap(),Some(old));
        tokio::fs::write(dir.join(slot),b"damaged primary").await.unwrap();
        assert!(load_schedule_at::<serde_json::Value>(&dir,slot,&key,4096).await.is_err());
        tokio::fs::remove_file(dir.join(slot)).await.unwrap();
        drop(again);
        // Exact synthetic test directory, no user data.
        std::fs::remove_file(backup_path(&dir.join(slot))).unwrap();
        std::fs::remove_file(dir.join(format!("{slot}.lock"))).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}

#[cfg(test)]
mod e2ee_preservation_tests {
    use super::*;
    use serde_json::json;
    #[tokio::test]
    async fn encrypted_upgrade_preserves_exact_old_key_state_and_refuses_wrong_key(){
        let dir=std::env::temp_dir().join(format!("opencord-e2ee-synthetic-{}",uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let file="e2ee-sessions.json";let key=[47u8;32];let wrong=[48u8;32];
        let value=json!([{"conversationId":"synthetic","ratchet":{"recvN":12}}]);
        // Original 0.5.4 OCE1 byte format; no credentials or user files.
        let encrypted=encrypt_cache_with_key(&serde_json::to_vec(&value).unwrap(),&key).unwrap();
        tokio::fs::write(dir.join(file),&encrypted).await.unwrap();
        assert_eq!(load_critical_at::<serde_json::Value>(&dir,file,&key).await.unwrap(),Some(value.clone()));
        assert!(load_critical_at::<serde_json::Value>(&dir,file,&wrong).await.is_err());
        assert!(save_critical_at(&dir,file,&wrong,&json!([])).await.is_err());
        assert_eq!(tokio::fs::read(dir.join(file)).await.unwrap(),encrypted);
        // Existing valid data retains normal update behavior.
        save_critical_at(&dir,file,&key,&value).await.unwrap();
        let old=tokio::fs::read(dir.join(file)).await.unwrap();
        tokio::fs::rename(dir.join(file),backup_path(&dir.join(file))).await.unwrap();
        assert_eq!(load_critical_at::<serde_json::Value>(&dir,file,&key).await.unwrap(),Some(value.clone()));
        tokio::fs::write(dir.join(file),b"damaged primary").await.unwrap();
        assert!(load_critical_at::<serde_json::Value>(&dir,file,&key).await.is_err());
        assert!(save_critical_at(&dir,file,&key,&json!([])).await.is_err());
        assert_eq!(tokio::fs::read(backup_path(&dir.join(file))).await.unwrap(),old);
        tokio::fs::remove_file(dir.join(file)).await.unwrap();
        tokio::fs::remove_file(backup_path(&dir.join(file))).await.unwrap();
        tokio::fs::remove_dir(dir).await.unwrap();
    }
    #[test]
    fn encrypted_legacy_state_blocks_new_key_but_fresh_install_does_not(){
        let dir=std::env::temp_dir().join(format!("opencord-e2ee-keycheck-{}",uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("cache")).unwrap();
        assert!(!protected_state_exists(&dir).unwrap());
        let path=dir.join("cache").join("history-cache.json");
        std::fs::write(&path,b"OCE1synthetic").unwrap();
        assert!(protected_state_exists(&dir).unwrap());
        std::fs::remove_file(path).unwrap();
        let path=dir.join("cache").join("device-prekeys.json.bak");
        std::fs::write(&path,b"damaged").unwrap();
        assert!(protected_state_exists(&dir).unwrap());
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir.join("cache")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}

// The attachment forward slot stores only an already-encrypted file and an authenticated,
// encrypted manifest. A complete manifest is the commit point before network transmission.
// A crash before it commits cannot cause delivery; an ambiguous upload keeps both records.
fn forward_dir(app:&tauri::AppHandle)->Result<PathBuf,String>{Ok(app.path().app_data_dir().map_err(|_|"Unable to resolve forward storage.")?.join("forward"))}
pub fn forward_slot_lock(app:&tauri::AppHandle,slot:&str)->Result<std::fs::File,String>{let _=cache_dir(app)?;let _=cache_key()?;lock_schedule_at(&forward_dir(app)?,slot).map_err(|_|"Pending forward storage is busy; retry shortly.".into())}
pub async fn forward_slot_load<T:DeserializeOwned>(app:&tauri::AppHandle,slot:&str)->Result<Option<T>,String>{let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;let _=cache_dir(app)?;let key=cache_key()?;load_scoped_at(&forward_dir(app)?,slot,&key,512*1024).await}
pub fn forward_blob_path(app:&tauri::AppHandle,slot:&str)->Result<PathBuf,String>{if !scoped_slot_valid(slot){return Err("Invalid forward storage slot.".into());}Ok(forward_dir(app)?.join(format!("{slot}.cipher")))}
pub async fn forward_slot_prepare<T:Serialize>(app:&tauri::AppHandle,slot:&str,value:&T,encrypted:&[u8])->Result<(),String>{
 let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;let _=cache_dir(app)?;let key=cache_key()?;let dir=forward_dir(app)?;
 if encrypted.is_empty()||encrypted.len()>100*1024*1024{return Err("Forwarded file exceeds storage limit.".into());}if load_scoped_at::<serde_json::Value>(&dir,slot,&key,512*1024).await?.is_some(){return Err("A pending forward already exists.".into());}
 tokio::fs::create_dir_all(&dir).await.map_err(|_|"Unable to create forward storage.")?;let path=forward_blob_path(app,slot)?;let staging=temp_path(&path);tokio::fs::write(&staging,encrypted).await.map_err(|_|"Unable to prepare encrypted forwarded file.")?;
 let handle=tokio::fs::OpenOptions::new().write(true).open(&staging).await.map_err(|_|"Unable to synchronize forwarded file.")?;handle.sync_all().await.map_err(|_|"Unable to synchronize forwarded file.")?;drop(handle);
 match tokio::fs::remove_file(&path).await{Ok(())=>{},Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},Err(_)=>return Err("Unable to replace incomplete forward.".into())};tokio::fs::rename(&staging,&path).await.map_err(|_|"Unable to commit encrypted forwarded file.")?;
 save_scoped_at(&dir,slot,&key,512*1024,value).await
}
pub async fn forward_slot_clear(app:&tauri::AppHandle,slot:&str)->Result<(),String>{let _guard=CACHE_WRITE_LOCK.get_or_init(||tokio::sync::Mutex::new(())).lock().await;let path=forward_dir(app)?.join(slot);let blob=forward_blob_path(app,slot)?;for candidate in [&path,&backup_path(&path),&temp_path(&path),&blob,&temp_path(&blob)]{match tokio::fs::remove_file(candidate).await{Ok(())=>{},Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},Err(_)=>return Err("Unable to clean completed forward storage.".into())}}Ok(())}

#[cfg(test)]
mod origin_vault_preservation_regression{
    use super::*;
    #[tokio::test]
    async fn switch_round_trip_retains_original_files_and_same_id_does_not_read_other_origin(){
        let dir=std::env::temp_dir().join(format!("oc-vault-origin-test-{}",uuid::Uuid::new_v4()));
        let key=[39u8;32];let a="https://a.example";let b="https://b.example";
        let a_file=crate::bound_vault_filename(a,Some(a),"decrypted-messages.json").unwrap();
        let b_file=crate::bound_vault_filename(b,Some(a),"decrypted-messages.json").unwrap();
        let old=serde_json::json!([{"messageId":"same","conversationId":"same","content":"synthetic-a"}]);
        let new=serde_json::json!([{"messageId":"same","conversationId":"same","content":"synthetic-b"}]);
        save_critical_at(&dir,&a_file,&key,&old).await.unwrap();
        save_critical_at(&dir,"device-signing-key.json",&key,&serde_json::json!({"synthetic":true})).await.unwrap();
        let stored=tokio::fs::read(dir.join(&a_file)).await.unwrap();
        let identity=tokio::fs::read(dir.join("device-signing-key.json")).await.unwrap();
        assert!(load_critical_at::<serde_json::Value>(&dir,&b_file,&key).await.unwrap().is_none());
        save_critical_at(&dir,&b_file,&key,&new).await.unwrap();
        assert_eq!(load_critical_at::<serde_json::Value>(&dir,&b_file,&key).await.unwrap(),Some(new));
        assert_eq!(load_critical_at::<serde_json::Value>(&dir,&a_file,&key).await.unwrap(),Some(old));
        assert_eq!(tokio::fs::read(dir.join(&a_file)).await.unwrap(),stored);
        assert_eq!(tokio::fs::read(dir.join("device-signing-key.json")).await.unwrap(),identity);
        for file in [a_file,b_file,"device-signing-key.json".into()]{tokio::fs::remove_file(dir.join(file)).await.unwrap();}
        tokio::fs::remove_dir(dir).await.unwrap();
    }
}
