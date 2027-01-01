use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use ring::{rand::SystemRandom, signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519}};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use tauri::AppHandle;
use super::{current_cache_session, verify_cache_session, storage, AccountCacheSession, E2EE_SESSION_SERIAL};

#[path = "p2p_schedule.rs"]
pub(crate) mod scheduling;
#[path = "p2p_ttl.rs"]
pub(crate) mod disappearing;
#[path = "p2p_media.rs"]
pub(crate) mod recorded;

const KEY_BYTES_LIMIT: usize = 1024;
const MAX_PAYLOAD: usize = 512 * 1024;
const MAX_ROOMS: usize = 32;
const MAX_ROOM_BYTES: usize = 4 * 1024 * 1024;
const MAX_HISTORY: usize = 200;
const MAX_CONTROLS: usize = 200;
const MAX_CONTROL_BYTES: usize = 6000;
const MAX_RECEIPT_BYTES: usize = 2 * 1024 * 1024;
const CONTROL_PREFIX: &str = "OCP2P-CTRL1:";
const MAX_SAFE_INT: i64 = 9_007_199_254_740_991;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct IdentityRecord { v: u8, pkcs8: Vec<u8> }

fn scope_slot(scope:&AccountCacheSession,kind:&str)->Result<String,String>{scope.file(kind)}
fn checked_scope(account_id:&str)->Result<AccountCacheSession,String>{if !valid_id(account_id){return Err("Invalid P2P account.".into());}current_cache_session(Some(account_id))}
fn timestamp_millis(value:time::OffsetDateTime)->i64{(value.unix_timestamp_nanos()/1_000_000) as i64}
fn now_millis()->i64{timestamp_millis(time::OffsetDateTime::now_utc())}

fn decode_exact(value: &str, len: usize) -> Option<Vec<u8>> {
    if value.len() != ((len+2)/3)*4 { return None; }
    let bytes = STANDARD.decode(value).ok()?;
    (bytes.len()==len).then_some(bytes)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| !c.is_control() && !c.is_whitespace())
}
fn hex_id(id: &str, len: usize) -> bool {
    id.len()==len && id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn valid_title(title: &str) -> bool {
    !title.trim().is_empty() && title.chars().count()<=64 && !title.chars().any(|c|c.is_control())
}
fn safe_time(value: &Value) -> Option<i64> {
    value.as_i64().filter(|n| (0..=MAX_SAFE_INT).contains(n))
}

fn decode_identity(record: &IdentityRecord) -> Result<Ed25519KeyPair,String> {
    if record.v != 1 || record.pkcs8.len()>256 { return Err("Invalid encrypted P2P identity.".into()); }
    Ed25519KeyPair::from_pkcs8(&record.pkcs8).map_err(|_| "Invalid encrypted P2P identity.".into())
}
fn public_key(pair: &Ed25519KeyPair) -> String { STANDARD.encode(pair.public_key().as_ref()) }

async fn identity_for_scope(app: &AppHandle, scope: &AccountCacheSession) -> Result<Ed25519KeyPair,String> {
    let slot = scope_slot(scope,"p2p-identity-v1")?;
    if let Some(record) = storage::load_scoped_json::<IdentityRecord>(app,&slot,KEY_BYTES_LIMIT).await? {
        return decode_identity(&record);
    }
    // A missing identity must not silently rotate an existing room's key.
    let rooms_slot=scope_slot(scope,"p2p-rooms-v1")?;
    let rooms=storage::load_scoped_json::<Vec<Value>>(app,&rooms_slot,MAX_ROOM_BYTES).await?;
    if rooms.as_ref().is_some_and(|records|!records.is_empty()) {
        return Err("Saved communities exist but their local identity is unavailable.".into());
    }
    let pkcs8=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "Unable to generate P2P identity.")?;
    let record=IdentityRecord{v:1,pkcs8:pkcs8.as_ref().to_vec()};
    let pair=decode_identity(&record)?;
    storage::save_scoped_json(app,&slot,KEY_BYTES_LIMIT,&record).await?;
    Ok(pair)
}

#[tauri::command]
pub(crate) async fn p2p_public_key(app: AppHandle, account_id: String) -> Result<String,String> {
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let result=public_key(&identity_for_scope(&app,&scope).await?);
    verify_cache_session(&scope)?;
    Ok(result)
}

