//! E2EE cryptographic core (Stage 5.5): X3DH shared-secret derivation and
//! ChaCha20-Poly1305 message encryption. Kept separate from Tauri commands so
//! it can be unit-tested without a desktop session.
#![allow(dead_code)]

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305};
use ring::hkdf::{Salt, HKDF_SHA256, KeyType};
use ring::hmac;
use ring::digest::{digest, SHA256};
use x25519_dalek::{PublicKey, StaticSecret};

const X3DH_INFO: &[u8] = b"opencord-x3dh-v1";

struct X3dhKeyType;
impl KeyType for X3dhKeyType {
    fn len(&self) -> usize { 32 }
}

fn dh(private: &[u8; 32], public: &[u8; 32]) -> [u8; 32] {
    let secret = StaticSecret::from(*private);
    let peer = PublicKey::from(*public);
    *secret.diffie_hellman(&peer).as_bytes()
}

/// Derives the initiator's X3DH shared secret. DH4 is included only when a
/// one-time prekey is available.
pub fn initiator_shared_secret(
    identity_private: &[u8; 32],
    ephemeral_private: &[u8; 32],
    peer_identity_public: &[u8; 32],
    peer_signed_prekey_public: &[u8; 32],
    peer_one_time_prekey_public: Option<&[u8; 32]>,
) -> Result<[u8; 32], String> {
    let mut ikm = Vec::with_capacity(128);
    ikm.extend_from_slice(&dh(identity_private, peer_signed_prekey_public));
    ikm.extend_from_slice(&dh(ephemeral_private, peer_identity_public));
    ikm.extend_from_slice(&dh(ephemeral_private, peer_signed_prekey_public));
    if let Some(one_time) = peer_one_time_prekey_public {
        ikm.extend_from_slice(&dh(ephemeral_private, one_time));
    }
    derive(&ikm)
}

/// Derives the responder's matching X3DH shared secret from the private keys
/// that were published as bundle (signed prekey and optional OTP).
pub fn responder_shared_secret(
    identity_private: &[u8; 32],
    signed_prekey_private: &[u8; 32],
    one_time_prekey_private: Option<&[u8; 32]>,
    initiator_identity_public: &[u8; 32],
    initiator_ephemeral_public: &[u8; 32],
) -> Result<[u8; 32], String> {
    let mut ikm = Vec::with_capacity(128);
    ikm.extend_from_slice(&dh(signed_prekey_private, initiator_identity_public));
    ikm.extend_from_slice(&dh(identity_private, initiator_ephemeral_public));
    ikm.extend_from_slice(&dh(signed_prekey_private, initiator_ephemeral_public));
    if let Some(one_time) = one_time_prekey_private {
        ikm.extend_from_slice(&dh(one_time, initiator_ephemeral_public));
    }
    derive(&ikm)
}

fn derive(ikm: &[u8]) -> Result<[u8; 32], String> {
    let salt = Salt::new(HKDF_SHA256, &[0u8; 32]);
    let prk = salt.extract(ikm);
    let okm = prk.expand(&[X3DH_INFO], X3dhKeyType).map_err(|_| "HKDF expand failed".to_string())?;
    let mut key = [0u8; 32];
    okm.fill(&mut key).map_err(|_| "HKDF fill failed".to_string())?;
    Ok(key)
}

/// Derives the two directional symmetric chain keys from the X3DH root key.
/// The X3DH initiator sends on chain A and receives on chain B; the responder
/// uses the opposite orientation. Each side erases old chain keys after use.
pub fn directional_chains(shared: &[u8; 32], initiator: bool) -> Result<([u8; 32], [u8; 32]), String> {
    let salt = Salt::new(HKDF_SHA256, &[0u8; 32]);
    let prk = salt.extract(shared);
    let mut a = [0u8; 32];
    let mut b = [0u8; 32];
    prk.expand(&[b"opencord-chain-a-v1"], X3dhKeyType).map_err(|_| "HKDF expand failed".to_string())?.fill(&mut a).map_err(|_| "HKDF fill failed".to_string())?;
    prk.expand(&[b"opencord-chain-b-v1"], X3dhKeyType).map_err(|_| "HKDF expand failed".to_string())?.fill(&mut b).map_err(|_| "HKDF fill failed".to_string())?;
    Ok(if initiator { (a, b) } else { (b, a) })
}

