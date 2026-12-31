//! Linked-device history transfer.
//!
//! The protocol deliberately keeps all plaintext and private keys on clients.
//! A trusted source device encrypts a history/session bundle for one target
//! device, uploads only ciphertext, and the target imports it after proving
//! possession of a short one-time pairing code. The code is stored as a hash.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::{DateTime, Duration, Utc};
use rand::Rng;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::Row;
use uuid::Uuid;

use crate::{error::AppError, state::AppState};

use super::devices::authenticated_device_key;
use super::messages::authenticated_user;

const TRANSFER_TTL_MINUTES: i64 = 10;
const MAX_BUNDLE_BYTES: usize = 6 * 1024 * 1024;
const SIGNING_PREFIX: &str = "opencord-history-transfer-v1";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSigningFields {
    pub id: Uuid,
    pub code_hash: String,
    pub source_device_id: Uuid,
    pub target_device_id: Uuid,
    pub ephemeral_public: String,
    pub nonce: String,
    pub ciphertext_sha256: String,
}

/// Canonical bytes signed by the trusted source device and verified by both
/// the server and the target device. Keeping this in one function prevents the
/// two sides from drifting on field order or separators.
pub fn signing_payload(fields: &TransferSigningFields) -> String {
    format!(
        "{SIGNING_PREFIX}|{}|{}|{}|{}|{}|{}|{}",
        fields.id, fields.code_hash, fields.source_device_id, fields.target_device_id,
        fields.ephemeral_public, fields.nonce, fields.ciphertext_sha256
    )
}

fn normalize_code(raw: &str) -> String {
    raw.chars().filter(|ch| ch.is_ascii_digit()).collect()
}