#[tauri::command]
pub(crate) async fn p2p_sign(app: AppHandle, account_id: String, payload: String) -> Result<String,String> {
    if payload.is_empty() || payload.len()>MAX_PAYLOAD { return Err("Invalid P2P signing payload.".into()); }
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let pair=identity_for_scope(&app,&scope).await?;
    let signature=STANDARD.encode(pair.sign(payload.as_bytes()).as_ref());
    verify_cache_session(&scope)?;
    Ok(signature)
}

fn verify_signature(public_key:&str,payload:&str,signature:&str)->bool {
    if payload.is_empty()||payload.len()>MAX_PAYLOAD{return false;}
    let Some(key)=decode_exact(public_key,32) else{return false;};
    let Some(sig)=decode_exact(signature,64) else{return false;};
    UnparsedPublicKey::new(&ED25519,key).verify(payload.as_bytes(),&sig).is_ok()
}

#[tauri::command]
pub(crate) async fn p2p_verify(app: AppHandle, account_id: String, public_key: String, payload: String, signature: String) -> Result<bool,String> {
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let verified=verify_signature(&public_key,&payload,&signature);
    verify_cache_session(&scope)?;
    Ok(verified)
}

/// Preserve exact compact signed roster wire text. serde_json object maps
/// may reorder keys, so a parsed/re-serialized roster is not a valid proof.
fn valid_guest_roster_proof(proof:&str,room_id:&str,host_pub:&str,account_id:&str,device_pub:&str,host_account:Option<&str>,max_members:u64)->bool {
    if proof.len()>128*1024{return false;}
    let Ok(roster)=serde_json::from_str::<Value>(proof)else{return false;};
    if roster.get("t").and_then(Value::as_str)!=Some("roster")||roster.get("roomId").and_then(Value::as_str)!=Some(room_id)
       ||roster.get("epoch").and_then(safe_time).is_none(){return false;}
    let Some(sig)=roster.get("sig").and_then(Value::as_str).filter(|s|decode_exact(s,64).is_some())else{return false;};
    // Protocol signRoster appends sig to JSON.stringify(body), using a compact
    // object. Preserve the original body bytes including nested property order.
    let suffix=format!(",\"sig\":\"{sig}\"}}");
    let Some(prefix)=proof.strip_suffix(&suffix)else{return false;};
    let body=format!("{prefix}}}");
    if !verify_signature(host_pub,&body,sig){return false;}
    let Some(members)=roster.get("members").and_then(Value::as_array).filter(|v|v.len()<=max_members as usize)else{return false;};
    let host_ok=members.iter().any(|m|m.get("pub").and_then(Value::as_str)==Some(host_pub)
        &&m.get("roles").and_then(Value::as_array).is_some_and(|roles|roles.iter().any(|v|v.as_str()==Some("owner")))
        &&host_account.is_none_or(|id|m.get("accountId").and_then(Value::as_str)==Some(id)));
    let guest_ok=members.iter().any(|m|m.get("pub").and_then(Value::as_str)==Some(device_pub)&&m.get("accountId").and_then(Value::as_str)==Some(account_id));
    host_ok&&guest_ok
}
fn validate_room_record(room:&Value, account_id:&str, device_pub:&str)->Result<String,String> {
    let invalid=||"Invalid saved P2P community record.".to_string();
    let raw=room.as_object().ok_or_else(invalid)?;
    if raw.get("v").and_then(Value::as_u64)!=Some(1)
        || raw.get("accountId").and_then(Value::as_str)!=Some(account_id)
        || raw.get("devicePub").and_then(Value::as_str)!=Some(device_pub) {
        return Err("Saved P2P community belongs to another account or device.".into());
    }
    let id=raw.get("roomId").and_then(Value::as_str).filter(|id|hex_id(id,24)).ok_or_else(invalid)?;
    let title=raw.get("title").and_then(Value::as_str).filter(|s|valid_title(s)).ok_or_else(invalid)?;
    let role=raw.get("role").and_then(Value::as_str).filter(|x|matches!(*x,"host"|"guest")).ok_or_else(invalid)?;
    if raw.get("updatedAt").and_then(safe_time).is_none(){return Err(invalid());}
    if let Some(verified)=raw.get("hostAccountVerified") {
        if role!="guest"||verified.as_bool()!=Some(true)||!raw.get("hostAccountId").and_then(Value::as_str).is_some_and(valid_id){return Err(invalid());}
    }
    if let Some(host)=raw.get("hostAccountId") {
        let host_id=host.as_str().filter(|s|valid_id(s)).ok_or_else(invalid)?;
        if role=="host"&&host_id!=account_id{return Err(invalid());}
    }

    let invite=raw.get("invite").and_then(Value::as_object).ok_or_else(invalid)?;
    let host_pub=invite.get("hostPub").and_then(Value::as_str).filter(|p|decode_exact(p,32).is_some()).ok_or_else(invalid)?;
    let created=invite.get("createdAt").and_then(safe_time).ok_or_else(invalid)?;
    let expires=invite.get("expiresAt").and_then(safe_time).ok_or_else(invalid)?;
    if invite.get("v").and_then(Value::as_u64)!=Some(1)
        || invite.get("roomId").and_then(Value::as_str)!=Some(id)
        || invite.get("title").and_then(Value::as_str)!=Some(title)
        || expires<=created || expires-created>24*60*60_000
        || !invite.get("max").and_then(Value::as_u64).is_some_and(|n|(2..=10).contains(&n))
        || invite.get("secret").and_then(Value::as_str).and_then(|s|decode_exact(s,32)).is_none()
        || invite.get("sig").and_then(Value::as_str).and_then(|s|decode_exact(s,64)).is_none()
        || (role=="host"&&host_pub!=device_pub) || (role=="guest"&&host_pub==device_pub) {
        return Err(invalid());
    }
    // The invite signs a JSON array, so it remains verifiable even when map
    // order changes during native IPC. Never trust a merely shaped signature.
    let host_name=invite.get("hostName").and_then(Value::as_str).filter(|s|!s.trim().is_empty()&&s.chars().count()<=48).ok_or_else(invalid)?;
    let invite_max=invite.get("max").and_then(Value::as_u64).ok_or_else(invalid)?;
    let secret=invite.get("secret").and_then(Value::as_str).ok_or_else(invalid)?;
    let signature=invite.get("sig").and_then(Value::as_str).ok_or_else(invalid)?;
    let payload=serde_json::to_string(&serde_json::json!([1,id,title,host_pub,host_name,invite_max,created,expires,secret])).map_err(|_|invalid())?;
    if !verify_signature(host_pub,&payload,signature){return Err("Saved community invite signature is invalid.".into());}
    let history=raw.get("history").and_then(Value::as_array).filter(|h|h.len()<=MAX_HISTORY).ok_or_else(invalid)?;
    let mut history_ids=HashSet::with_capacity(history.len());
    for item in history {
        let entry=item.as_object().ok_or_else(invalid)?;
        if !entry.get("id").and_then(Value::as_str).is_some_and(|id|valid_id(id)&&history_ids.insert(id))
            || !entry.get("from").and_then(Value::as_str).is_some_and(|s|decode_exact(s,32).is_some())
            || !entry.get("name").and_then(Value::as_str).is_some_and(|s|!s.is_empty()&&s.chars().count()<=48)
            || !entry.get("text").and_then(Value::as_str).is_some_and(|s|!s.is_empty()&&s.chars().count()<=4000)
            || entry.get("ts").and_then(safe_time).is_none() {
            return Err(invalid());
        }
    }
    if role=="host" {
        if raw.get("hostAccountId").and_then(Value::as_str)!=Some(account_id)||raw.contains_key("guestRosterProof")||raw.contains_key("guestRoster"){return Err(invalid());}
        let state=raw.get("hostState").and_then(Value::as_object).ok_or_else(invalid)?;
        for (name,limit) in [("roleDefs",16usize),("memberRoles",256),("memberAccounts",256),("banned",256),("muted",256)]{
            if !state.get(name).and_then(Value::as_array).is_some_and(|a|a.len()<=limit){return Err(invalid());}
        }
        if state.get("rosterEpoch").and_then(safe_time).is_none(){return Err(invalid());}
    } else {
        if raw.contains_key("hostState")||raw.contains_key("guestRoster"){return Err(invalid());}
        let proof=raw.get("guestRosterProof").and_then(Value::as_str).ok_or_else(invalid)?;
        if !valid_guest_roster_proof(proof,id,host_pub,account_id,device_pub,raw.get("hostAccountId").and_then(Value::as_str),invite_max){
            return Err("Saved community membership proof is invalid.".into());
        }
    }
    Ok(id.to_string())
}