fn hmac_sha256(key: &[u8; 32], data: &[u8]) -> [u8; 32] {
    let key = hmac::Key::new(hmac::HMAC_SHA256, key);
    let tag = hmac::sign(&key, data);
    let mut out = [0u8; 32];
    out.copy_from_slice(tag.as_ref());
    out
}

/// Advances a sending chain: returns the current message key and the next chain key.
/// The old chain key must not be retained for forward secrecy.
pub fn chain_step(chain_key: &[u8; 32]) -> ([u8; 32], [u8; 32]) {
    (hmac_sha256(chain_key, b"opencord-msg-key-v1"), hmac_sha256(chain_key, b"opencord-chain-step-v1"))
}

/// Double Ratchet DH step: mixes a fresh Diffie-Hellman output into the root
/// key and derives a new receiving/sending chain key. Both outputs are
/// independent; callers must erase the old root key after the step.
pub fn root_ratchet(root_key: &[u8; 32], dh_output: &[u8; 32]) -> Result<([u8; 32], [u8; 32]), String> {
    let salt = Salt::new(HKDF_SHA256, root_key);
    let prk = salt.extract(dh_output);
    let info: [&[u8]; 1] = [b"opencord-dh-ratchet-v1"];
    let new_root = prk.expand(&info, X3dhKeyType).map_err(|_| "HKDF expand failed".to_string())?.fill_to_32().map_err(|_| "HKDF fill failed".to_string())?;
    let new_chain = prk.expand(&[b"opencord-dh-chain-v1"], X3dhKeyType).map_err(|_| "HKDF expand failed".to_string())?.fill_to_32().map_err(|_| "HKDF fill failed".to_string())?;
    Ok((new_root, new_chain))
}

/// Maximum gap (in messages) the receiver will skip and cache keys for.
pub const MAX_SKIP: u64 = 500;

/// Stateful symmetric chain ratchet: separate send/receive HMAC chains with
/// counters and a bounded skipped-message-key cache for out-of-order delivery.
#[derive(Clone)]
pub struct SymmetricRatchet {
    send_chain: [u8; 32],
    recv_chain: [u8; 32],
    send_seq: u64,
    recv_seq: u64,
    skipped_keys: Vec<(u64, [u8; 32])>,
}

impl SymmetricRatchet {
    pub fn new(shared: &[u8; 32], initiator: bool) -> Result<Self, String> {
        let (send_chain, recv_chain) = directional_chains(shared, initiator)?;
        Ok(Self { send_chain, recv_chain, send_seq: 0, recv_seq: 0, skipped_keys: Vec::new() })
    }

    /// Returns the sequence number and message key for the next outgoing message,
    /// advancing (and discarding) the sending chain key.
    pub fn next_send_key(&mut self) -> (u64, [u8; 32]) {
        let (message_key, next_chain) = chain_step(&self.send_chain);
        let seq = self.send_seq;
        self.send_chain = next_chain;
        self.send_seq += 1;
        (seq, message_key)
    }

    pub fn send_seq(&self) -> u64 { self.send_seq }
    pub fn recv_seq(&self) -> u64 { self.recv_seq }
    pub fn skipped_len(&self) -> usize { self.skipped_keys.len() }

    /// Gets the message key for an incoming sequence number. Messages older
    /// than the current receive counter must be in the skipped-key cache.
    pub fn receive_key(&mut self, seq: u64) -> Result<[u8; 32], String> {
        if seq < self.recv_seq {
            let position = self.skipped_keys.iter().position(|(stored, _)| *stored == seq)
                .ok_or_else(|| "Message key is no longer available".to_string())?;
            return Ok(self.skipped_keys.remove(position).1);
        }
        if seq - self.recv_seq > MAX_SKIP {
            return Err("Message is too far ahead of the ratchet".to_string());
        }
        while self.recv_seq < seq {
            let (message_key, next_chain) = chain_step(&self.recv_chain);
            self.skipped_keys.push((self.recv_seq, message_key));
            self.recv_chain = next_chain;
            self.recv_seq += 1;
        }
        let (message_key, next_chain) = chain_step(&self.recv_chain);
        self.recv_chain = next_chain;
        self.recv_seq += 1;
        Ok(message_key)
    }

