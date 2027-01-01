//! Protected direct-message cryptographic core (0.6.1).
//!
//! A fresh, mandatory-OTP X3DH exchange and the existing Double Ratchet's
//! first-message derivation protect each content-key wrap. No ordinary
//! ratchet snapshot, skipped-key cache, or ordinary prekey pool is accessed.
//! See PROTECTED_NATIVE_0.6.1.md for the integration and storage requirements.
use crate::e2ee;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use ring::{
    aead::{Aad, CHACHA20_POLY1305, LessSafeKey, Nonce, UnboundKey},
    digest::{SHA256, digest},
    hkdf::{HKDF_SHA256, KeyType, Salt},
    rand::{SecureRandom, SystemRandom},
    signature::{ED25519, Ed25519KeyPair, KeyPair, UnparsedPublicKey},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::{Zeroize, Zeroizing};

pub(crate) const PREFIX: &str = "ocp061:";
const MAGIC: &[u8; 8] = b"OCPL061\x01";
const PREKEY_DOMAIN: &[u8] = b"opencord-protected-prekey-v1\0";
const WRAP_DOMAIN: &[u8] = b"opencord-protected-wrap-v1\0";
const ROOT_INFO: &[u8] = b"opencord-protected-x3dh-root-v1";
const PAYLOAD_DOMAIN: &[u8] = b"opencord-protected-payload-v1\0";
const SIGN_DOMAIN: &[u8] = b"opencord-protected-envelope-signature-v1\0";
const MAX_HEADER: usize = 128 * 1024;
const MAX_TTL_WIRE: usize = 64 * 1024;
const MAX_MEDIA_WIRE: usize = 72 * 1024 * 1024;
const MAX_CONTAINER: usize = 52 * 1024 * 1024;
// Authenticated media frame adds bounded metadata to the 50 MiB raw limit.
pub(crate) const MAX_MEDIA_PLAINTEXT: usize = 50 * 1024 * 1024 + 16 * 1024 + 4;
const MAX_TEXT_CHARS: usize = 6500;
const MAX_TARGETS: usize = 64;
const UNREAD_SECONDS: u32 = 30 * 24 * 3600;
const SIG_LEN: usize = 64;
const TAG_LEN: usize = 16;

type Result<T> = std::result::Result<T, String>;
fn invalid() -> String { "Invalid protected message or cryptographic binding.".into() }
fn unavailable() -> String { "Protected message key is unavailable on this device.".into() }
fn expired() -> String { "Protected message is expired or no longer available.".into() }

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MediaKind { Photo, Voice, Video }

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Kind { Ttl, ViewOnce { media_kind: MediaKind } }

#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Context {
    pub conversation_id: Uuid,
    pub client_id: Uuid,
    pub sender_id: Uuid,
    pub recipient_id: Uuid,
    pub sender_device_key: Uuid,
    pub kind: Kind,
    pub duration_seconds: u32,
}
impl Context {
    fn validate(&self) -> Result<()> {
        if [self.conversation_id, self.client_id, self.sender_id, self.recipient_id, self.sender_device_key]
            .iter().any(Uuid::is_nil) || self.sender_id == self.recipient_id {
            return Err(invalid());
        }
        let allowed = match self.kind {
            Kind::Ttl => (5..=UNREAD_SECONDS).contains(&self.duration_seconds),
            Kind::ViewOnce { .. } => self.duration_seconds == UNREAD_SECONDS,
        };
        if !allowed { return Err(invalid()); }
        Ok(())
    }
    fn wire_limit(&self) -> usize {
        match self.kind { Kind::Ttl => MAX_TTL_WIRE, Kind::ViewOnce { .. } => MAX_MEDIA_WIRE }
    }
    fn permits_target(&self, owner: Uuid) -> bool {
        owner == self.recipient_id || (self.kind == Kind::Ttl && owner == self.sender_id)
    }
}