fn validate_rooms(rooms:&[Value], account_id:&str, device_pub:&str)->Result<(),String> {
    if rooms.len()>MAX_ROOMS {return Err("Saved P2P community limit reached.".into());}
    let mut ids=HashSet::with_capacity(rooms.len());
    for room in rooms {
        if !ids.insert(validate_room_record(room,account_id,device_pub)?){return Err("Duplicate saved P2P community.".into());}
    }
    if serde_json::to_vec(rooms).map_err(|_| "Invalid saved community registry.")?.len()>MAX_ROOM_BYTES{
        return Err("Saved community storage limit reached.".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn p2p_rooms_load(app:AppHandle,account_id:String)->Result<Vec<Value>,String> {
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let slot=scope_slot(&scope,"p2p-rooms-v1")?;
    let mut rooms=storage::load_scoped_json::<Vec<Value>>(&app,&slot,MAX_ROOM_BYTES).await?.unwrap_or_default();
    let previous=rooms.clone();
    let pruned=disappearing::prune_room_history(&mut rooms,&previous,now_millis());
    if !rooms.is_empty() {
        let pubkey=public_key(&identity_for_scope(&app,&scope).await?);
        validate_rooms(&rooms,&scope.user_id,&pubkey)?;
    }
    verify_cache_session(&scope)?;
    if pruned{storage::save_scoped_json(&app,&slot,MAX_ROOM_BYTES,&rooms).await?;}
    for room in &rooms{disappearing::purge_host_ledger(&app,&scope,room).await?;}
    recorded::purge_registry(&app,&scope,&rooms).await?;
    verify_cache_session(&scope)?;
    Ok(rooms)
}

#[tauri::command]
pub(crate) async fn p2p_rooms_save(app:AppHandle,account_id:String,mut rooms:Vec<Value>)->Result<(),String> {
    if rooms.len()>MAX_ROOMS{return Err("Saved P2P community limit reached.".into());}
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let slot=scope_slot(&scope,"p2p-rooms-v1")?;
    let pubkey=public_key(&identity_for_scope(&app,&scope).await?);
    // Never overwrite unreadable/wrong-owner previous data.
    let mut existing=storage::load_scoped_json::<Vec<Value>>(&app,&slot,MAX_ROOM_BYTES).await?.unwrap_or_default();
    let previous=existing.clone();disappearing::prune_room_history(&mut existing,&previous,now_millis());
    validate_rooms(&existing,&scope.user_id,&pubkey)?;
    disappearing::prune_room_history(&mut rooms,&existing,now_millis());
    validate_rooms(&rooms,&scope.user_id,&pubkey)?;
    verify_cache_session(&scope)?;
    storage::save_scoped_json(&app,&slot,MAX_ROOM_BYTES,&rooms).await?;
    for room in &rooms{disappearing::purge_host_ledger(&app,&scope,room).await?;}
    recorded::purge_registry(&app,&scope,&rooms).await?;
    verify_cache_session(&scope)
}

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct P2PControl {
    pub v:u8,pub kind:String,pub room_id:String,pub sender_id:String,pub target_id:String,
    pub exchange_id:String,pub expires_at:i64,pub code:String,
}

pub(crate) fn valid_control(control:&P2PControl)->bool {
    control.v==1 && matches!(control.kind.as_str(),"invite"|"offer"|"answer"|"delete")
        && hex_id(&control.room_id,24) && hex_id(&control.exchange_id,24)
        && valid_id(&control.sender_id)&&valid_id(&control.target_id)&&control.sender_id!=control.target_id
        && (0..=MAX_SAFE_INT).contains(&control.expires_at)
        && control.code.starts_with("ocp2p1:")&&control.code.len()>7
        && control.code[7..].bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'-'|b'_'))
        && (control.kind!="delete"||URL_SAFE_NO_PAD.decode(&control.code[7..]).is_ok_and(|sig|sig.len()==64))
        && serde_json::to_vec(control).is_ok_and(|json|json.len()+CONTROL_PREFIX.len()<=MAX_CONTROL_BYTES)
}

pub(crate) fn parse_control(text:&str)->Option<P2PControl> {
    if text.len()>MAX_CONTROL_BYTES{return None;}
    let value:P2PControl=serde_json::from_str(text.strip_prefix(CONTROL_PREFIX)?).ok()?;
    valid_control(&value).then_some(value)
}

#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct P2PControlReceipt {
    pub conversation_id:String,pub message_id:String,pub sender_id:String,pub created_at:String,
    pub control:P2PControl,
}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct StoredControlReceipt { receipt:P2PControlReceipt,wire_sha256:String }