    pub fn snapshot(&self) -> RatchetSnapshot {
        use base64::Engine;
        let e = base64::engine::general_purpose::STANDARD;
        RatchetSnapshot {
            send_chain: e.encode(self.send_chain),
            recv_chain: e.encode(self.recv_chain),
            send_seq: self.send_seq,
            recv_seq: self.recv_seq,
            skipped_keys: self.skipped_keys.iter().map(|(seq, key)| RatchetSkippedKey { seq: *seq, key: e.encode(key) }).collect(),
        }
    }

    pub fn from_snapshot(snapshot: &RatchetSnapshot) -> Result<Self, String> {
        use base64::Engine;
        let d = base64::engine::general_purpose::STANDARD;
        let decode = |value: &str| -> Result<[u8; 32], String> {
            let bytes = d.decode(value).map_err(|_| "Ratchet key is malformed".to_string())?;
            bytes.try_into().map_err(|_| "Ratchet key length is invalid".to_string())
        };
        let mut skipped_keys = Vec::with_capacity(snapshot.skipped_keys.len());
        for item in &snapshot.skipped_keys { skipped_keys.push((item.seq, decode(&item.key)?)); }
        Ok(Self { send_chain: decode(&snapshot.send_chain)?, recv_chain: decode(&snapshot.recv_chain)?, send_seq: snapshot.send_seq, recv_seq: snapshot.recv_seq, skipped_keys })
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RatchetSnapshot {
    pub send_chain: String,
    pub recv_chain: String,
    pub send_seq: u64,
    pub recv_seq: u64,
    pub skipped_keys: Vec<RatchetSkippedKey>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RatchetSkippedKey {
    pub seq: u64,
    pub key: String,
}

trait Fill32 {
    fn fill_to_32(self) -> Result<[u8; 32], ring::error::Unspecified>;
}
impl Fill32 for ring::hkdf::Okm<'_, X3dhKeyType> {
    fn fill_to_32(self) -> Result<[u8; 32], ring::error::Unspecified> {
        let mut out = [0u8; 32];
        self.fill(&mut out)?;
        Ok(out)
    }
}

/// 60-digit Signal-style safety number for manual key verification. Both
/// participants compute the same value regardless of argument order.
pub fn safety_number(
    user_a: &str,
    identity_a: &[u8],
    user_b: &str,
    identity_b: &[u8],
) -> String {
    let mut left = (user_a, identity_a);
    let mut right = (user_b, identity_b);
    if left > right { std::mem::swap(&mut left, &mut right); }
    let mut input = Vec::with_capacity(left.0.len() + left.1.len() + right.0.len() + right.1.len() + 20);
    input.extend_from_slice(b"opencord-safety-v1");
    input.extend_from_slice(left.0.as_bytes());
    input.extend_from_slice(left.1);
    input.extend_from_slice(right.0.as_bytes());
    input.extend_from_slice(right.1);
    let first = digest(&SHA256, &input);
    let mut second_input = input.clone();
    second_input.extend_from_slice(first.as_ref());
    second_input.extend_from_slice(b"opencord-safety-v1-extend");
    let second = digest(&SHA256, &second_input);
    let mut bytes = Vec::with_capacity(64);
    bytes.extend_from_slice(first.as_ref());
    bytes.extend_from_slice(second.as_ref());
    let mut groups = Vec::with_capacity(12);
    for chunk in bytes.chunks(5).take(12) {
        let mut value = 0u64;
        for byte in chunk { value = (value << 8) | u64::from(*byte); }
        groups.push(format!("{:05}", value % 100_000));
    }
    groups.join(" ")
}

/// Encrypts a message with ChaCha20-Poly1305. Caller must supply a unique
/// nonce (e.g. random 96-bit value) for each key; `aad` is authenticated but
/// not encrypted (conversation id, sender device, message id, etc.).
pub fn encrypt_message(key: &[u8; 32], nonce: &[u8; 12], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key).map_err(|_| "Invalid AEAD key".to_string())?);
    let mut in_out = plaintext.to_vec();
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(*nonce), Aad::from(aad), &mut in_out)
        .map_err(|_| "Encryption failed".to_string())?;
    Ok(in_out)
}