pub fn code_hash(raw_code: &str) -> String {
    let normalized = normalize_code(raw_code);
    hex::encode(Sha256::digest(normalized.as_bytes()))
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn decode_exact(value: &str, length: usize) -> Option<Vec<u8>> {
    let bytes = B64.decode(value.trim()).ok()?;
    (bytes.len() == length).then_some(bytes)
}

async fn active_device(state: &AppState, user_id: Uuid, device_key: Uuid) -> Result<(Uuid, Option<String>, Option<String>, String), AppError> {
    let row = sqlx::query(
        "SELECT id, public_key, x25519_identity_public, name FROM devices \
         WHERE user_id=$1 AND device_key=$2 AND revoked_at IS NULL"
    ).bind(user_id).bind(device_key).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::BadRequest)?;
    Ok((
        row.try_get("id").map_err(|_| AppError::Internal)?,
        row.try_get("public_key").map_err(|_| AppError::Internal)?,
        row.try_get("x25519_identity_public").map_err(|_| AppError::Internal)?,
        row.try_get("name").map_err(|_| AppError::Internal)?,
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferStartDto {
    pub id: Uuid,
    pub code: String,
    pub expires_at: DateTime<Utc>,
    pub source_device_id: Uuid,
    pub target_device_id: Uuid,
    pub target_device_name: String,
    pub target_identity_key_public: String,
}

#[derive(Deserialize)]
pub struct TransferStartInput { pub target_device_id: Uuid }

pub async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TransferStartInput>,
) -> Result<Json<TransferStartDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let source_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (source_id, _, _, _) = active_device(&state, user_id, source_key).await?;
    let target = sqlx::query(
        "SELECT id, name, x25519_identity_public FROM devices \
         WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL"
    ).bind(input.target_device_id).bind(user_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::NotFound)?;
    let target_id: Uuid = target.try_get("id").map_err(|_| AppError::Internal)?;
    if target_id == source_id { return Err(AppError::BadRequest); }
    let target_name: String = target.try_get("name").map_err(|_| AppError::Internal)?;
    let target_identity: Option<String> = target.try_get("x25519_identity_public").map_err(|_| AppError::Internal)?;
    let target_identity = target_identity.ok_or(AppError::BadRequest)?;
    decode_exact(&target_identity, 32).ok_or(AppError::BadRequest)?;

    let expires_at = Utc::now() + Duration::minutes(TRANSFER_TTL_MINUTES);
    let mut last_error = None;
    for _ in 0..5 {
        let code = format!("{:08}", rand::thread_rng().gen_range(0..100_000_000u32));
        let id = Uuid::new_v4();
        let result = sqlx::query(
            "INSERT INTO device_history_transfers \
             (id,user_id,source_device_id,target_device_id,code_hash,expires_at) \
             VALUES ($1,$2,$3,$4,$5,$6)"
        ).bind(id).bind(user_id).bind(source_id).bind(target_id).bind(code_hash(&code)).bind(expires_at)
            .execute(&state.db).await;
        match result {
            Ok(_) => return Ok(Json(TransferStartDto {
                id, code, expires_at, source_device_id: source_id, target_device_id: target_id,
                target_device_name: target_name, target_identity_key_public: target_identity,
            })),
            Err(error) => last_error = Some(error),
        }
    }
    tracing::error!(error = ?last_error, "history transfer start failed");
    Err(AppError::Internal)
}

#[derive(Deserialize)]
pub struct TransferClaimInput { pub code: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferClaimDto {
    pub id: Uuid,
    pub source_device_id: Uuid,
    pub source_device_name: String,
    pub source_public_key: String,
    pub expires_at: DateTime<Utc>,
}

pub async fn claim(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TransferClaimInput>,
) -> Result<Json<TransferClaimDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let target_key = authenticated_device_key(&state,&headers,user_id).await?;
    let limiter_key = format!("history-transfer-claim:{user_id}");
    if !state.login_limiter.try_acquire(&limiter_key) { return Err(AppError::TooManyRequests); }
    let normalized = normalize_code(&input.code);
    if normalized.len() != 8 { return Err(AppError::BadRequest); }
    let (target_id, _, _, _) = active_device(&state, user_id, target_key).await?;
    let hash = code_hash(&normalized);
    let row = sqlx::query(
        "UPDATE device_history_transfers SET claimed_at=now(), claimed_by_device_id=$1 \
         WHERE user_id=$2 AND target_device_id=$1 AND code_hash=$3 AND claimed_at IS NULL \
           AND revoked_at IS NULL AND expires_at > now() \
         RETURNING id, source_device_id, expires_at"
    ).bind(target_id).bind(user_id).bind(hash).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::Forbidden)?;
    let transfer_id: Uuid = row.try_get("id").map_err(|_| AppError::Internal)?;
    let source_id: Uuid = row.try_get("source_device_id").map_err(|_| AppError::Internal)?;
    let expires_at: DateTime<Utc> = row.try_get("expires_at").map_err(|_| AppError::Internal)?;
    let source: (String, Option<String>) = sqlx::query_as("SELECT name, public_key FROM devices WHERE id=$1")
        .bind(source_id).fetch_one(&state.db).await.map_err(|_| AppError::Internal)?;
    Ok(Json(TransferClaimDto {
        id: transfer_id, source_device_id: source_id, source_device_name: source.0,
        source_public_key: source.1.ok_or(AppError::NotFound)?, expires_at,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleUploadInput {
    pub ephemeral_public: String,
    pub nonce: String,
    pub signature: String,
    pub ciphertext: String,
}

pub async fn upload_bundle(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<BundleUploadInput>,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let source_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (source_id, source_public_key, _, _) = active_device(&state, user_id, source_key).await?;
    let ephemeral = decode_exact(&input.ephemeral_public, 32).ok_or(AppError::BadRequest)?;
    let _nonce = decode_exact(&input.nonce, 12).ok_or(AppError::BadRequest)?;
    let signature = decode_exact(&input.signature, 64).ok_or(AppError::BadRequest)?;
    let ciphertext = B64.decode(input.ciphertext.trim()).map_err(|_| AppError::BadRequest)?;
    if ciphertext.len() < 16 || ciphertext.len() > MAX_BUNDLE_BYTES { return Err(AppError::BadRequest); }
    let _ = ephemeral;
    let source_public_key = source_public_key.ok_or(AppError::BadRequest)?;
    let source_public = decode_exact(&source_public_key, 32).ok_or(AppError::BadRequest)?;

    let row = sqlx::query(
        "SELECT target_device_id, code_hash FROM device_history_transfers \
         WHERE id=$1 AND user_id=$2 AND source_device_id=$3 \
           AND revoked_at IS NULL AND expires_at > now()"
    ).bind(id).bind(user_id).bind(source_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::NotFound)?;
    let target_id: Uuid = row.try_get("target_device_id").map_err(|_| AppError::Internal)?;
    let code_digest: String = row.try_get("code_hash").map_err(|_| AppError::Internal)?;
    let ciphertext_sha256 = sha256_hex(&ciphertext);
    let payload = signing_payload(&TransferSigningFields {
        id, code_hash: code_digest, source_device_id: source_id, target_device_id: target_id,
        ephemeral_public: input.ephemeral_public.trim().to_string(), nonce: input.nonce.trim().to_string(),
        ciphertext_sha256: ciphertext_sha256.clone(),
    });
    UnparsedPublicKey::new(&ED25519, &source_public).verify(payload.as_bytes(), &signature).map_err(|_| AppError::BadRequest)?;

    let updated = sqlx::query(
        "UPDATE device_history_transfers SET ephemeral_public=$1, nonce=$2, signature=$3, \
           ciphertext=$4, ciphertext_sha256=$5 WHERE id=$6 AND source_device_id=$7 AND revoked_at IS NULL AND completed_at IS NULL AND expires_at>now()"
    ).bind(input.ephemeral_public.trim()).bind(input.nonce.trim()).bind(input.signature.trim())
        .bind(&ciphertext).bind(&ciphertext_sha256).bind(id).bind(source_id)
         .execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if updated.rows_affected()==0 { return Err(AppError::NotFound); }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleDownloadDto {
    pub id: Uuid,
    pub source_device_id: Uuid,
    pub target_device_id: Uuid,
    pub source_public_key: String,
    pub code_hash: String,
    pub ephemeral_public: String,
    pub nonce: String,
    pub signature: String,
    pub ciphertext: String,
    pub ciphertext_sha256: String,
}

/// The target may download a bundle only after claiming this specific transfer
/// with its own authenticated device header. The raw code is never returned.
pub async fn download_bundle(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<BundleDownloadDto>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let target_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (target_id, _, _, _) = active_device(&state, user_id, target_key).await?;
    let row = sqlx::query(
        "SELECT t.source_device_id, t.target_device_id, t.code_hash, t.ephemeral_public, t.nonce, \
                t.signature, t.ciphertext, t.ciphertext_sha256, s.public_key \
         FROM device_history_transfers t JOIN devices s ON s.id=t.source_device_id \
         WHERE t.id=$1 AND t.user_id=$2 AND t.target_device_id=$3 \
           AND t.claimed_by_device_id=$3 AND t.claimed_at IS NOT NULL \
           AND t.revoked_at IS NULL AND t.completed_at IS NULL AND t.expires_at > now()"
    ).bind(id).bind(user_id).bind(target_id).fetch_optional(&state.db).await.map_err(|_| AppError::Internal)?
        .ok_or(AppError::NotFound)?;
    let ciphertext: Option<Vec<u8>> = row.try_get("ciphertext").map_err(|_| AppError::Internal)?;
    let ciphertext = ciphertext.ok_or(AppError::NotFound)?;
    Ok(Json(BundleDownloadDto {
        id,
        source_device_id: row.try_get("source_device_id").map_err(|_| AppError::Internal)?,
        target_device_id: row.try_get("target_device_id").map_err(|_| AppError::Internal)?,
        source_public_key: row.try_get("public_key").map_err(|_| AppError::Internal)?,
        code_hash: row.try_get("code_hash").map_err(|_| AppError::Internal)?,
        ephemeral_public: row.try_get::<Option<String>, _>("ephemeral_public").map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?,
        nonce: row.try_get::<Option<String>, _>("nonce").map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?,
        signature: row.try_get::<Option<String>, _>("signature").map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?,
        ciphertext: B64.encode(&ciphertext),
        ciphertext_sha256: row.try_get::<Option<String>, _>("ciphertext_sha256").map_err(|_| AppError::Internal)?.ok_or(AppError::NotFound)?,
    }))
}

/// Called by the target after importing the bundle. Clearing the ciphertext
/// makes the transfer one-shot and limits the lifetime of retained data.
pub async fn complete(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let target_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (target_id, _, _, _) = active_device(&state, user_id, target_key).await?;
    let result = sqlx::query(
        "UPDATE device_history_transfers SET completed_at=now(), ciphertext=NULL \
         WHERE id=$1 AND user_id=$2 AND claimed_by_device_id=$3 AND revoked_at IS NULL AND completed_at IS NULL"
    ).bind(id).bind(user_id).bind(target_id).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn revoke(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let device_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (device_id, _, _, _) = active_device(&state, user_id, device_key).await?;
    let result = sqlx::query(
        "UPDATE device_history_transfers SET revoked_at=now(), ciphertext=NULL \
         WHERE id=$1 AND user_id=$2 AND (source_device_id=$3 OR target_device_id=$3 OR claimed_by_device_id=$3) \
           AND revoked_at IS NULL"
    ).bind(id).bind(user_id).bind(device_id).execute(&state.db).await.map_err(|_| AppError::Internal)?;
    if result.rows_affected() == 0 { return Err(AppError::NotFound); }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferStatusDto {
    pub id: Uuid,
    pub role: &'static str,
    pub source_device_id: Uuid,
    pub target_device_id: Uuid,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub claimed: bool,
    pub completed: bool,
    pub revoked: bool,
    pub has_bundle: bool,
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<TransferStatusDto>>, AppError> {
    let user_id = authenticated_user(&state, &headers).await?;
    let device_key = authenticated_device_key(&state,&headers,user_id).await?;
    let (device_id, _, _, _) = active_device(&state, user_id, device_key).await?;
    let rows = sqlx::query(
        "SELECT id, source_device_id, target_device_id, created_at, expires_at, claimed_at, \
                completed_at, revoked_at, ciphertext IS NOT NULL AS has_bundle \
         FROM device_history_transfers \
         WHERE user_id=$1 AND (source_device_id=$2 OR target_device_id=$2) \
         ORDER BY created_at DESC LIMIT 50"
    ).bind(user_id).bind(device_id).fetch_all(&state.db).await.map_err(|_| AppError::Internal)?;
    let items = rows.into_iter().map(|row| {
        let source_id: Uuid = row.try_get("source_device_id").map_err(|_| AppError::Internal)?;
        let claimed_at: Option<DateTime<Utc>> = row.try_get("claimed_at").map_err(|_| AppError::Internal)?;
        Ok(TransferStatusDto {
            id: row.try_get("id").map_err(|_| AppError::Internal)?,
            role: if source_id == device_id { "source" } else { "target" },
            source_device_id: source_id,
            target_device_id: row.try_get("target_device_id").map_err(|_| AppError::Internal)?,
            created_at: row.try_get("created_at").map_err(|_| AppError::Internal)?,
            expires_at: row.try_get("expires_at").map_err(|_| AppError::Internal)?,
            claimed: claimed_at.is_some(),
            completed: row.try_get::<Option<DateTime<Utc>>, _>("completed_at").map_err(|_| AppError::Internal)?.is_some(),
            revoked: row.try_get::<Option<DateTime<Utc>>, _>("revoked_at").map_err(|_| AppError::Internal)?.is_some(),
            has_bundle: row.try_get("has_bundle").map_err(|_| AppError::Internal)?,
        })
    }).collect::<Result<Vec<_>, AppError>>()?;
    Ok(Json(items))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_hash_normalizes_digits_and_is_stable() {
        assert_eq!(code_hash("1234-5678"), code_hash("12345678"));
        assert_ne!(code_hash("12345678"), code_hash("12345679"));
        assert_eq!(code_hash("12345678").len(), 64);
    }

    #[test]
    fn signing_payload_has_explicit_order_and_transfer_binding() {
        let fields = TransferSigningFields {
            id: Uuid::nil(), code_hash: "aa".into(), source_device_id: Uuid::nil(),
            target_device_id: Uuid::nil(), ephemeral_public: "ep".into(), nonce: "n".into(),
            ciphertext_sha256: "bb".into(),
        };
        let payload = signing_payload(&fields);
        assert!(payload.starts_with("opencord-history-transfer-v1|00000000-0000-0000-0000-000000000000|aa|"));
        assert!(payload.ends_with("|ep|n|bb"));
    }
}