impl StoredControlReceipt {
    fn matches_wire(&self,conversation_id:&str,message_id:&str,sender_id:&str,wire_sha256:&str)->bool{
        hex_id(wire_sha256,64)&&self.receipt.conversation_id==conversation_id
            &&self.receipt.message_id==message_id&&self.receipt.sender_id==sender_id
            &&self.wire_sha256==wire_sha256
    }
}
fn receipt_valid(scope:&AccountCacheSession,receipt:&StoredControlReceipt)->bool{
    let r=&receipt.receipt;
    if !hex_id(&receipt.wire_sha256,64)||!valid_id(&r.conversation_id)||!valid_id(&r.message_id)||!valid_id(&r.sender_id)
        ||!valid_control(&r.control)||r.sender_id!=r.control.sender_id{return false;}
    let inbound=r.control.target_id==scope.user_id&&r.control.sender_id!=scope.user_id;
    let outbound=r.control.sender_id==scope.user_id&&r.control.target_id!=scope.user_id;
    if !(inbound||outbound){return false;}
    let Ok(created)=time::OffsetDateTime::parse(&r.created_at,&time::format_description::well_known::Rfc3339)else{return false;};
    let ttl=if r.control.kind=="invite"{60*60_000}else{5*60_000};
    let elapsed=r.control.expires_at.saturating_sub(timestamp_millis(created));
    // Small clock-skew margin for creation/expiry; expired receipts remain
    // authentication proof but are not actionable in the pending inbox.
    (-120_000..=ttl+120_000).contains(&elapsed)
}