pub fn decrypt_message(key: &[u8; 32], nonce: &[u8; 12], aad: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, String> {
    let key = LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305, key).map_err(|_| "Invalid AEAD key".to_string())?);
    let mut in_out = ciphertext.to_vec();
    let plaintext = key.open_in_place(Nonce::assume_unique_for_key(*nonce), Aad::from(aad), &mut in_out)
        .map_err(|_| "Ciphertext authentication failed".to_string())?;
    Ok(plaintext.to_vec())
}

/// Text message envelope stored as the server-visible `content` string.
pub const ENVELOPE_PREFIX: &str = "OCE2E1:";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct EnvelopeJson {
    v: u8,
    n: String,
    c: String,
}

pub fn message_aad(conversation_id: &str, sender_device_id: &str) -> Vec<u8> {
    format!("opencord-msg-v1|{conversation_id}|{sender_device_id}").into_bytes()
}

/// Encrypts a plaintext message into a self-describing envelope with a fresh
/// random 96-bit nonce. The server stores it as an opaque `content` string.
pub fn encrypt_envelope(key: &[u8; 32], conversation_id: &str, sender_device_id: &str, plaintext: &str) -> Result<String, String> {
    use base64::Engine;
    let mut nonce = [0u8; 12];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut nonce)
        .map_err(|_| "Nonce generation failed".to_string())?;
    let ciphertext = encrypt_message(key, &nonce, &message_aad(conversation_id, sender_device_id), plaintext.as_bytes())?;
    let body = EnvelopeJson {
        v: 1,
        n: base64::engine::general_purpose::STANDARD.encode(nonce),
        c: base64::engine::general_purpose::STANDARD.encode(ciphertext),
    };
    Ok(format!("{ENVELOPE_PREFIX}{}", serde_json::to_string(&body).map_err(|_| "Envelope encoding failed".to_string())?))
}