/// Public, trusted roster identity. The caller must obtain this from the
/// authenticated conversation roster, honoring the normal E2EE identity pins.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DevicePublic {
    pub user_id: Uuid,
    pub device_key: Uuid,
    pub public_key: String,
    pub identity_key_public: String,
}
impl DevicePublic {
    fn validate(&self) -> Result<()> {
        if self.user_id.is_nil() || self.device_key.is_nil() { return Err(invalid()); }
        decode_fixed::<32>(&self.public_key)?;
        decode_fixed::<32>(&self.identity_key_public)?;
        Ok(())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProtectedPrekey {
    pub device: DevicePublic,
    pub signed_prekey_public: String,
    pub otp_id: Uuid,
    pub otp_public: String,
    pub not_after_ms: i64,
    pub signature: String,
}
impl ProtectedPrekey {
    /// Fixed-length, domain-separated prekey signature input. A server may
    /// verify this exact byte sequence using the registered signing key.
    pub(crate) fn signature_input(&self) -> Result<Vec<u8>> {
        self.device.validate()?;
        if self.otp_id.is_nil() || self.not_after_ms <= 0 { return Err(invalid()); }
        let mut bytes = PREKEY_DOMAIN.to_vec();
        bytes.extend(self.device.user_id.as_bytes());
        bytes.extend(self.device.device_key.as_bytes());
        bytes.extend(decode_fixed::<32>(&self.device.public_key)?);
        bytes.extend(decode_fixed::<32>(&self.device.identity_key_public)?);
        bytes.extend(decode_fixed::<32>(&self.signed_prekey_public)?);
        bytes.extend(self.otp_id.as_bytes());
        bytes.extend(decode_fixed::<32>(&self.otp_public)?);
        bytes.extend(self.not_after_ms.to_be_bytes());
        Ok(bytes)
    }
    pub(crate) fn verify(&self, trusted: &DevicePublic, reference_ms: i64) -> Result<()> {
        if &self.device != trusted || reference_ms <= 0 || reference_ms > self.not_after_ms {
            return Err(invalid());
        }
        let key = decode_fixed::<32>(&trusted.public_key)?;
        let signature = decode_fixed::<64>(&self.signature)?;
        UnparsedPublicKey::new(&ED25519, key)
            .verify(&self.signature_input()?, &signature).map_err(|_| invalid())
    }
}

/// One fresh protected OTP only. The native integration must use its own
/// encrypted store; never deserialize from ordinary DevicePrekeys.
pub(crate) struct OneTimeSecret {
    id: Uuid,
    secret: Option<Zeroizing<[u8; 32]>>,
}
impl OneTimeSecret {
    pub(crate) fn from_private(id: Uuid, secret: [u8; 32]) -> Result<Self> {
        if id.is_nil() { return Err(invalid()); }
        Ok(Self { id, secret: Some(Zeroizing::new(secret)) })
    }
    pub(crate) fn id(&self) -> Uuid { self.id }
    pub(crate) fn is_available(&self) -> bool { self.secret.is_some() }
    // Access only for encrypted native key-vault persistence, not IPC/logs.
    pub(crate) fn private_for_vault(&self) -> Option<&[u8; 32]> {
        self.secret.as_ref().map(|value| &**value)
    }
}

pub(crate) fn fresh_x25519_private() -> Result<Zeroizing<[u8; 32]>> {
    Ok(Zeroizing::new(random_array::<32>()?))
}
pub(crate) fn x25519_public(private: &[u8; 32]) -> [u8; 32] {
    *PublicKey::from(&StaticSecret::from(*private)).as_bytes()
}

/// Generate a distinct protected OTP. The supplied signed-prekey private key
/// belongs to the dedicated protected namespace, not to ordinary sessions.
pub(crate) fn create_prekey(
    own: &DevicePublic,
    signing: &Ed25519KeyPair,
    identity_private: &[u8; 32],
    protected_signed_private: &[u8; 32],
    not_after_ms: i64,
) -> Result<(ProtectedPrekey, OneTimeSecret)> {
    verify_own(own, signing, identity_private)?;
    let otp = fresh_x25519_private()?;
    let otp_id = Uuid::new_v4();
    let mut record = ProtectedPrekey {
        device: own.clone(),
        signed_prekey_public: STANDARD.encode(x25519_public(protected_signed_private)),
        otp_id,
        otp_public: STANDARD.encode(x25519_public(&otp)),
        not_after_ms,
        signature: String::new(),
    };
    record.signature = STANDARD.encode(signing.sign(&record.signature_input()?).as_ref());
    Ok((record, OneTimeSecret { id: otp_id, secret: Some(otp) }))
}

pub(crate) struct Target {
    pub trusted: DevicePublic,
    pub prekey: ProtectedPrekey,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyWrap {
    prekey: ProtectedPrekey,
    ephemeral_public: String,
    ratchet_public: String,
    nonce: String,
    wrapped_key: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Header {
    version: u8,
    context: Context,
    sender: DevicePublic,
    payload_nonce: String,
    wraps: Vec<KeyWrap>,
}
#[derive(Serialize)]
struct WrapAad<'a> {
    context: &'a Context,
    sender: &'a DevicePublic,
    prekey: &'a ProtectedPrekey,
    ephemeral_public: &'a str,
    ratchet_public: &'a str,
    nonce: &'a str,
}
fn wrap_aad(context: &Context, sender: &DevicePublic, entry: &KeyWrap) -> Result<Vec<u8>> {
    let body = serde_json::to_vec(&WrapAad {
        context, sender, prekey: &entry.prekey,
        ephemeral_public: &entry.ephemeral_public,
        ratchet_public: &entry.ratchet_public, nonce: &entry.nonce,
    }).map_err(|_| invalid())?;
    let mut aad = WRAP_DOMAIN.to_vec();
    aad.extend(body);
    Ok(aad)
}
fn random_array<const N: usize>() -> Result<[u8; N]> {
    let mut value = [0; N];
    SystemRandom::new().fill(&mut value).map_err(|_| "Secure random generation failed.".to_owned())?;
    Ok(value)
}
fn decode_fixed<const N: usize>(value: &str) -> Result<[u8; N]> {
    // Limit allocation and reject alternative encodings, whitespace and
    // non-canonical trailing bits.
    if value.len() != N.div_ceil(3) * 4 { return Err(invalid()); }
    let bytes = STANDARD.decode(value).map_err(|_| invalid())?;
    let fixed: [u8; N] = bytes.try_into().map_err(|_| invalid())?;
    if STANDARD.encode(fixed) != value { return Err(invalid()); }
    Ok(fixed)
}
fn verify_own(own: &DevicePublic, signing: &Ed25519KeyPair, identity_private: &[u8; 32]) -> Result<()> {
    own.validate()?;
    if signing.public_key().as_ref() != decode_fixed::<32>(&own.public_key)?
        || x25519_public(identity_private) != decode_fixed::<32>(&own.identity_key_public)? {
        return Err(invalid());
    }
    Ok(())
}
fn check_dh(private: &[u8;32], public: &[u8;32]) -> Result<Zeroizing<[u8;32]>> {
    let shared = StaticSecret::from(*private).diffie_hellman(&PublicKey::from(*public));
    if !shared.was_contributory() { return Err(invalid()); }
    Ok(Zeroizing::new(*shared.as_bytes()))
}

/// Same DH order as the existing X3DH implementation; OTP is mandatory and
/// every DH must be contributory. The existing X3DH HKDF is reused exactly.
fn initiator_x3dh(identity_private:&[u8;32], ephemeral_private:&[u8;32], peer:&ProtectedPrekey) -> Result<Zeroizing<[u8;32]>> {
    let peer_identity=decode_fixed::<32>(&peer.device.identity_key_public)?;
    let peer_signed=decode_fixed::<32>(&peer.signed_prekey_public)?;
    let peer_otp=decode_fixed::<32>(&peer.otp_public)?;
    let mut ikm=Zeroizing::new([0u8;128]);
    for (i,dh) in [
        check_dh(identity_private,&peer_signed)?,
        check_dh(ephemeral_private,&peer_identity)?,
        check_dh(ephemeral_private,&peer_signed)?,
        check_dh(ephemeral_private,&peer_otp)?,
    ].iter().enumerate() { ikm[i*32..(i+1)*32].copy_from_slice(&**dh); }
    Ok(Zeroizing::new(e2ee::derive(&ikm[..])?))
}
fn responder_x3dh(identity_private:&[u8;32], protected_signed_private:&[u8;32], otp_private:&[u8;32], sender_identity:&[u8;32], sender_ephemeral:&[u8;32]) -> Result<Zeroizing<[u8;32]>> {
    let mut ikm=Zeroizing::new([0u8;128]);
    for (i,dh) in [
        check_dh(protected_signed_private,sender_identity)?,
        check_dh(identity_private,sender_ephemeral)?,
        check_dh(protected_signed_private,sender_ephemeral)?,
        check_dh(otp_private,sender_ephemeral)?,
    ].iter().enumerate() { ikm[i*32..(i+1)*32].copy_from_slice(&**dh); }
    Ok(Zeroizing::new(e2ee::derive(&ikm[..])?))
}
struct Key32;
impl KeyType for Key32 { fn len(&self)->usize { 32 } }
fn protected_root(shared:&[u8;32], aad:&[u8]) -> Result<Zeroizing<[u8;32]>> {
    let salt=Salt::new(HKDF_SHA256,digest(&SHA256,aad).as_ref());
    let prk=salt.extract(shared);
    let mut key=Zeroizing::new([0u8;32]);
    prk.expand(&[ROOT_INFO],Key32).map_err(|_|invalid())?
        .fill(&mut *key).map_err(|_|invalid())?;
    Ok(key)
}
/// Exact first-message DH/root and chain step of DoubleRatchet::initiator
/// and DoubleRatchet::receive(seq=0, prev=0); no ratchet state or skip cache.
fn initial_wrap_key(shared:&[u8;32], aad:&[u8], ratchet_dh:&[u8;32]) -> Result<Zeroizing<[u8;32]>> {
    let root=protected_root(shared,aad)?;
    let (mut next_root,mut chain)=e2ee::root_ratchet(&root,ratchet_dh)?;
    let (key,mut next_chain)=e2ee::chain_step(&chain);
    next_root.zeroize(); chain.zeroize(); next_chain.zeroize();
    Ok(Zeroizing::new(key))
}
fn aead_key(key:&[u8;32])->Result<LessSafeKey> {
    Ok(LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305,key).map_err(|_|invalid())?))
}
fn encrypt_in_place(key:&[u8;32],nonce:[u8;12],aad:&[u8],data:&mut [u8])->Result<[u8;TAG_LEN]> {
    let tag=aead_key(key)?.seal_in_place_separate_tag(Nonce::assume_unique_for_key(nonce),Aad::from(aad),data).map_err(|_|invalid())?;
    tag.as_ref().try_into().map_err(|_|invalid())
}
fn decrypt_in_place(key:&[u8;32],nonce:[u8;12],aad:&[u8],data:&mut [u8])->Result<usize> {
    Ok(aead_key(key)?.open_in_place(Nonce::assume_unique_for_key(nonce),Aad::from(aad),data).map_err(|_|invalid())?.len())
}
fn wrap_for(context:&Context,sender:&DevicePublic,identity_private:&[u8;32],target:&Target,content_key:&[u8;32],now_ms:i64)->Result<KeyWrap> {
    target.prekey.verify(&target.trusted,now_ms)?;
    let ephemeral=fresh_x25519_private()?;
    let ratchet=fresh_x25519_private()?;
    let nonce=random_array::<12>()?;
    let mut wrap=KeyWrap {
        prekey:target.prekey.clone(),
        ephemeral_public:STANDARD.encode(x25519_public(&ephemeral)),
        ratchet_public:STANDARD.encode(x25519_public(&ratchet)),
        nonce:STANDARD.encode(nonce), wrapped_key:String::new(),
    };
    let aad=wrap_aad(context,sender,&wrap)?;
    let shared=initiator_x3dh(identity_private,&ephemeral,&wrap.prekey)?;
    let ratchet_dh=check_dh(&ratchet,&decode_fixed::<32>(&wrap.prekey.signed_prekey_public)?)?;
    let wrap_key=initial_wrap_key(&shared,&aad,&ratchet_dh)?;
    let mut cipher=Zeroizing::new(content_key.to_vec());
    let tag=encrypt_in_place(&wrap_key,nonce,&aad,&mut cipher[..])?;
    cipher.extend(tag);
    wrap.wrapped_key=STANDARD.encode(&cipher[..]);
    Ok(wrap)
}
fn validate_payload(kind:Kind,data:&[u8])->Result<()> {
    if data.is_empty(){return Err(invalid());}
    match kind {
        Kind::Ttl => {
            let text=std::str::from_utf8(data).map_err(|_|invalid())?;
            if text.trim().is_empty() || text.chars().count()>MAX_TEXT_CHARS {return Err(invalid());}
        }
        Kind::ViewOnce {..} => if data.len()>MAX_MEDIA_PLAINTEXT {return Err(invalid());}
    }
    Ok(())
}
fn validate_targets(context:&Context, targets:impl Iterator<Item=(Uuid,Uuid)>)->Result<()> {
    let mut pairs=HashSet::new();
    let mut recipient=false;
    let (mut recipient_count,mut sender_count)=(0,0);
    for (owner,key) in targets {
        if key.is_nil() || !context.permits_target(owner) || !pairs.insert((owner,key)) || pairs.len()>MAX_TARGETS {return Err(invalid());}
        if owner==context.recipient_id {recipient=true;recipient_count+=1;} else {sender_count+=1;}
        if recipient_count>32 || sender_count>32 {return Err(invalid());}
    }
    if !recipient {return Err(invalid());}
    Ok(())
}
fn domain_bytes(domain:&[u8],bytes:&[u8])->Vec<u8> {
    let mut result=Vec::with_capacity(domain.len()+bytes.len());result.extend(domain);result.extend(bytes);result
}
fn signing_input(framed_header:&[u8],ciphertext:&[u8])->Vec<u8> {
    let mut input=domain_bytes(SIGN_DOMAIN,framed_header);
    input.extend(digest(&SHA256,ciphertext).as_ref());input
}

/// Construct a single protected ciphertext with one wrap per intended device.
/// Caller reserves fresh dedicated OTPs from the protected pool before seal.
pub(crate) fn seal(
    context:&Context,sender:&DevicePublic,signing:&Ed25519KeyPair,
    identity_private:&[u8;32],targets:&[Target],now_ms:i64,plaintext:&[u8],
)->Result<String> {
    context.validate()?;
    verify_own(sender,signing,identity_private)?;
    if sender.user_id!=context.sender_id || sender.device_key!=context.sender_device_key {return Err(invalid());}
    validate_payload(context.kind,plaintext)?;
    validate_targets(context,targets.iter().map(|t|(t.trusted.user_id,t.trusted.device_key)))?;
    if targets.len()>MAX_TARGETS {return Err(invalid());}
    let content_key=Zeroizing::new(random_array::<32>()?);
    let mut wraps=Vec::with_capacity(targets.len());
    for target in targets {wraps.push(wrap_for(context,sender,identity_private,target,&content_key,now_ms)?);}
    let payload_nonce=random_array::<12>()?;
    let header=Header{version:1,context:context.clone(),sender:sender.clone(),payload_nonce:STANDARD.encode(payload_nonce),wraps};
    let json=serde_json::to_vec(&header).map_err(|_|invalid())?;
    if json.len()>MAX_HEADER {return Err(invalid());}
    let framed_len=MAGIC.len()+4+json.len();
    let total=framed_len.checked_add(SIG_LEN+TAG_LEN).and_then(|n|n.checked_add(plaintext.len())).ok_or_else(invalid)?;
    if total>MAX_CONTAINER || PREFIX.len()+total.div_ceil(3)*4>context.wire_limit(){return Err("Protected ciphertext exceeds transport limit.".into());}
    let mut raw=Zeroizing::new(Vec::with_capacity(total));
    raw.extend(MAGIC);raw.extend((json.len() as u32).to_be_bytes());raw.extend(json);
    let payload_aad=domain_bytes(PAYLOAD_DOMAIN,&raw[..]);
    raw.resize(framed_len+SIG_LEN,0);
    let payload_start=raw.len();
    raw.extend(plaintext);
    let tag=encrypt_in_place(&content_key,payload_nonce,&payload_aad,&mut raw[payload_start..])?;
    raw.extend(tag);
    let signature=signing.sign(&signing_input(&raw[..framed_len],&raw[payload_start..]));
    raw[framed_len..payload_start].copy_from_slice(signature.as_ref());
    let mut wire=String::with_capacity(PREFIX.len()+total.div_ceil(3)*4);
    wire.push_str(PREFIX);STANDARD.encode_string(&raw[..],&mut wire);
    Ok(wire)
}

/// Untrusted framing only: caller may use the sender hint to look up an
/// authenticated current/pinned identity, never to accept the embedded key.
pub(crate) struct Parsed {
    raw:Vec<u8>, header:Header, framed_len:usize, payload_start:usize,
}
impl Parsed {
    pub(crate) fn sender_hint(&self)->(Uuid,Uuid) {
        (self.header.sender.user_id,self.header.sender.device_key)
    }
    fn verify(&self,expected:&Context, trusted_sender:&DevicePublic,own:&DevicePublic)->Result<&KeyWrap> {
        expected.validate()?;trusted_sender.validate()?;own.validate()?;
        if self.header.version!=1 || &self.header.context!=expected || &self.header.sender!=trusted_sender
            || trusted_sender.user_id!=expected.sender_id || trusted_sender.device_key!=expected.sender_device_key
            || !expected.permits_target(own.user_id) {return Err(invalid());}
        validate_targets(expected,self.header.wraps.iter().map(|w|(w.prekey.device.user_id,w.prekey.device.device_key)))?;
        let key=decode_fixed::<32>(&trusted_sender.public_key)?;
        UnparsedPublicKey::new(&ED25519,key).verify(
            &signing_input(&self.raw[..self.framed_len],&self.raw[self.payload_start..]),
            &self.raw[self.framed_len..self.payload_start]
        ).map_err(|_|invalid())?;
        let selected=self.header.wraps.iter().find(|w|w.prekey.device.user_id==own.user_id && w.prekey.device.device_key==own.device_key).ok_or_else(unavailable)?;
        if &selected.prekey.device!=own {return Err(unavailable());}
        Ok(selected)
    }
    fn envelope_digest(&self)->[u8;32] {
        digest(&SHA256,&self.raw).as_ref().try_into().expect("SHA256 has fixed length")
    }
}
/// Prefer this when the authenticated backend metadata already specifies the
/// kind; reject a large wrong-kind wire before allocating its decoded bytes.
pub(crate) fn parse_for_kind(wire:&str, expected:Kind)->Result<Parsed> {
    let limit=match expected {Kind::Ttl=>MAX_TTL_WIRE,Kind::ViewOnce{..}=>MAX_MEDIA_WIRE};
    if wire.len()>limit {return Err(invalid());}
    let parsed=parse(wire)?;
    if parsed.header.context.kind!=expected {return Err(invalid());}
    Ok(parsed)
}
pub(crate) fn parse(wire:&str)->Result<Parsed> {
    if wire.len()>MAX_MEDIA_WIRE {return Err(invalid());}
    let body=wire.strip_prefix(PREFIX).ok_or_else(invalid)?;
    if body.len()%4!=0 {return Err(invalid());}
    let padding=if body.ends_with("=="){2}else if body.ends_with('='){1}else{0};
    let decoded=(body.len()/4*3).checked_sub(padding).ok_or_else(invalid)?;
    if decoded>MAX_CONTAINER || decoded<MAGIC.len()+4+SIG_LEN+TAG_LEN {return Err(invalid());}
    // STANDARD uses canonical padded Base64 with no trailing-bit aliases.
    let raw=STANDARD.decode(body).map_err(|_|invalid())?;
    if raw.len()!=decoded || !raw.starts_with(MAGIC){return Err(invalid());}
    let header_len=u32::from_be_bytes(raw[MAGIC.len()..MAGIC.len()+4].try_into().map_err(|_|invalid())?) as usize;
    if header_len==0||header_len>MAX_HEADER{return Err(invalid());}
    let framed_len=MAGIC.len()+4+header_len;
    let payload_start=framed_len+SIG_LEN;
    if payload_start+TAG_LEN>=raw.len() {return Err(invalid());}
    let bytes=&raw[MAGIC.len()+4..framed_len];
    let header:Header=serde_json::from_slice(bytes).map_err(|_|invalid())?;
    // Require canonical field encoding and no extra/duplicate fields; exact
    // framed bytes are additionally protected by the sender signature.
    if serde_json::to_vec(&header).map_err(|_|invalid())?!=bytes {return Err(invalid());}
    header.context.validate()?;
    if wire.len()>header.context.wire_limit() || header.wraps.len()>MAX_TARGETS {return Err(invalid());}
    decode_fixed::<12>(&header.payload_nonce)?;
    Ok(Parsed{raw,header,framed_len,payload_start})
}

/// State supplied by the actual protected lifecycle HTTP response and the
/// canonical history message creation timestamp, not by the envelope itself.
#[derive(Clone, Copy)]
pub(crate) struct AccessState {
    pub created_at_ms:i64,
    pub expires_at_ms:i64,
    pub deleted_at_ms:Option<i64>,
    pub consumed_at_ms:Option<i64>,
    pub available_on_device:bool,
    pub now_ms:i64,
    // Set ONLY when opening the payload returned by the successful POST
    // /claim invocation owned by this native task; metadata GET is never a
    // claim authorization.
    pub claimed_here:bool,
}
impl AccessState {
    fn validate(&self, context:&Context)->Result<()> {
        if !self.available_on_device || self.created_at_ms<=0 || self.now_ms<=0
            || self.created_at_ms.checked_add(i64::from(context.duration_seconds)*1000)!=Some(self.expires_at_ms)
            || self.now_ms>=self.expires_at_ms {return Err(expired());}
        match context.kind {
            Kind::Ttl => if self.claimed_here||self.deleted_at_ms.is_some()||self.consumed_at_ms.is_some(){return Err(expired());},
            Kind::ViewOnce {..} => {
                let consumed=self.consumed_at_ms.ok_or_else(expired)?;
                if !self.claimed_here || self.deleted_at_ms!=Some(consumed)
                    || consumed<self.created_at_ms || consumed>=self.expires_at_ms {return Err(expired());}
            }
        }
        Ok(())
    }
}

/// Native local private keys for the specific protected prekey record.
pub(crate) struct LocalKeys<'a> {
    pub public:&'a DevicePublic,
    pub identity_private:&'a [u8;32],
    pub protected_signed_private:&'a [u8;32],
    pub otp:&'a mut OneTimeSecret,
}
/// Content key cache is only legal for TTL, and only scoped to this signed
/// envelope, account/device and expiration. No Serialize implementation;
/// integration must atomically write encrypted scoped records if persisting.
pub(crate) struct TtlReadKey {
    key:Zeroizing<[u8;32]>,
    context:Context,
    device:DevicePublic,
    envelope_digest:[u8;32],
    expires_at_ms:i64,
}
// Only the dedicated encrypted protected vault may serialize this scoped
// record. It contains a content key, never plaintext. No Debug/Clone.
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TtlVaultRecord{
    key:String,
    context:Context,
    device:DevicePublic,
    envelope_digest:String,
    pub(crate) expires_at_ms:i64,
}
impl Drop for TtlVaultRecord{fn drop(&mut self){self.key.zeroize();}}
impl TtlReadKey{
    pub(crate) fn into_vault(self)->TtlVaultRecord{
        TtlVaultRecord{key:STANDARD.encode(&*self.key),context:self.context,device:self.device,
            envelope_digest:STANDARD.encode(self.envelope_digest),expires_at_ms:self.expires_at_ms}
    }
}
impl TtlVaultRecord{
    pub(crate) fn matches(&self,context:&Context,device:&DevicePublic,expires_at_ms:i64)->bool{
        context.kind==Kind::Ttl&&&self.context==context&&&self.device==device&&self.expires_at_ms==expires_at_ms
    }
    pub(crate) fn cleared_by(&self,conversation:Uuid,cutoff_ms:i64)->bool{
        self.context.conversation_id==conversation && self.expires_at_ms.saturating_sub(i64::from(self.context.duration_seconds)*1000)<=cutoff_ms
    }
    pub(crate) fn restore(&self)->Result<TtlReadKey>{
        self.context.validate()?;self.device.validate()?;
        if self.context.kind!=Kind::Ttl||self.expires_at_ms<=0{return Err(invalid());}
        Ok(TtlReadKey{key:Zeroizing::new(decode_fixed::<32>(&self.key)?),context:self.context.clone(),device:self.device.clone(),
            envelope_digest:decode_fixed::<32>(&self.envelope_digest)?,expires_at_ms:self.expires_at_ms})
    }
}
pub(crate) struct Opened {
    pub plaintext:Zeroizing<Vec<u8>>,
    pub ttl_key:Option<TtlReadKey>,
}
fn unwrap_key(parsed:&Parsed,selected:&KeyWrap,local:&LocalKeys<'_>)->Result<Zeroizing<[u8;32]>> {
    if local.otp.id!=selected.prekey.otp_id {return Err(unavailable());}
    let otp_private=local.otp.secret.as_ref().ok_or_else(unavailable)?;
    if x25519_public(local.identity_private)!=decode_fixed::<32>(&local.public.identity_key_public)?
        || x25519_public(local.protected_signed_private)!=decode_fixed::<32>(&selected.prekey.signed_prekey_public)?
        || x25519_public(otp_private)!=decode_fixed::<32>(&selected.prekey.otp_public)? {return Err(unavailable());}
    let sender_identity=decode_fixed::<32>(&parsed.header.sender.identity_key_public)?;
    let ephemeral=decode_fixed::<32>(&selected.ephemeral_public)?;
    let ratchet=decode_fixed::<32>(&selected.ratchet_public)?;
    let shared=responder_x3dh(local.identity_private,local.protected_signed_private,otp_private,&sender_identity,&ephemeral)?;
    let ratchet_dh=check_dh(local.protected_signed_private,&ratchet)?;
    let aad=wrap_aad(&parsed.header.context,&parsed.header.sender,selected)?;
    let wrap_key=initial_wrap_key(&shared,&aad,&ratchet_dh)?;
    let mut wrapped=Zeroizing::new(decode_fixed::<48>(&selected.wrapped_key)?);
    let length=decrypt_in_place(&wrap_key,decode_fixed::<12>(&selected.nonce)?,&aad,&mut wrapped[..])?;
    if length!=32 {return Err(invalid());}
    let mut key=Zeroizing::new([0u8;32]);key.copy_from_slice(&wrapped[..32]);Ok(key)
}
fn open_payload(parsed:Parsed,key:&[u8;32])->Result<Zeroizing<Vec<u8>>> {
    let aad=domain_bytes(PAYLOAD_DOMAIN,&parsed.raw[..parsed.framed_len]);
    let nonce=decode_fixed::<12>(&parsed.header.payload_nonce)?;
    // Reuse the decoded allocation; ensure the old in-place plaintext region
    // is wiped before shortening the vector, including on authentication error.
    let mut raw=Zeroizing::new(parsed.raw);
    let length=decrypt_in_place(key,nonce,&aad,&mut raw[parsed.payload_start..])?;
    validate_payload(parsed.header.context.kind,&raw[parsed.payload_start..parsed.payload_start+length])?;
    raw.copy_within(parsed.payload_start..parsed.payload_start+length,0);
    raw[length..].zeroize();raw.truncate(length);
    Ok(raw)
}