async fn load_receipts(app:&AppHandle,scope:&AccountCacheSession)->Result<Vec<StoredControlReceipt>,String>{
    let slot=scope_slot(scope,"p2p-controls-v1")?;
    let rows=storage::load_scoped_json::<Vec<StoredControlReceipt>>(app,&slot,MAX_RECEIPT_BYTES).await?.unwrap_or_default();
    if rows.len()>MAX_CONTROLS||rows.iter().any(|r|!receipt_valid(scope,r)){return Err("Invalid encrypted P2P receipt registry.".into());}
    Ok(rows)
}

/// Caller must hold E2EE_SESSION_SERIAL and already have authenticated the
/// ciphertext through the current ratchet. Never call for raw plaintext.
pub(crate) async fn admit_control_receipt(
    app:&AppHandle,scope:&AccountCacheSession,conversation_id:&str,message_id:&str,
    sender_id:&str,created_at:&str,wire_sha256:&str,control:&P2PControl,
)->Result<(),String>{
    let receipt=StoredControlReceipt{
        receipt:P2PControlReceipt{conversation_id:conversation_id.to_string(),message_id:message_id.to_string(),sender_id:sender_id.to_string(),created_at:created_at.to_string(),control:control.clone()},
        wire_sha256:wire_sha256.to_string(),
    };
    if !receipt_valid(scope,&receipt){return Err("Unauthenticated or invalid P2P control receipt.".into());}
    let mut rows=load_receipts(app,scope).await?;
    if let Some(prior)=rows.iter().find(|r|r.receipt.conversation_id==conversation_id&&r.receipt.message_id==message_id){
        if prior.wire_sha256!=wire_sha256||prior.receipt.sender_id!=sender_id||prior.receipt.control!=*control {
            return Err("Conflicting P2P control receipt.".into());
        }
        return Ok(());
    }
    if rows.len()>=MAX_CONTROLS{
        // Prefer evicting expired handshake traffic first; preserve recent
        // authenticated invite metadata/card proof as long as possible.
        let now=now_millis();
        let evict=rows.iter().position(|r|!matches!(r.receipt.control.kind.as_str(),"invite"|"delete")&&r.receipt.control.expires_at<=now)
            .or_else(||rows.iter().position(|r|r.receipt.control.expires_at<=now)).unwrap_or(0);
        rows.remove(evict);
    }
    rows.push(receipt);
    storage::save_scoped_json(app,&scope_slot(scope,"p2p-controls-v1")?,MAX_RECEIPT_BYTES,&rows).await
}