/// Returns `Ok(None)` for plaintext/legacy messages, `Ok(Some(text))` for a
/// valid decrypted envelope, and `Err` for a tampered/misbound envelope.
pub fn decrypt_envelope(key: &[u8; 32], conversation_id: &str, sender_device_id: &str, content: &str) -> Result<Option<String>, String> {
    use base64::Engine;
    let Some(json) = content.strip_prefix(ENVELOPE_PREFIX) else { return Ok(None); };
    let body: EnvelopeJson = serde_json::from_str(json).map_err(|_| "Envelope is malformed".to_string())?;
    if body.v != 1 { return Err("Unsupported envelope version".to_string()); }
    let nonce_bytes = base64::engine::general_purpose::STANDARD.decode(body.n.as_bytes()).map_err(|_| "Envelope nonce is malformed".to_string())?;
    let nonce: [u8; 12] = nonce_bytes.try_into().map_err(|_| "Envelope nonce length is invalid".to_string())?;
    let ciphertext = base64::engine::general_purpose::STANDARD.decode(body.c.as_bytes()).map_err(|_| "Envelope ciphertext is malformed".to_string())?;
    let plaintext = decrypt_message(key, &nonce, &message_aad(conversation_id, sender_device_id), &ciphertext)?;
    String::from_utf8(plaintext).map(Some).map_err(|_| "Decrypted message is not UTF-8".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn public(private: &[u8; 32]) -> [u8; 32] {
        *PublicKey::from(&StaticSecret::from(*private)).as_bytes()
    }

    #[test]
    fn initiator_and_responder_derive_same_secret_with_otp() {
        let ik_a = [1u8; 32];
        let ek_a = [2u8; 32];
        let ik_b = [3u8; 32];
        let spk_b = [4u8; 32];
        let opk_b = [5u8; 32];
        let initiator = initiator_shared_secret(&ik_a, &ek_a, &public(&ik_b), &public(&spk_b), Some(&public(&opk_b))).unwrap();
        let responder = responder_shared_secret(&ik_b, &spk_b, Some(&opk_b), &public(&ik_a), &public(&ek_a)).unwrap();
        assert_eq!(initiator, responder);
    }

    #[test]
    fn shared_secret_without_otp_and_tampered_public_key() {
        let ik_a = [11u8; 32];
        let ek_a = [12u8; 32];
        let ik_b = [13u8; 32];
        let spk_b = [14u8; 32];
        let initiator = initiator_shared_secret(&ik_a, &ek_a, &public(&ik_b), &public(&spk_b), None).unwrap();
        let responder = responder_shared_secret(&ik_b, &spk_b, None, &public(&ik_a), &public(&ek_a)).unwrap();
        assert_eq!(initiator, responder);
        let mut wrong_peer = public(&ik_b);
        wrong_peer[0] ^= 1;
        let wrong = initiator_shared_secret(&ik_a, &ek_a, &wrong_peer, &public(&spk_b), None).unwrap();
        assert_ne!(initiator, wrong);
    }

    #[test]
    fn aead_roundtrip_and_aad_binding() {
        let key = [7u8; 32];
        let nonce = [9u8; 12];
        let aad = b"conv:1|device:a|message:42";
        let sealed = encrypt_message(&key, &nonce, aad, b"hello OpenCord").unwrap();
        assert_eq!(decrypt_message(&key, &nonce, aad, &sealed).unwrap(), b"hello OpenCord");
        assert!(decrypt_message(&key, &nonce, b"other-aad", &sealed).is_err());
        let mut tampered = sealed;
        tampered[0] ^= 1;
        assert!(decrypt_message(&key, &nonce, aad, &tampered).is_err());
    }

    #[test]
    fn envelope_roundtrip_and_binding_to_conversation_and_device() {
        let key = [21u8; 32];
        let envelope = encrypt_envelope(&key, "conv-1", "device-a", "секретный текст").unwrap();
        assert!(envelope.starts_with(ENVELOPE_PREFIX));
        assert!(!envelope.contains("секретный текст"));
        assert_eq!(decrypt_envelope(&key, "conv-1", "device-a", &envelope).unwrap().as_deref(), Some("секретный текст"));
        assert!(decrypt_envelope(&key, "conv-2", "device-a", &envelope).is_err());
        assert!(decrypt_envelope(&key, "conv-1", "device-b", &envelope).is_err());
        assert_eq!(decrypt_envelope(&key, "conv-1", "device-a", "обычный текст").unwrap(), None);
        let mut tampered = envelope.clone();
        let last = tampered.pop().unwrap();
        tampered.push(if last == 'A' { 'B' } else { 'A' });
        assert!(decrypt_envelope(&key, "conv-1", "device-a", &tampered).is_err());
    }

    #[test]
    fn directional_chains_are_mirrored_and_distinct() {
        let shared = [31u8; 32];
        let (send_a, recv_a) = directional_chains(&shared, true).unwrap();
        let (send_b, recv_b) = directional_chains(&shared, false).unwrap();
        assert_eq!(send_a, recv_b);
        assert_eq!(recv_a, send_b);
        assert_ne!(send_a, recv_a);
    }

    #[test]
    fn chain_step_produces_distinct_ordered_message_keys() {
        let (mut chain, _) = directional_chains(&[32u8; 32], true).unwrap();
        let (key1, next) = chain_step(&chain);
        let (key2, _) = chain_step(&next);
        assert_ne!(key1, key2);
        assert_ne!(chain, next);
        // A fresh chain starts deterministically with the same message key.
        chain = [32u8; 32];
        let _ = chain;
        let (first, _) = chain_step(&directional_chains(&[32u8; 32], true).unwrap().0);
        assert_eq!(first, key1);
    }

    #[test]
    fn safety_number_is_order_independent_and_key_bound() {
        let a = [51u8; 32];
        let b = [52u8; 32];
        let ab = safety_number("user-a", &a, "user-b", &b);
        assert_eq!(ab, safety_number("user-b", &b, "user-a", &a));
        assert_eq!(ab.split(' ').count(), 12);
        assert!(ab.chars().all(|c| c.is_ascii_digit() || c == ' '));
        let mut changed = b;
        changed[0] ^= 1;
        assert_ne!(ab, safety_number("user-a", &a, "user-b", &changed));
        assert_ne!(ab, safety_number("user-a", &a, "user-c", &b));
    }

    #[test]
    fn dh_root_ratchet_is_deterministic_and_dh_bound() {
        let root = [61u8; 32];
        let dh = [62u8; 32];
        let (new_root, chain) = root_ratchet(&root, &dh).unwrap();
        let (same_root, same_chain) = root_ratchet(&root, &dh).unwrap();
        assert_eq!(new_root, same_root);
        assert_eq!(chain, same_chain);
        assert_ne!(new_root, chain);
        assert_ne!(new_root, root);
        let mut other_dh = dh;
        other_dh[0] ^= 1;
        let (other_root, other_chain) = root_ratchet(&root, &other_dh).unwrap();
        assert_ne!(new_root, other_root);
        assert_ne!(chain, other_chain);
    }

    #[test]
    fn ratchet_states_exchange_messages_and_handle_out_of_order() {
        let shared = [71u8; 32];
        let mut alice = SymmetricRatchet::new(&shared, true).unwrap();
        let mut bob = SymmetricRatchet::new(&shared, false).unwrap();
        let (a0, key_a0) = alice.next_send_key();
        let (a1, key_a1) = alice.next_send_key();
        assert_eq!((a0, a1), (0, 1));
        // Bob receives message 1 first, then the skipped message 0.
        assert_eq!(bob.receive_key(a1).unwrap(), key_a1);
        assert_eq!(bob.skipped_len(), 1);
        assert_eq!(bob.receive_key(a0).unwrap(), key_a0);
        assert_eq!(bob.skipped_len(), 0);
        assert!(bob.receive_key(a0).is_err());
        // Bob's sending chain is independent from Alice's sequence numbers.
        let (b0, key_b0) = bob.next_send_key();
        assert_eq!(b0, 0);
        assert_eq!(alice.receive_key(b0).unwrap(), key_b0);
        let (b1, key_b1) = bob.next_send_key();
        assert_eq!(alice.receive_key(b1).unwrap(), key_b1);
    }

    #[test]
    fn ratchet_rejects_excessive_gap_without_advancing() {
        let mut ratchet = SymmetricRatchet::new(&[72u8; 32], true).unwrap();
        assert!(ratchet.receive_key(MAX_SKIP + 1).is_err());
        assert_eq!(ratchet.recv_seq(), 0);
        assert_eq!(ratchet.skipped_len(), 0);
    }

    #[test]
    fn ratchet_snapshot_roundtrip_preserves_state() {
        let mut ratchet = SymmetricRatchet::new(&[73u8; 32], true).unwrap();
        let _ = ratchet.next_send_key();
        ratchet.receive_key(2).unwrap();
        let snapshot = ratchet.snapshot();
        let json = serde_json::to_string(&snapshot).unwrap();
        let restored_snapshot: RatchetSnapshot = serde_json::from_str(&json).unwrap();
        let mut restored = SymmetricRatchet::from_snapshot(&restored_snapshot).unwrap();
        assert_eq!(restored.send_seq(), 1);
        assert_eq!(restored.recv_seq(), 3);
        assert_eq!(restored.skipped_len(), 2);
        assert!(restored.receive_key(0).is_ok());
        assert_eq!(restored.skipped_len(), 1);
        let (next_seq, next_key) = restored.next_send_key();
        let (original_seq, original_key) = ratchet.next_send_key();
        assert_eq!((next_seq, next_key), (original_seq, original_key));
    }
}
