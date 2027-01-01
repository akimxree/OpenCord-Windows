//! Dedicated recorded community media: encrypted bounded staging, signed
//! durable commit and per-recipient targeted claim. Generic files unchanged.
use super::*;
use std::collections::HashMap;
use std::sync::{Mutex,OnceLock};
use uuid::Uuid;
const REQUEST_DOMAIN:&str="opencord-p2p-recorded-request-v1";
const OFFER_DOMAIN:&str="opencord-p2p-recorded-offer-v1";
const FORWARD_REQUEST_DOMAIN:&str="opencord-p2p-recorded-forward-request-v2";
const FORWARD_OFFER_DOMAIN:&str="opencord-p2p-recorded-forward-offer-v2";
const CLAIM_DOMAIN:&str="opencord-p2p-recorded-claim-v1";
const AUDIO_MAX:usize=8*1024*1024;
const VIDEO_MAX:usize=50*1024*1024;
const PHOTO_MAX:usize=8*1024*1024;
const QUOTA:usize=200*1024*1024;
const MAX_ROWS:usize=32;
const MAX_TOMBSTONES:usize=1024;
const MAX_LEDGER:usize=2*1024*1024;
const PENDING_MS:i64=10*60_000;
const VIEW_MS:i64=24*60*60_000;
const STREAM_MS:i64=10*60_000;
const NEVER:i64=253_402_300_799_999;
const MAX_STREAMS:usize=8;
const SLOT:&str="p2p-recorded-media-v1";

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct ForwardMetadata{sender_display_name:Option<String>}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Request{room_id:String,client_id:String,sender_pub:String,sender_account_id:String,requested_at:i64,kind:String,mime:String,size:usize,duration_ms:u64,view_once:bool,sha256:String,#[serde(default,skip_serializing_if="Option::is_none")] forwarded:Option<ForwardMetadata>,signature:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Entry{id:String,room_id:String,from:String,sender_account_id:String,name:String,kind:String,mime:String,size:usize,duration_ms:u64,view_once:bool,ts:i64,expires_at:i64,host_proof:String,sha256:String,#[serde(default,skip_serializing_if="Option::is_none")] forwarded:Option<ForwardMetadata>}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Recipient{pub_key:String,account_id:String}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Row{request:Request,name:String,upload_id:String,created_at:i64,entry:Option<Entry>,recipients:Vec<Recipient>,claimed_accounts:Vec<String>}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Tombstone{id:String,requested_at:i64,expires_at:i64}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Ledger{v:u8,clock_floor:i64,rows:Vec<Row>,tombstones:Vec<Tombstone>}
impl Default for Ledger{fn default()->Self{Self{v:1,clock_floor:0,rows:vec![],tombstones:vec![]}}}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Offer{entry:Entry,recipients:Vec<Recipient>,claimed_accounts:Vec<String>}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Begin{upload_id:Option<String>,offer:Option<Offer>,chunk_bytes:usize}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Claim{room_id:String,media_id:String,recipient_pub:String,recipient_account_id:String,claim_id:String,requested_at:i64,signature:String}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Grant{stream_id:String,entry:Entry,consumed:bool,chunk_bytes:usize}
#[derive(Clone)]
struct Stream{scope:AccountCacheSession,room_id:String,media_id:String,recipient_pub:String,recipient_account:String,next:usize,expires_at:i64}
static STREAMS:OnceLock<Mutex<HashMap<String,Stream>>>=OnceLock::new();
fn uuid_id(s:&str)->bool{Uuid::parse_str(s).is_ok_and(|v|!v.is_nil()&&v.to_string()==s)}
fn timestamp(t:i64)->bool{(0..=MAX_SAFE_INT).contains(&t)}
fn name(s:&str)->bool{!s.trim().is_empty()&&s.encode_utf16().count()<=48&&!s.chars().any(char::is_control)}
fn kind_valid(kind:&str,mime:&str,size:usize,duration:u64,view_once:bool)->bool{
    if mime.len()>128||!mime.bytes().all(|b|(32..=126).contains(&b))||size==0{return false;}
    if kind=="photo" { return view_once&&duration==0&&size<=PHOTO_MAX&&matches!(mime,"image/png"|"image/jpeg"|"image/webp"); }
    if duration==0{return false;}
    match kind{
        "audio"=>size<=AUDIO_MAX&&duration<=600_000&&matches!(mime.split(';').next(),Some("audio/webm"|"audio/mp4"|"audio/ogg")),
        "video"=>size<=VIDEO_MAX&&duration<=90_000&&matches!(mime.split(';').next(),Some("video/webm"|"video/mp4")),
        _=>false,
    }
}
fn valid_forward(meta:&Option<ForwardMetadata>,kind:&str,once:bool)->bool{meta.as_ref().is_none_or(|m|!once&&matches!(kind,"audio"|"video")&&m.sender_display_name.as_ref().is_none_or(|s|name(s)&&s.trim()==s))}
fn request_payload(r:&Request)->Result<String,String>{let mut p=serde_json::json!([if r.forwarded.is_some(){FORWARD_REQUEST_DOMAIN}else{REQUEST_DOMAIN},r.room_id,r.client_id,r.sender_pub,r.sender_account_id,r.requested_at,r.kind,r.mime,r.size,r.duration_ms,r.view_once,r.sha256]);if let Some(m)=&r.forwarded{p.as_array_mut().ok_or("Invalid recorded media.")?.push(serde_json::json!(m.sender_display_name));}serde_json::to_string(&p).map_err(|_|"Invalid recorded media.".into())}
fn offer_payload(e:&Entry)->Result<String,String>{let mut p=serde_json::json!([if e.forwarded.is_some(){FORWARD_OFFER_DOMAIN}else{OFFER_DOMAIN},e.id,e.room_id,e.from,e.sender_account_id,e.name,e.kind,e.mime,e.size,e.duration_ms,e.view_once,e.ts,e.expires_at,e.sha256]);if let Some(m)=&e.forwarded{p.as_array_mut().ok_or("Invalid recorded media offer.")?.push(serde_json::json!(m.sender_display_name));}serde_json::to_string(&p).map_err(|_|"Invalid recorded media offer.".into())}
fn claim_payload(c:&Claim)->Result<String,String>{serde_json::to_string(&serde_json::json!([CLAIM_DOMAIN,c.room_id,c.media_id,c.recipient_pub,c.recipient_account_id,c.claim_id,c.requested_at])).map_err(|_|"Invalid recorded media claim.".into())}
fn valid_request(r:&Request)->bool{
    hex_id(&r.room_id,24)&&uuid_id(&r.client_id)&&decode_exact(&r.sender_pub,32).is_some()&&valid_id(&r.sender_account_id)&&timestamp(r.requested_at)
        &&kind_valid(&r.kind,&r.mime,r.size,r.duration_ms,r.view_once)&&valid_forward(&r.forwarded,&r.kind,r.view_once)&&hex_id(&r.sha256,64)&&request_payload(r).is_ok_and(|p|verify_signature(&r.sender_pub,&p,&r.signature))
}
fn valid_entry(e:&Entry,host:&str)->bool{
    uuid_id(&e.id)&&hex_id(&e.room_id,24)&&decode_exact(&e.from,32).is_some()&&valid_id(&e.sender_account_id)&&name(&e.name)
        &&kind_valid(&e.kind,&e.mime,e.size,e.duration_ms,e.view_once)&&valid_forward(&e.forwarded,&e.kind,e.view_once)&&timestamp(e.ts)&&timestamp(e.expires_at)&&hex_id(&e.sha256,64)
        &&(if e.view_once{e.ts.checked_add(VIEW_MS)==Some(e.expires_at)}else{e.expires_at==NEVER})
        &&offer_payload(e).is_ok_and(|p|verify_signature(host,&p,&e.host_proof))
}
fn valid_claim(c:&Claim)->bool{hex_id(&c.room_id,24)&&uuid_id(&c.media_id)&&uuid_id(&c.claim_id)&&decode_exact(&c.recipient_pub,32).is_some()
    &&valid_id(&c.recipient_account_id)&&timestamp(c.requested_at)&&claim_payload(c).is_ok_and(|p|verify_signature(&c.recipient_pub,&p,&c.signature))}
fn offer(row:&Row)->Option<Offer>{Some(Offer{entry:row.entry.clone()?,recipients:row.recipients.clone(),claimed_accounts:row.claimed_accounts.clone()})}
fn allowed_member(room:&Value,pubkey:&str,account:&str,chat:bool)->bool{
    let state=&room["hostState"];
    let owns=state["memberAccounts"].as_array().is_some_and(|rows|rows.iter().any(|x|x.get(0).and_then(Value::as_str)==Some(pubkey)&&x.get(1).and_then(Value::as_str)==Some(account)));
    if !owns||state["banned"].as_array().is_some_and(|v|v.iter().any(|p|p.as_str()==Some(pubkey))){return false;}
    let Some(roles)=state["memberRoles"].as_array().and_then(|rows|rows.iter().find(|x|x.get(0).and_then(Value::as_str)==Some(pubkey))).and_then(|x|x.get(1)).and_then(Value::as_array)else{return false;};
    if !chat{return true;}
    if state["muted"].as_array().is_some_and(|v|v.iter().any(|p|p.as_str()==Some(pubkey))){return false;}
    if room["devicePub"].as_str()==Some(pubkey){return room["hostAccountId"].as_str()==Some(account)&&roles.iter().any(|x|x.as_str()==Some("owner"));}
    state["roleDefs"].as_array().is_some_and(|defs|defs.iter().any(|d|roles.iter().any(|r|r.as_str()==d["id"].as_str())
        &&d["permissions"].as_array().is_some_and(|p|p.iter().any(|x|x.as_str()==Some("chat")))))
}
fn recipients(room:&Value)->Vec<Recipient>{
    room["hostState"]["memberAccounts"].as_array().into_iter().flatten().filter_map(|row|{
        let p=row.get(0)?.as_str()?;let a=row.get(1)?.as_str()?;
        (decode_exact(p,32).is_some()&&valid_id(a)&&allowed_member(room,p,a,false)).then(||Recipient{pub_key:p.into(),account_id:a.into()})
    }).take(256).collect()
}
fn valid_ledger(l:&Ledger,host:&str)->bool{
    let mut ids=HashSet::new();let mut reserved=0usize;
    if l.v!=1||!timestamp(l.clock_floor)||l.rows.len()>MAX_ROWS||l.tombstones.len()>MAX_TOMBSTONES{return false;}
    if !l.rows.iter().all(|r|{
        reserved=reserved.saturating_add(r.request.size);
        let mut pubs=HashSet::new();let mut claims=HashSet::new();
        valid_request(&r.request)&&ids.insert(&r.request.client_id)&&name(&r.name)&&uuid_id(&r.upload_id)&&timestamp(r.created_at)
        &&r.recipients.len()<=256&&r.recipients.iter().all(|p|decode_exact(&p.pub_key,32).is_some()&&valid_id(&p.account_id)&&pubs.insert(&p.pub_key))
        &&r.claimed_accounts.len()<=256&&r.claimed_accounts.iter().all(|a|valid_id(a)&&claims.insert(a)&&r.recipients.iter().any(|p|&p.account_id==a))
        &&r.entry.as_ref().is_none_or(|e|valid_entry(e,host)&&e.id==r.request.client_id&&e.room_id==r.request.room_id&&e.from==r.request.sender_pub&&e.sender_account_id==r.request.sender_account_id
            &&e.name==r.name&&e.kind==r.request.kind&&e.mime==r.request.mime&&e.size==r.request.size&&e.duration_ms==r.request.duration_ms&&e.view_once==r.request.view_once&&e.sha256==r.request.sha256&&e.forwarded==r.request.forwarded)
    })||reserved>QUOTA{return false;}
    l.tombstones.iter().all(|r|uuid_id(&r.id)&&ids.insert(&r.id)&&timestamp(r.requested_at)&&timestamp(r.expires_at))
}
async fn rooms_for_scope(app:&AppHandle,scope:&AccountCacheSession)->Result<(Vec<Value>,Ed25519KeyPair),String>{
    let pair=identity_for_scope(app,scope).await?;let rooms=storage::load_scoped_json::<Vec<Value>>(app,&scope_slot(scope,"p2p-rooms-v1")?,MAX_ROOM_BYTES).await?.unwrap_or_default();
    validate_rooms(&rooms,&scope.user_id,&public_key(&pair))?;Ok((rooms,pair))
}
fn owned_room<'a>(rooms:&'a[Value],scope:&AccountCacheSession,room_id:&str)->Result<&'a Value,String>{
    rooms.iter().find(|r|r["roomId"].as_str()==Some(room_id)&&r["role"].as_str()==Some("host")&&r["hostAccountId"].as_str()==Some(&scope.user_id)).ok_or("Owned community unavailable.".into())
}
async fn load(app:&AppHandle,scope:&AccountCacheSession,slot:&str)->Result<(Ledger,Vec<Value>,Ed25519KeyPair),String>{
    let (rooms,pair)=rooms_for_scope(app,scope).await?;
    let mut l=storage::load_p2p_scheduled_json::<Ledger>(app,slot,MAX_LEDGER).await?.unwrap_or_default();
    if !valid_ledger(&l,&public_key(&pair)){return Err("Recorded media ledger invalid.".into());}
    prune(app,slot,&mut l,&rooms,now_millis()).await?;
    Ok((l,rooms,pair))
}
async fn save(app:&AppHandle,slot:&str,l:&Ledger)->Result<(),String>{storage::save_p2p_scheduled_json(app,slot,MAX_LEDGER,l).await}
async fn prune(app:&AppHandle,slot:&str,l:&mut Ledger,rooms:&[Value],now:i64)->Result<(),String>{
    let now=l.clock_floor.max(now);let before=l.tombstones.len();l.tombstones.retain(|t|t.expires_at>now);
    let expired:Vec<String>=l.rows.iter().filter(|row|!rooms.iter().any(|r|r["roomId"].as_str()==Some(&row.request.room_id)&&r["role"].as_str()==Some("host"))
        ||row.entry.as_ref().map_or(row.created_at.saturating_add(PENDING_MS)<=now,|e|e.expires_at<=now)).map(|r|r.request.client_id.clone()).collect();
    if expired.is_empty()&&before==l.tombstones.len(){l.clock_floor=now;return Ok(());}
    if l.tombstones.len()+expired.len()>MAX_TOMBSTONES{return Err("Recorded media tombstone limit reached.".into());}
    // Delete encrypted bytes before removing their references. If cleanup
    // fails, leave ledger intact and refuse new media until retry.
    for id in &expired{storage::p2p_media_delete(app,slot,id).await?;}
    let mut keep=Vec::new();for row in l.rows.drain(..){if expired.contains(&row.request.client_id){
        l.tombstones.push(Tombstone{id:row.request.client_id,requested_at:row.request.requested_at,expires_at:now.saturating_add(30*VIEW_MS)});
    }else{keep.push(row);}}l.rows=keep;l.clock_floor=now;save(app,slot,l).await
}
fn reserve(l:&Ledger,r:&Request,now:i64)->Result<(),String>{
    if r.requested_at<now.saturating_sub(PENDING_MS)||r.requested_at>now.saturating_add(120_000){return Err("Recording request expired.".into());}
    if l.tombstones.iter().any(|t|t.id==r.client_id)||l.rows.len()>=MAX_ROWS||
        l.rows.iter().map(|x|x.request.size).sum::<usize>().saturating_add(r.size)>QUOTA||
        l.rows.iter().filter(|x|x.entry.is_none()).count()>=4||
        l.rows.iter().filter(|x|x.entry.is_none()&&x.request.sender_account_id==r.sender_account_id).count()>=2{
        return Err("Recorded media storage or transfer limit reached.".into());
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn p2p_media_begin(app:AppHandle,account_id:String,request:Request,sender_name:String)->Result<Begin,String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    if !valid_request(&request)||!name(&sender_name){return Err("Invalid recording request.".into());}
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let (mut l,rooms,_)=load(&app,&scope,&slot).await?;let room=owned_room(&rooms,&scope,&request.room_id)?;
    if !allowed_member(room,&request.sender_pub,&request.sender_account_id,true){return Err("Recording sender not authorized.".into());}
    if let Some(i)=l.rows.iter().position(|r|r.request.client_id==request.client_id){
        if l.rows[i].request!=request{return Err("Recording occurrence conflict.".into());}
        if let Some(offer)=offer(&l.rows[i]){return Ok(Begin{upload_id:None,offer:Some(offer),chunk_bytes:storage::P2P_MEDIA_CHUNK});}
        // Retrying an incomplete upload restarts from block zero with a fresh
        // token. The original uncommitted ciphertext is removed first.
        storage::p2p_media_delete(&app,&slot,&request.client_id).await?;
        l.rows.remove(i);
    }
    reserve(&l,&request,now_millis().max(l.clock_floor))?;
    let upload_id=Uuid::new_v4().to_string();
    l.rows.push(Row{request,name:sender_name,upload_id:upload_id.clone(),created_at:now_millis(),entry:None,recipients:vec![],claimed_accounts:vec![]});
    verify_cache_session(&scope)?;save(&app,&slot,&l).await?;verify_cache_session(&scope)?;
    Ok(Begin{upload_id:Some(upload_id),offer:None,chunk_bytes:storage::P2P_MEDIA_CHUNK})
}
fn upload_row<'a>(l:&'a Ledger,id:&str,upload_id:&str,sender:&str)->Result<&'a Row,String>{
    l.rows.iter().find(|r|r.request.client_id==id&&r.upload_id==upload_id&&r.entry.is_none()&&r.request.sender_pub==sender).ok_or("Recording upload unavailable.".into())
}
#[tauri::command]
pub(crate) async fn p2p_media_append(app:AppHandle,account_id:String,media_id:String,upload_id:String,sender_pub:String,index:usize,data:String)->Result<(),String>{
    if data.len()>4*((storage::P2P_MEDIA_CHUNK+2)/3){return Err("Media block too large.".into());}
    let bytes=STANDARD.decode(&data).map_err(|_|"Invalid recording block.")?;
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    // Begin/commit authorize against authenticated saved membership. Every
    // chunk is scoped to the durable reservation + private upload UUID.
    let l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_LEDGER).await?.ok_or("Recording upload unavailable.")?;
    let row=upload_row(&l,&media_id,&upload_id,&sender_pub)?;
    if now_millis().max(l.clock_floor)>=row.created_at.saturating_add(PENDING_MS){return Err("Recording upload expired.".into());}
    storage::p2p_media_append(&app,&slot,&media_id,row.request.size,index,&bytes).await?;verify_cache_session(&scope)
}
#[tauri::command]
pub(crate) async fn p2p_media_finish(app:AppHandle,account_id:String,media_id:String,upload_id:String,sender_pub:String)->Result<Offer,String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let (mut l,rooms,pair)=load(&app,&scope,&slot).await?;
    let r=upload_row(&l,&media_id,&upload_id,&sender_pub)?.clone();let room=owned_room(&rooms,&scope,&r.request.room_id)?;
    if !allowed_member(room,&r.request.sender_pub,&r.request.sender_account_id,true){return Err("Recording sender not authorized.".into());}
    storage::p2p_media_commit(&app,&slot,&media_id,r.request.size,&r.request.sha256,&r.request.mime).await?;
    let now=now_millis().max(l.clock_floor);
    let mut e=Entry{id:media_id.clone(),room_id:r.request.room_id.clone(),from:r.request.sender_pub.clone(),sender_account_id:r.request.sender_account_id.clone(),
        name:r.name.clone(),kind:r.request.kind.clone(),mime:r.request.mime.clone(),size:r.request.size,duration_ms:r.request.duration_ms,view_once:r.request.view_once,
        ts:now,expires_at:if r.request.view_once{now.checked_add(VIEW_MS).ok_or("Invalid media expiry.")?}else{NEVER},host_proof:String::new(),sha256:r.request.sha256.clone(),forwarded:r.request.forwarded.clone()};
    e.host_proof=STANDARD.encode(pair.sign(offer_payload(&e)?.as_bytes()).as_ref());
    let row=l.rows.iter_mut().find(|row|row.request.client_id==media_id).ok_or("Recording upload unavailable.")?;
    row.entry=Some(e);row.recipients=recipients(room);
    let result=offer(row).ok_or("Recording commit failed.")?;
    verify_cache_session(&scope)?;if !valid_ledger(&l,&public_key(&pair)){return Err("Recorded media ledger invalid.".into());}
    save(&app,&slot,&l).await?;verify_cache_session(&scope)?;Ok(result)
}
#[tauri::command]
pub(crate) async fn p2p_media_abort(app:AppHandle,account_id:String,media_id:String,upload_id:String,sender_pub:String)->Result<(),String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let (mut l,_,_)=load(&app,&scope,&slot).await?;upload_row(&l,&media_id,&upload_id,&sender_pub)?;
    storage::p2p_media_delete(&app,&slot,&media_id).await?;l.rows.retain(|r|r.request.client_id!=media_id);save(&app,&slot,&l).await
}
#[tauri::command]
pub(crate) async fn p2p_media_list(app:AppHandle,account_id:String,room_id:String)->Result<Vec<Offer>,String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let (l,rooms,_)=load(&app,&scope,&slot).await?;owned_room(&rooms,&scope,&room_id)?;
    verify_cache_session(&scope)?;Ok(l.rows.iter().filter(|row|row.request.room_id==room_id).filter_map(offer).collect())
}
fn authorize_claim(row:&mut Row,claim:&Claim,now:i64)->Result<(Entry,bool),String>{
    let entry=row.entry.clone().ok_or("Recording unavailable.")?;
    if entry.expires_at<=now||entry.room_id!=claim.room_id||entry.id!=claim.media_id||!row.recipients.iter().any(|r|r.pub_key==claim.recipient_pub&&r.account_id==claim.recipient_account_id){
        return Err("Recording unavailable for this recipient.".into());
    }
    if entry.view_once{
        if row.claimed_accounts.iter().any(|a|a==&claim.recipient_account_id){return Err("Recording already consumed.".into());}
        row.claimed_accounts.push(claim.recipient_account_id.clone());
    }
    let consumed=entry.view_once;Ok((entry,consumed))
}
#[tauri::command]
pub(crate) async fn p2p_media_claim(app:AppHandle,account_id:String,claim:Claim)->Result<Grant,String>{
    if !valid_claim(&claim){return Err("Invalid recording claim.".into());}
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let (mut l,rooms,_)=load(&app,&scope,&slot).await?;let room=owned_room(&rooms,&scope,&claim.room_id)?;
    let now=now_millis().max(l.clock_floor);
    if claim.requested_at<now.saturating_sub(PENDING_MS)||claim.requested_at>now.saturating_add(120_000)||!allowed_member(room,&claim.recipient_pub,&claim.recipient_account_id,false){
        return Err("Recording recipient not authorized.".into());}
    {
        let mut streams=STREAMS.get_or_init(||Mutex::new(HashMap::new())).lock().map_err(|_|"Media stream state unavailable.")?;
        streams.retain(|_,s|s.expires_at>now&&s.scope==scope);
        if streams.len()>=MAX_STREAMS{return Err("Too many active recording streams.".into());}
    }
    let row=l.rows.iter_mut().find(|r|r.request.client_id==claim.media_id).ok_or("Recording unavailable.")?;
    let (entry,consumed)=authorize_claim(row,&claim,now)?;
    // Durable once-account consumption BEFORE any stream can read a byte.
    if consumed{save(&app,&slot,&l).await?;}
    verify_cache_session(&scope)?;
    let stream_id=Uuid::new_v4().to_string();let expires=now.saturating_add(STREAM_MS).min(entry.expires_at);
    STREAMS.get_or_init(||Mutex::new(HashMap::new())).lock().map_err(|_|"Media stream state unavailable.")?.insert(stream_id.clone(),Stream{scope,room_id:claim.room_id,
        media_id:claim.media_id,recipient_pub:claim.recipient_pub,recipient_account:claim.recipient_account_id,next:0,expires_at:expires});
    Ok(Grant{stream_id,entry,consumed,chunk_bytes:storage::P2P_MEDIA_CHUNK})
}
#[tauri::command]
pub(crate) async fn p2p_media_read(app:AppHandle,account_id:String,stream_id:String,index:usize)->Result<String,String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;verify_cache_session(&scope)?;
    let stream=STREAMS.get_or_init(||Mutex::new(HashMap::new())).lock().map_err(|_|"Media stream unavailable.")?.get(&stream_id).cloned().ok_or("Media stream unavailable.")?;
    if stream.scope!=scope||stream.next!=index||stream.expires_at<=now_millis(){return Err("Media stream expired or out of sequence.".into());}
    let slot=scope_slot(&scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_LEDGER).await?.ok_or("Recording unavailable.")?;
    let row=l.rows.iter().find(|r|r.request.client_id==stream.media_id&&r.request.room_id==stream.room_id&&r.recipients.iter().any(|p|p.pub_key==stream.recipient_pub&&p.account_id==stream.recipient_account)).ok_or("Recording unavailable.")?;
    let entry=row.entry.as_ref().ok_or("Recording unavailable.")?;
    if entry.expires_at<=now_millis().max(l.clock_floor){return Err("Recording expired.".into());}
    let bytes=storage::p2p_media_read(&app,&slot,&stream.media_id,entry.size,index).await?;
    verify_cache_session(&scope)?;
    let mut streams=STREAMS.get_or_init(||Mutex::new(HashMap::new())).lock().map_err(|_|"Media stream unavailable.")?;
    let current=streams.get_mut(&stream_id).ok_or("Media stream cancelled.")?;
    current.next+=1;if current.next>=entry.size.div_ceil(storage::P2P_MEDIA_CHUNK){streams.remove(&stream_id);}
    Ok(STANDARD.encode(bytes))
}
#[tauri::command]
pub(crate) async fn p2p_media_cancel_stream(account_id:String,stream_id:String)->Result<(),String>{
    let scope=checked_scope(&account_id)?;let mut streams=STREAMS.get_or_init(||Mutex::new(HashMap::new())).lock().map_err(|_|"Media stream unavailable.")?;
    if streams.get(&stream_id).is_some_and(|s|s.scope==scope){streams.remove(&stream_id);}Ok(())
}
// Caller owns E2EE_SESSION_SERIAL. Cleanup on room registry load/save,
// including removed inactive rooms, never requires opening a recorder.
pub(super) async fn purge_registry(app:&AppHandle,scope:&AccountCacheSession,rooms:&[Value])->Result<(),String>{
    let slot=scope_slot(scope,SLOT)?;let _file=storage::lock_p2p_scheduled_slot(app,&slot)?;
    let Some(mut l)=storage::load_p2p_scheduled_json::<Ledger>(app,&slot,MAX_LEDGER).await?else{return Ok(());};
    let pair=identity_for_scope(app,scope).await?;
    if !valid_ledger(&l,&public_key(&pair)){return Err("Recorded media ledger invalid.".into());}
    prune(app,&slot,&mut l,rooms,now_millis()).await
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn forwarded_recording_metadata_is_signed_and_never_protected(){
        let key=Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap();let pubkey=public_key(&key);
        let mut r=Request{room_id:"a".repeat(24),client_id:Uuid::new_v4().to_string(),sender_pub:pubkey.clone(),sender_account_id:"sender".into(),requested_at:1,kind:"audio".into(),mime:"audio/webm".into(),size:10,duration_ms:10,view_once:false,sha256:"a".repeat(64),forwarded:None,signature:String::new()};
        r.signature=STANDARD.encode(key.sign(request_payload(&r).unwrap().as_bytes()).as_ref());assert!(valid_request(&r));
        r.forwarded=Some(ForwardMetadata{sender_display_name:Some("Original".into())});assert!(!valid_request(&r));r.signature=STANDARD.encode(key.sign(request_payload(&r).unwrap().as_bytes()).as_ref());assert!(valid_request(&r));
        r.forwarded=Some(ForwardMetadata{sender_display_name:None});assert!(!valid_request(&r));r.signature=STANDARD.encode(key.sign(request_payload(&r).unwrap().as_bytes()).as_ref());assert!(valid_request(&r));
        r.view_once=true;r.signature=STANDARD.encode(key.sign(request_payload(&r).unwrap().as_bytes()).as_ref());assert!(!valid_request(&r));
        r.kind="photo".into();r.mime="image/png".into();r.duration_ms=0;r.signature=STANDARD.encode(key.sign(request_payload(&r).unwrap().as_bytes()).as_ref());assert!(!valid_request(&r));
    }
    #[test]
    fn recorded_media_limits_and_once_per_account_despite_multiple_devices(){
        assert!(kind_valid("audio","audio/webm",AUDIO_MAX,600_000,false));assert!(!kind_valid("audio","audio/webm",AUDIO_MAX+1,600_000,false));
        assert!(kind_valid("video","video/mp4",VIDEO_MAX,90_000,false));assert!(!kind_valid("video","video/mp4",VIDEO_MAX+1,90_000,false));
        assert!(!kind_valid("video","video/mp4",1,90_001,false));assert!(!kind_valid("audio","video/webm",1,1,false));
        assert!(kind_valid("photo","image/png",PHOTO_MAX,0,true));assert!(!kind_valid("photo","image/png",1,0,false));assert!(!kind_valid("photo","image/jpeg",PHOTO_MAX+1,0,true));assert!(!kind_valid("photo","image/svg+xml",1,0,true));
        let id=Uuid::new_v4().to_string();
        let req=Request{room_id:"a".repeat(24),client_id:id.clone(),sender_pub:"sender".into(),sender_account_id:"u".into(),requested_at:1,kind:"audio".into(),mime:"audio/webm".into(),size:1,duration_ms:1,view_once:true,sha256:"a".repeat(64),forwarded:None,signature:String::new()};
        let mut row=Row{request:req,name:"Sender".into(),upload_id:Uuid::new_v4().to_string(),created_at:1,
            entry:Some(Entry{id:id.clone(),room_id:"a".repeat(24),from:"sender".into(),sender_account_id:"u".into(),name:"Sender".into(),kind:"audio".into(),mime:"audio/webm".into(),size:1,duration_ms:1,view_once:true,ts:1,expires_at:100,host_proof:String::new(),sha256:"a".repeat(64),forwarded:None}),
            recipients:vec![Recipient{pub_key:"device-a".into(),account_id:"guest".into()},Recipient{pub_key:"device-b".into(),account_id:"guest".into()},Recipient{pub_key:"device-c".into(),account_id:"other".into()}],claimed_accounts:vec![]};
        let claim=|p:&str,a:&str|Claim{room_id:"a".repeat(24),media_id:id.clone(),recipient_pub:p.into(),recipient_account_id:a.into(),claim_id:Uuid::new_v4().to_string(),requested_at:1,signature:String::new()};
        assert!(authorize_claim(&mut row,&claim("device-a","guest"),2).unwrap().1);
        let mut restored:Row=serde_json::from_slice(&serde_json::to_vec(&row).unwrap()).unwrap();
        assert!(authorize_claim(&mut restored,&claim("device-b","guest"),2).is_err());
        assert!(authorize_claim(&mut restored,&claim("device-c","other"),2).is_ok());
        assert!(authorize_claim(&mut restored,&claim("device-c","other"),100).is_err());
    }
}