/// Caller holds E2EE_SESSION_SERIAL; exact wire fingerprint distinguishes a
/// cached authenticated decryption from altered/raw messages with the same ID.
pub(crate) async fn find_control_receipt(
    app:&AppHandle,scope:&AccountCacheSession,conversation_id:&str,message_id:&str,sender_id:&str,wire_sha256:&str,
)->Result<Option<P2PControl>,String>{
    if !hex_id(wire_sha256,64){return Ok(None);}
    Ok(load_receipts(app,scope).await?.into_iter().find(|r|
        r.matches_wire(conversation_id,message_id,sender_id,wire_sha256)
    ).map(|r|r.receipt.control))
}

fn remove_receipt_rows(rows:&mut Vec<StoredControlReceipt>,conversation_id:&str,message_id:&str)->bool{
    let old_len=rows.len();
    rows.retain(|row|row.receipt.conversation_id!=conversation_id||row.receipt.message_id!=message_id);
    rows.len()!=old_len
}

/// Caller holds E2EE_SESSION_SERIAL. A deletion or edit invalidates all
/// previously authenticated wire projections for this exact message only.
pub(crate) async fn remove_control_receipt(
    app:&AppHandle,scope:&AccountCacheSession,conversation_id:&str,message_id:&str,
)->Result<(),String>{
    if !valid_id(conversation_id)||!valid_id(message_id){return Err("Invalid P2P receipt identity.".into());}
    let mut rows=load_receipts(app,scope).await?;
    if remove_receipt_rows(&mut rows,conversation_id,message_id){
        storage::save_scoped_json(app,&scope_slot(scope,"p2p-controls-v1")?,MAX_RECEIPT_BYTES,&rows).await?;
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn p2p_controls_load(app:AppHandle,account_id:String)->Result<Vec<P2PControlReceipt>,String>{
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    let scope=checked_scope(&account_id)?;
    let now=now_millis();
    let rows=load_receipts(&app,&scope).await?.into_iter().filter(|r|matches!(r.receipt.control.kind.as_str(),"invite"|"delete")||r.receipt.control.expires_at>now).map(|r|r.receipt).collect();
    verify_cache_session(&scope)?;
    Ok(rows)
}

#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::json;
    fn scope(origin:&str,account:&str)->AccountCacheSession{
        AccountCacheSession{origin:origin.into(),user_id:account.into(),token_sha256:"synthetic".into()}
    }
    fn pair()->Ed25519KeyPair{
        let document=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        decode_identity(&IdentityRecord{v:1,pkcs8:document.as_ref().to_vec()}).unwrap()
    }
    #[test]
    fn p2p_slot_names_separate_same_account_across_origins_and_accounts(){
        let a=scope("https://server.example","alice");
        let canonical=scope("HTTPS://SERVER.EXAMPLE:443/","alice");
        let b=scope("https://server.example","bob");
        let c=scope("https://other.example","alice");
        assert_eq!(scope_slot(&a,"p2p-rooms-v1").unwrap(),scope_slot(&canonical,"p2p-rooms-v1").unwrap());
        assert_ne!(scope_slot(&a,"p2p-rooms-v1").unwrap(),scope_slot(&b,"p2p-rooms-v1").unwrap());
        assert_ne!(scope_slot(&a,"p2p-rooms-v1").unwrap(),scope_slot(&c,"p2p-rooms-v1").unwrap());
        assert_ne!(scope_slot(&a,"p2p-rooms-v1").unwrap(),scope_slot(&a,"p2p-identity-v1").unwrap());
    }
    #[test]
    fn p2p_native_signature_standard_base64_interop_and_forgery_rejection(){
        let a=pair();let b=pair();
        let payload="[1,\"synthetic\"]";
        let signature=STANDARD.encode(a.sign(payload.as_bytes()).as_ref());
        assert!(verify_signature(&public_key(&a),payload,&signature));
        assert!(!verify_signature(&public_key(&b),payload,&signature));
        assert!(!verify_signature(&public_key(&a),"tampered",&signature));
        assert!(!verify_signature("wrong",payload,&signature));
        assert!(!verify_signature(&public_key(&a),payload,"wrong"));
        assert!(!verify_signature(&public_key(&a),&"x".repeat(MAX_PAYLOAD+1),&signature));
    }
    #[test]
    fn p2p_registry_rejects_cross_actor_duplicates_and_bad_shape(){
        let host_pair=pair();
        let pubkey=public_key(&host_pair);
        let room_id="00112233445566778899aabb";
        let secret=STANDARD.encode([7u8;32]);
        let payload=serde_json::to_string(&json!([1,room_id,"Synthetic Room",pubkey,"Alice",10,1700000000000i64,1700003600000i64,secret])).unwrap();
        let signature=STANDARD.encode(host_pair.sign(payload.as_bytes()).as_ref());
        let room=json!({"v":1,"accountId":"alice","devicePub":pubkey,"roomId":room_id,
            "title":"Synthetic Room","role":"host","updatedAt":1700000000000i64,"history":[],"hostAccountId":"alice",
            "hostState":{"roleDefs":[],"memberRoles":[[pubkey,["owner"]]],"memberAccounts":[[pubkey,"alice"]],"banned":[],"muted":[],"rosterEpoch":1},
            "invite":{"v":1,"roomId":room_id,"title":"Synthetic Room","hostPub":pubkey,
                "hostName":"Alice","max":10,"createdAt":1700000000000i64,"expiresAt":1700003600000i64,
                "secret":secret,"sig":signature}});
        assert!(validate_rooms(&[room.clone()],"alice",&pubkey).is_ok());
        assert!(validate_rooms(&[room.clone()],"bob",&pubkey).is_err());
        assert!(validate_rooms(&[room.clone()],"alice",&public_key(&pair())).is_err());
        assert!(validate_rooms(&[room.clone(),room.clone()],"alice",&pubkey).is_err());
        let mut bad=room.clone();bad["invite"]["title"]=json!("tampered");
        assert!(validate_rooms(&[bad],"alice",&pubkey).is_err());
        let guest_pub=public_key(&pair());
        // Build literal compact JSON in protocol insertion order, not
        // serde_json::Value (which orders maps differently on persistence).
        let roster_body=format!(r#"{{"t":"roster","roomId":"{room_id}","epoch":2,"members":[{{"pub":"{pubkey}","name":"Alice","roles":["owner"],"accountId":"alice"}},{{"pub":"{guest_pub}","name":"Bob","roles":["member"],"accountId":"bob"}}],"roleDefs":[]}}"#);
        let roster_sig=STANDARD.encode(host_pair.sign(roster_body.as_bytes()).as_ref());
        let proof=format!("{},\"sig\":\"{roster_sig}\"}}",roster_body.strip_suffix('}').unwrap());
        let guest=json!({"v":1,"accountId":"bob","devicePub":guest_pub,"roomId":room_id,"title":"Synthetic Room","role":"guest",
            "updatedAt":1700000000000i64,"history":[],"invite":room["invite"],"hostAccountId":"alice","guestRosterProof":proof});
        assert!(validate_rooms(&[guest.clone()],"bob",&guest_pub).is_ok());
        let mut verified=guest.clone();verified["hostAccountVerified"]=json!(true);
        assert!(validate_rooms(&[verified.clone()],"bob",&guest_pub).is_ok());
        verified.as_object_mut().unwrap().remove("hostAccountId");
        assert!(validate_rooms(&[verified],"bob",&guest_pub).is_err());
        let mut unbound=guest.clone();unbound.as_object_mut().unwrap().remove("hostAccountId");
        assert!(validate_rooms(&[unbound],"bob",&guest_pub).is_ok());
        // This is the actual serialization behavior of encrypted native JSON:
        // surrounding keys reorder; the proof string is byte-for-byte intact.
        let roundtrip:Value=serde_json::from_str(&serde_json::to_string(&guest).unwrap()).unwrap();
        assert_eq!(roundtrip["guestRosterProof"],guest["guestRosterProof"]);
        assert!(validate_rooms(&[roundtrip],"bob",&guest_pub).is_ok());
        let mut tampered=guest;tampered["guestRosterProof"]=json!(proof.replace("Bob","Mallory"));
        assert!(validate_rooms(&[tampered],"bob",&guest_pub).is_err());
        let mut bad=room;bad["history"]=json!(vec![json!({});201]);
        assert!(validate_rooms(&[bad],"alice",&pubkey).is_err());
    }
    #[test]
    fn p2p_control_wire_shape_and_provenance_fields_fail_closed(){
        let scope=scope("https://server.example","alice");
        let created="2026-01-03T11:00:00Z";
        let when=timestamp_millis(time::OffsetDateTime::parse(created,&time::format_description::well_known::Rfc3339).unwrap());
        let control=P2PControl{v:1,kind:"offer".into(),room_id:"00112233445566778899aabb".into(),sender_id:"bob".into(),target_id:"alice".into(),
            exchange_id:"ffeeddccbbaa998877665544".into(),expires_at:when+60_000,code:"ocp2p1:safe_code".into()};
        let wire=format!("{CONTROL_PREFIX}{}",serde_json::to_string(&control).unwrap());
        assert_eq!(parse_control(&wire),Some(control.clone()));
        assert!(parse_control("OCP2P-CTRL1:{}").is_none());
        assert!(parse_control(&format!("{CONTROL_PREFIX}{}", "x".repeat(MAX_CONTROL_BYTES))).is_none());
        let mut receipt=StoredControlReceipt{receipt:P2PControlReceipt{conversation_id:"conversation".into(),message_id:"message".into(),sender_id:"bob".into(),created_at:created.into(),control},wire_sha256:"a".repeat(64)};
        assert!(receipt_valid(&scope,&receipt));
        let hash="a".repeat(64);
        assert!(receipt.matches_wire("conversation","message","bob",&hash));
        assert!(!receipt.matches_wire("conversation","message","mallory",&hash));
        assert!(!receipt.matches_wire("other","message","bob",&hash));
        assert!(!receipt.matches_wire("conversation","changed","bob",&hash));
        assert!(!receipt.matches_wire("conversation","message","bob",&"b".repeat(64)));
        assert!(!receipt.matches_wire("conversation","message","bob","invalid"));
        let mut unrelated=receipt.clone();unrelated.receipt.conversation_id="other".into();
        let mut rows=vec![receipt.clone(),unrelated.clone()];
        assert!(!remove_receipt_rows(&mut rows,"conversation","not-this-message"));
        assert_eq!(rows.len(),2);
        assert!(remove_receipt_rows(&mut rows,"conversation","message"));
        assert_eq!(rows.len(),1);
        assert!(rows[0].matches_wire("other","message","bob",&hash));
        assert!(!remove_receipt_rows(&mut rows,"conversation","message"));
        let mut outgoing=receipt.clone();
        outgoing.receipt.sender_id="alice".into();
        outgoing.receipt.control.sender_id="alice".into();
        outgoing.receipt.control.target_id="bob".into();
        assert!(receipt_valid(&scope,&outgoing));
        let other=AccountCacheSession{origin:"https://server.example".into(),user_id:"mallory".into(),token_sha256:"synthetic".into()};
        assert!(!receipt_valid(&other,&outgoing));
        receipt.receipt.sender_id="mallory".into();
        assert!(!receipt_valid(&scope,&receipt));
        receipt.receipt.sender_id="bob".into();receipt.receipt.control.target_id="mallory".into();
        assert!(!receipt_valid(&scope,&receipt));
        receipt.receipt.control.target_id="alice".into();receipt.receipt.control.expires_at=when+86_400_000;
        assert!(!receipt_valid(&scope,&receipt));
        // A deletion proof is a compact owner signature, not a bearer invite.
        receipt.receipt.control.kind="delete".into();
        receipt.receipt.control.expires_at=when+60_000;
        assert!(!receipt_valid(&scope,&receipt)); // malformed short signature
        receipt.receipt.control.code=format!("ocp2p1:{}",URL_SAFE_NO_PAD.encode([0u8;64]));
        assert!(receipt_valid(&scope,&receipt)); // valid wire/provenance; owner key verified in room UI
        assert!(receipt.receipt.control.expires_at<now_millis());
        // Offline delivery uses original server creation time, not current time.
        assert!(receipt_valid(&scope,&receipt));
    }
}