/// Verify metadata, sender signature, target signature and every AEAD tag
/// before retiring the protected OTP. The OS-backed encrypted private key
/// vault must durably remove this OTP before releasing the returned plaintext.
pub(crate) fn open_first(parsed:Parsed,expected:&Context,trusted_sender:&DevicePublic,local:&mut LocalKeys<'_>,state:AccessState)->Result<Opened> {
    state.validate(expected)?;
    let selected=parsed.verify(expected,trusted_sender,local.public)?;
    selected.prekey.verify(local.public,state.created_at_ms)?;
    let key=unwrap_key(&parsed,selected,local)?;
    let envelope_digest=parsed.envelope_digest();
    let plaintext=open_payload(parsed,&key)?;
    // Only retire on authenticated success; invalid/tampered packets cannot
    // poison a private one-time key. The server claim may already be terminal.
    drop(local.otp.secret.take());
    let ttl_key=(expected.kind==Kind::Ttl).then(||TtlReadKey{
        key,context:expected.clone(),device:local.public.clone(),envelope_digest,expires_at_ms:state.expires_at_ms,
    });
    Ok(Opened{plaintext,ttl_key})
}

/// TTL only: permit a repeat read using the exact scoped encrypted-vault key.
/// Never provide this operation for view-once or for deleted/expired TTL.
pub(crate) fn open_cached_ttl(parsed:Parsed,expected:&Context,trusted_sender:&DevicePublic,own:&DevicePublic,state:AccessState,cached:&TtlReadKey)->Result<Zeroizing<Vec<u8>>> {
    state.validate(expected)?;
    if expected.kind!=Kind::Ttl || &cached.context!=expected || &cached.device!=own
        || cached.expires_at_ms!=state.expires_at_ms || cached.envelope_digest!=parsed.envelope_digest() {return Err(unavailable());}
    let selected=parsed.verify(expected,trusted_sender,own)?;
    selected.prekey.verify(own,state.created_at_ms)?;
    open_payload(parsed,&cached.key)
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW:i64=1_800_000_000_000;
    struct Device {
        public:DevicePublic,
        signing:Ed25519KeyPair,
        identity:Zeroizing<[u8;32]>,
        protected_signed:Zeroizing<[u8;32]>,
    }
    impl Device {
        fn new(user_id:Uuid)->Self {
            let pkcs8=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
            let signing=Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
            let identity=fresh_x25519_private().unwrap();
            let protected_signed=fresh_x25519_private().unwrap();
            let public=DevicePublic{
                user_id,device_key:Uuid::new_v4(),
                public_key:STANDARD.encode(signing.public_key().as_ref()),
                identity_key_public:STANDARD.encode(x25519_public(&identity)),
            };
            Self{public,signing,identity,protected_signed}
        }
        fn target(&self)->(Target,OneTimeSecret) {
            let (prekey,otp)=create_prekey(&self.public,&self.signing,&self.identity,&self.protected_signed,NOW+3600_000).unwrap();
            (Target{trusted:self.public.clone(),prekey},otp)
        }
        fn local<'a>(&'a self,otp:&'a mut OneTimeSecret)->LocalKeys<'a> {
            LocalKeys{public:&self.public,identity_private:&self.identity,protected_signed_private:&self.protected_signed,otp}
        }
    }
    struct Pair {sender:Device,recipient:Device,context:Context}
    fn pair(kind:Kind)->Pair {
        let sender=Device::new(Uuid::new_v4());
        let recipient=Device::new(Uuid::new_v4());
        let context=Context{
            conversation_id:Uuid::new_v4(),client_id:Uuid::new_v4(),
            sender_id:sender.public.user_id,recipient_id:recipient.public.user_id,
            sender_device_key:sender.public.device_key,kind,
            duration_seconds:if kind==Kind::Ttl{60}else{UNREAD_SECONDS},
        };
        Pair{sender,recipient,context}
    }
    fn state(context:&Context)->AccessState {
        let claimed=matches!(context.kind,Kind::ViewOnce{..});
        AccessState{created_at_ms:NOW,expires_at_ms:NOW+i64::from(context.duration_seconds)*1000,
            deleted_at_ms:claimed.then_some(NOW+1),consumed_at_ms:claimed.then_some(NOW+1),
            available_on_device:true,now_ms:NOW+2,claimed_here:claimed}
    }
    fn seal_pair(p:&Pair,targets:&[Target],data:&[u8])->Result<String> {
        seal(&p.context,&p.sender.public,&p.sender.signing,&p.sender.identity,targets,NOW,data)
    }
    fn open_pair(p:&Pair,wire:&str,otp:&mut OneTimeSecret,access:AccessState)->Result<Opened> {
        open_first(parse(wire)?,&p.context,&p.sender.public,&mut p.recipient.local(otp),access)
    }

    #[test]
    fn ttl_multidevice_first_read_cache_and_expiry() {
        let p=pair(Kind::Ttl);
        let sibling=Device::new(p.recipient.public.user_id);
        let (target,mut otp)=p.recipient.target();
        let (sibling_target,mut sibling_otp)=sibling.target();
        let (own_target,mut own_otp)=p.sender.target();
        let wire=seal_pair(&p,&[target,sibling_target,own_target],"private text ✓".as_bytes()).unwrap();
        assert_eq!(parse(&wire).unwrap().sender_hint(),(p.sender.public.user_id,p.sender.public.device_key));
        let opened=open_pair(&p,&wire,&mut otp,state(&p.context)).unwrap();
        assert_eq!(&opened.plaintext[..],"private text ✓".as_bytes());
        assert!(!otp.is_available());
        let cached=opened.ttl_key.unwrap();
        assert!(open_pair(&p,&wire,&mut otp,state(&p.context)).is_err());
        let again=open_cached_ttl(parse(&wire).unwrap(),&p.context,&p.sender.public,&p.recipient.public,state(&p.context),&cached).unwrap();
        assert_eq!(&again[..],"private text ✓".as_bytes());
        let sibling_open=open_first(parse(&wire).unwrap(),&p.context,&p.sender.public,&mut sibling.local(&mut sibling_otp),state(&p.context)).unwrap();
        assert_eq!(&sibling_open.plaintext[..],"private text ✓".as_bytes());
        let own_open=open_first(parse(&wire).unwrap(),&p.context,&p.sender.public,&mut p.sender.local(&mut own_otp),state(&p.context)).unwrap();
        assert_eq!(&own_open.plaintext[..],"private text ✓".as_bytes());
        assert!(open_cached_ttl(parse(&wire).unwrap(),&p.context,&p.sender.public,&sibling.public,state(&p.context),&cached).is_err());
        let mut elapsed=state(&p.context);elapsed.now_ms=elapsed.expires_at_ms;
        assert!(open_cached_ttl(parse(&wire).unwrap(),&p.context,&p.sender.public,&p.recipient.public,elapsed,&cached).is_err());
        let mut deleted=state(&p.context);deleted.deleted_at_ms=Some(NOW+2);
        assert!(open_cached_ttl(parse(&wire).unwrap(),&p.context,&p.sender.public,&p.recipient.public,deleted,&cached).is_err());
        let (fresh,_)=p.recipient.target();
        let other=seal_pair(&p,&[fresh],b"new ciphertext same client id").unwrap();
        assert!(open_cached_ttl(parse(&other).unwrap(),&p.context,&p.sender.public,&p.recipient.public,state(&p.context),&cached).is_err());
    }

    #[test]
    fn view_once_requires_successful_claim_and_cannot_replay_or_cache() {
        let p=pair(Kind::ViewOnce{media_kind:MediaKind::Voice});
        let (target,mut otp)=p.recipient.target();
        let bytes=[0,255,1,2,3,200];
        let wire=seal_pair(&p,&[target],&bytes).unwrap();
        let mut metadata=state(&p.context);metadata.claimed_here=false;
        assert!(open_pair(&p,&wire,&mut otp,metadata).is_err());
        assert!(otp.is_available());
        let mut unavailable=state(&p.context);unavailable.available_on_device=false;
        assert!(open_pair(&p,&wire,&mut otp,unavailable).is_err());
        let mut wrong_terminal=state(&p.context);wrong_terminal.deleted_at_ms=None;
        assert!(open_pair(&p,&wire,&mut otp,wrong_terminal).is_err());
        let mut elapsed=state(&p.context);elapsed.now_ms=elapsed.expires_at_ms;
        assert!(open_pair(&p,&wire,&mut otp,elapsed).is_err());
        assert!(otp.is_available());
        let opened=open_pair(&p,&wire,&mut otp,state(&p.context)).unwrap();
        assert_eq!(&opened.plaintext[..],&bytes);
        assert!(opened.ttl_key.is_none());
        assert!(!otp.is_available());
        assert!(open_pair(&p,&wire,&mut otp,state(&p.context)).is_err());
        let (own_target,_)=p.sender.target();
        assert!(seal_pair(&p,&[own_target],b"not a recipient").is_err());
    }

    #[test]
    fn every_message_and_device_binding_is_checked_before_otp_retirement() {
        let p=pair(Kind::Ttl);
        let (target,mut otp)=p.recipient.target();
        let wire=seal_pair(&p,&[target],b"binding").unwrap();
        let mut contexts=Vec::new();
        let mut altered=p.context.clone();altered.conversation_id=Uuid::new_v4();contexts.push(altered);
        let mut altered=p.context.clone();altered.client_id=Uuid::new_v4();contexts.push(altered);
        let mut altered=p.context.clone();altered.sender_id=Uuid::new_v4();contexts.push(altered);
        let mut altered=p.context.clone();altered.recipient_id=Uuid::new_v4();contexts.push(altered);
        let mut altered=p.context.clone();altered.sender_device_key=Uuid::new_v4();contexts.push(altered);
        let mut altered=p.context.clone();altered.duration_seconds=120;contexts.push(altered);
        let mut altered=p.context.clone();altered.kind=Kind::ViewOnce{media_kind:MediaKind::Photo};altered.duration_seconds=UNREAD_SECONDS;contexts.push(altered);
        for expected in contexts {
            assert!(open_first(parse(&wire).unwrap(),&expected,&p.sender.public,&mut p.recipient.local(&mut otp),state(&expected)).is_err());
            assert!(otp.is_available());
        }
        let wrong_sender=Device::new(p.sender.public.user_id);
        assert!(open_first(parse(&wire).unwrap(),&p.context,&wrong_sender.public,&mut p.recipient.local(&mut otp),state(&p.context)).is_err());
        let new_device=Device::new(p.recipient.public.user_id);
        assert!(open_first(parse(&wire).unwrap(),&p.context,&p.sender.public,&mut new_device.local(&mut otp),state(&p.context)).is_err());
        let wrong_private=fresh_x25519_private().unwrap();
        let mut wrong_local=p.recipient.local(&mut otp);wrong_local.identity_private=&wrong_private;
        assert!(open_first(parse(&wire).unwrap(),&p.context,&p.sender.public,&mut wrong_local,state(&p.context)).is_err());
        let mut wrong_local=p.recipient.local(&mut otp);wrong_local.protected_signed_private=&wrong_private;
        assert!(open_first(parse(&wire).unwrap(),&p.context,&p.sender.public,&mut wrong_local,state(&p.context)).is_err());
        let (_,mut wrong_otp)=p.recipient.target();
        assert!(open_pair(&p,&wire,&mut wrong_otp,state(&p.context)).is_err());
        assert!(wrong_otp.is_available());
        assert!(otp.is_available());
        assert_eq!(&open_pair(&p,&wire,&mut otp,state(&p.context)).unwrap().plaintext[..],b"binding");
    }

    #[test]
    fn rejects_tampered_framing_payload_signature_and_prekeys() {
        let p=pair(Kind::Ttl);
        let (target,mut otp)=p.recipient.target();
        let wire=seal_pair(&p,&[target],b"auth").unwrap();
        let raw=STANDARD.decode(wire.strip_prefix(PREFIX).unwrap()).unwrap();
        let parsed=parse(&wire).unwrap();
        for index in [0,MAGIC.len(),MAGIC.len()+5,parsed.framed_len,parsed.payload_start,raw.len()-1] {
            let mut corrupted=raw.clone();corrupted[index]^=1;
            let bad=format!("{PREFIX}{}",STANDARD.encode(corrupted));
            assert!(open_pair(&p,&bad,&mut otp,state(&p.context)).is_err());
            assert!(otp.is_available());
        }
        let mut truncated=raw.clone();truncated.pop();
        assert!(open_pair(&p,&format!("{PREFIX}{}",STANDARD.encode(truncated)),&mut otp,state(&p.context)).is_err());
        assert!(parse("ocp061:AAAA=").is_err());
        assert!(parse("ocp061:AAAA\n").is_err());
        assert!(parse("OCE2E1:plaintext").is_err());
        assert!(parse_for_kind(&wire,Kind::ViewOnce{media_kind:MediaKind::Photo}).is_err());
        let oversized_ttl=format!("{PREFIX}{}","A".repeat(MAX_TTL_WIRE));
        assert!(parse_for_kind(&oversized_ttl,Kind::Ttl).is_err());
        let mut target=p.recipient.target().0;
        target.prekey.signature=STANDARD.encode([0u8;64]);
        assert!(seal_pair(&p,&[target],b"bad signature").is_err());
        let mut target=p.recipient.target().0;
        target.prekey.otp_public=STANDARD.encode([0u8;32]);
        // Even a legitimately signed but non-contributory OTP is rejected.
        target.prekey.signature=STANDARD.encode(p.recipient.signing.sign(&target.prekey.signature_input().unwrap()).as_ref());
        assert!(seal_pair(&p,&[target],b"low-order OTP").is_err());
        let mut target=p.recipient.target().0;
        target.prekey.not_after_ms=NOW-1;
        target.prekey.signature=STANDARD.encode(p.recipient.signing.sign(&target.prekey.signature_input().unwrap()).as_ref());
        assert!(seal_pair(&p,&[target],b"expired prekey").is_err());
        let mut target=p.recipient.target().0;
        target.trusted.identity_key_public=STANDARD.encode([7u8;32]);
        assert!(seal_pair(&p,&[target],b"roster rotation").is_err());
        assert!(otp.is_available());
        assert!(open_pair(&p,&wire,&mut otp,state(&p.context)).is_ok());
    }

    #[test]
    fn exact_x3dh_order_and_protected_dh_chain_domain_separation() {
        let p=pair(Kind::Ttl);
        let (target,otp)=p.recipient.target();
        let ephemeral=fresh_x25519_private().unwrap();
        let peer_identity=decode_fixed::<32>(&target.prekey.device.identity_key_public).unwrap();
        let peer_signed=decode_fixed::<32>(&target.prekey.signed_prekey_public).unwrap();
        let peer_otp=decode_fixed::<32>(&target.prekey.otp_public).unwrap();
        let normal=e2ee::initiator_shared_secret(&p.sender.identity,&ephemeral,&peer_identity,&peer_signed,Some(&peer_otp)).unwrap();
        let protected=initiator_x3dh(&p.sender.identity,&ephemeral,&target.prekey).unwrap();
        assert_eq!(&normal,&*protected);
        let response=responder_x3dh(&p.recipient.identity,&p.recipient.protected_signed,otp.private_for_vault().unwrap(),&decode_fixed::<32>(&p.sender.public.identity_key_public).unwrap(),&x25519_public(&ephemeral)).unwrap();
        assert_eq!(&*protected,&*response);
        let next_dh=check_dh(&ephemeral,&peer_signed).unwrap();
        let (_,normal_chain)=e2ee::root_ratchet(&normal,&next_dh).unwrap();
        let (normal_msg,_)=e2ee::chain_step(&normal_chain);
        let protected_msg=initial_wrap_key(&protected,b"bound context",&next_dh).unwrap();
        assert_ne!(&normal_msg,&*protected_msg);
        let alternate=initial_wrap_key(&protected,b"another context",&next_dh).unwrap();
        assert_ne!(&*protected_msg,&*alternate);
        // Verify the exact initial-message result against the existing
        // DoubleRatchet implementation with the same protected root and
        // synthetic ratchet key (the real protected path saves no snapshot).
        let root=protected_root(&protected,b"bound context").unwrap();
        let mut reference=e2ee::DoubleRatchet::initiator(&root,&peer_signed).unwrap();
        let reference_private=decode_fixed::<32>(&reference.snapshot().self_private).unwrap();
        let reference_dh=check_dh(&reference_private,&peer_signed).unwrap();
        let first=initial_wrap_key(&protected,b"bound context",&reference_dh).unwrap();
        assert_eq!(&reference.next_send().unwrap().1,&*first);
        // Existing ordinary ratchets remain completely separate, including
        // functional continuity after a discarded protected message.
        let mut ordinary_sender=e2ee::DoubleRatchet::initiator(&normal,&peer_signed).unwrap();
        let mut ordinary_recipient=e2ee::DoubleRatchet::responder(&normal,&p.recipient.protected_signed).unwrap();
        let before=serde_json::to_string(&ordinary_sender.snapshot()).unwrap();
        let before_receive=serde_json::to_string(&ordinary_recipient.snapshot()).unwrap();
        let discarded=seal_pair(&p,&[target],b"expired unobserved").unwrap();
        drop(discarded);
        assert_eq!(serde_json::to_string(&ordinary_sender.snapshot()).unwrap(),before);
        assert_eq!(serde_json::to_string(&ordinary_recipient.snapshot()).unwrap(),before_receive);
        let (seq,key,dh,prev)=ordinary_sender.next_send().unwrap();
        assert_eq!(ordinary_recipient.receive(&dh,prev,seq).unwrap(),key);
    }

    #[test]
    fn view_once_50_mib_binary_container_no_double_base64() {
        let p=pair(Kind::ViewOnce{media_kind:MediaKind::Video});
        let (target,mut otp)=p.recipient.target();
        let mut data=vec![42u8;MAX_MEDIA_PLAINTEXT];
        data[0]=0; data[MAX_MEDIA_PLAINTEXT-1]=255;
        let wire=seal_pair(&p,&[target],&data).unwrap();
        assert!(wire.len()<MAX_MEDIA_WIRE);
        let parsed=parse(&wire).unwrap();
        assert!(parsed.raw.len()<=MAX_CONTAINER);
        assert!(parsed.raw.len()-data.len()<MAX_HEADER+100);
        let opened=open_first(parsed,&p.context,&p.sender.public,&mut p.recipient.local(&mut otp),state(&p.context)).unwrap();
        assert_eq!(opened.plaintext.len(),MAX_MEDIA_PLAINTEXT);
        assert_eq!(&opened.plaintext[..],&data);
        assert!(opened.ttl_key.is_none());
        data.push(0);
        let (target,_)=p.recipient.target();
        assert!(seal_pair(&p,&[target],&data).is_err());
        drop(opened);drop(data);drop(wire);
        let mut oversized=String::with_capacity(MAX_MEDIA_WIRE+1);
        oversized.push_str(PREFIX);
        oversized.extend(std::iter::repeat_n('A',MAX_MEDIA_WIRE+1-PREFIX.len()));
        assert!(parse(&oversized).is_err());
    }
}
