//! Signed update-manifest verification. The canonical channel is a GitHub Release
//! asset (manifest.json) signed with the OpenCord Ed25519 key. No network or
//! install happens here: this module verifies a manifest and compares versions.
#![allow(dead_code)]

/// Canonical update channel: signed manifest published as a GitHub Release asset.
pub const DEFAULT_UPDATE_MANIFEST_URL: &str = "https://github.com/akimxree/OpenCord-Windows/releases/latest/download/manifest.json";
/// Public Ed25519 key used to verify the manifest signature (not a secret).
pub const DEFAULT_UPDATE_PUBLIC_KEY: &str = "H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=";

/// Environment variables are a development/override escape hatch only.
pub fn resolve_manifest_url(override_value: Option<String>) -> String {
    override_value
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_UPDATE_MANIFEST_URL.to_string())
}

pub fn resolve_public_key(override_value: Option<String>) -> String {
    override_value
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_UPDATE_PUBLIC_KEY.to_string())
}

use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    pub version: String,
    pub notes: String,
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub pub_date: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub notes: String,
    pub url: String,
    pub sha256: String,
    pub pub_date: String,
}

pub fn manifest_signing_payload(manifest: &UpdateManifest) -> String {
    format!(
        "opencord-update-v1|{}|{}|{}|{}|{}",
        manifest.version, manifest.sha256, manifest.url, manifest.pub_date, manifest.notes
    )
}

fn version_parts(version: &str) -> Result<(u64, u64, u64), String> {
    let text = version.trim().trim_start_matches('v');
    let mut parts = text.split('.');
    let mut values = [0u64; 3];
    for (index, value) in values.iter_mut().enumerate() {
        let Some(part) = parts.next() else { break; };
        let digits: String = part.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        *value = digits.parse::<u64>().map_err(|_| "Некорректная версия обновления.".to_string())?;
        if index == 2 && part.chars().count() != digits.chars().count() { return Err("Некорректная версия обновления.".to_string()); }
    }
    if parts.next().is_some() { return Err("Некорректная версия обновления.".to_string()); }
    Ok((values[0], values[1], values[2]))
}

pub fn verify_and_check(current_version: &str, manifest: &UpdateManifest, public_key_base64: &str) -> Result<UpdateCheck, String> {
    use base64::Engine;
    let key_bytes = base64::engine::general_purpose::STANDARD.decode(public_key_base64.trim()).map_err(|_| "Некорректный публичный ключ обновлений.".to_string())?;
    let signature = base64::engine::general_purpose::STANDARD.decode(manifest.signature.trim()).map_err(|_| "Некорректная подпись манифеста обновлений.".to_string())?;
    if key_bytes.len() != 32 || signature.len() != 64 { return Err("Некорректный формат ключа или подписи обновлений.".to_string()); }
    let payload = manifest_signing_payload(manifest);
    UnparsedPublicKey::new(&ED25519, &key_bytes)
        .verify(payload.as_bytes(), &signature)
        .map_err(|_| "Подпись манифеста обновлений недействительна.".to_string())?;
    let current_parts = version_parts(current_version)?;
    let latest_parts = version_parts(&manifest.version)?;
    Ok(UpdateCheck {
        available: latest_parts > current_parts,
        current_version: current_version.to_string(),
        latest_version: manifest.version.clone(),
        notes: manifest.notes.clone(),
        url: manifest.url.clone(),
        sha256: manifest.sha256.clone(),
        pub_date: manifest.pub_date.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};

    fn signed_manifest(version: &str, notes: &str) -> (UpdateManifest, String) {
        let document = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(document.as_ref()).unwrap();
        let mut manifest = UpdateManifest {
            version: version.to_string(),
            notes: notes.to_string(),
            url: "https://example.invalid/OpenCord.exe".to_string(),
            sha256: "00".repeat(32),
            pub_date: "2026-12-23".to_string(),
            signature: String::new(),
        };
        let payload = manifest_signing_payload(&manifest);
        manifest.signature = base64::engine::general_purpose::STANDARD.encode(pair.sign(payload.as_bytes()).as_ref());
        let public_key = base64::engine::general_purpose::STANDARD.encode(pair.public_key().as_ref());
        (manifest, public_key)
    }

    #[test]
    fn valid_signed_manifest_reports_newer_version() {
        let (manifest, public_key) = signed_manifest("2.0.0", "Release notes");
        let check = verify_and_check("1.9.9", &manifest, &public_key).unwrap();
        assert!(check.available);
        assert_eq!(check.latest_version, "2.0.0");
        assert!(!verify_and_check("2.0.0", &manifest, &public_key).unwrap().available);
        assert!(!verify_and_check("2.1.0", &manifest, &public_key).unwrap().available);
    }

    #[test]
    fn tampered_manifest_or_wrong_key_is_rejected() {
        let (manifest, public_key) = signed_manifest("2.0.0", "Release notes");
        let mut tampered = manifest.clone();
        tampered.notes = "Injected notes".to_string();
        assert!(verify_and_check("1.0.0", &tampered, &public_key).is_err());
        let mut wrong_signature = manifest.clone();
        wrong_signature.signature = base64::engine::general_purpose::STANDARD.encode([0u8; 64]);
        assert!(verify_and_check("1.0.0", &wrong_signature, &public_key).is_err());
        assert!(verify_and_check("1.0.0", &manifest, "AAAA").is_err());
        // Wrong identity key must also fail even with a valid signature shape.
        let document = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        let other = Ed25519KeyPair::from_pkcs8(document.as_ref()).unwrap();
        let other_public = base64::engine::general_purpose::STANDARD.encode(other.public_key().as_ref());
        assert_eq!(UnparsedPublicKey::new(&ED25519, other.public_key().as_ref()).verify(b"x", &[0u8; 64]).is_err(), true);
        assert!(verify_and_check("1.0.0", &manifest, &other_public).is_err());
    }

    #[test]
    fn version_parser_handles_prefix_and_rejects_garbage() {
        assert_eq!(version_parts("v1.2.3").unwrap(), (1, 2, 3));
        assert_eq!(version_parts("1.2").unwrap(), (1, 2, 0));
        assert_eq!(version_parts("1").unwrap(), (1, 0, 0));
        assert!(version_parts("abc").is_err());
        assert!(version_parts("1.2.3.4").is_err());
    }
}
