//! Host-owned, encrypted scheduled acceptance ledger. Independent of ordinary
//! room history saves; retries never create a second accepted occurrence.
use super::*;
use uuid::Uuid;
const RETENTION_MS:i64=30*24*60*60_000;
const FUTURE_SKEW_MS:i64=120_000;
const MAX_RECEIPTS:usize=4096;
const MAX_LEDGER_BYTES:usize=4*1024*1024;
const MAX_RECENT:usize=200;
const DOMAIN:&str="opencord-p2p-scheduled-v1";

#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Request {
    room_id:String, sender_pub:String,sender_account_id:String, client_id:String,
    due_at:i64,text:String,signature:String,
}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Entry {id:String,from:String,name:String,ts:i64,text:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Receipt {
    client_id:String,sender_pub:String,sender_account_id:String,due_at:i64,
    text_hash:String,name:String,accepted_at:i64,
}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Ledger {v:u8,cutoff_at:i64,receipts:Vec<Receipt>,recent:Vec<Entry>}
impl Default for Ledger {fn default()->Self {Self{v:1,cutoff_at:0,receipts:vec![],recent:vec![]}}}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Accepted {entry:Entry,fresh:bool}

fn canonical_uuid(s:&str)->bool{
    Uuid::parse_str(s).is_ok_and(|id|!id.is_nil()&&id.to_string()==s)
}
fn safe_ts(t:i64)->bool{(0..=MAX_SAFE_INT).contains(&t)}
fn valid_text(s:&str)->bool{!s.trim().is_empty()&&s.trim()==s&&s.encode_utf16().count()<=4000
    &&!s.chars().any(|c|c.is_control()&&!matches!(c,'\n'|'\r'|'\t'))}
fn valid_name(s:&str)->bool{!s.trim().is_empty()&&s.encode_utf16().count()<=48&&!s.chars().any(char::is_control)}
fn text_hash(s:&str)->String{ring::digest::digest(&ring::digest::SHA256,s.as_bytes()).as_ref().iter().map(|b|format!("{b:02x}")).collect()}
fn entry_id(client_id:&str)->String{format!("scheduled:{client_id}")}
fn payload(r:&Request)->Result<String,String>{
    serde_json::to_string(&serde_json::json!([DOMAIN,r.room_id,r.sender_pub,r.sender_account_id,r.client_id,r.due_at,r.text]))
        .map_err(|_|"Invalid scheduled community request.".into())
}
fn valid_request(r:&Request)->bool{
    hex_id(&r.room_id,24)&&decode_exact(&r.sender_pub,32).is_some()&&valid_id(&r.sender_account_id)
        &&canonical_uuid(&r.client_id)&&safe_ts(r.due_at)&&valid_text(&r.text)
        &&payload(r).is_ok_and(|p|verify_signature(&r.sender_pub,&p,&r.signature))
}
fn valid_ledger(l:&Ledger)->bool{
    let mut ids=HashSet::new();
    if l.v!=1||!safe_ts(l.cutoff_at)||l.receipts.len()>MAX_RECEIPTS||l.recent.len()>MAX_RECENT{return false;}
    if !l.receipts.iter().all(|r|canonical_uuid(&r.client_id)&&ids.insert(&r.client_id)&&decode_exact(&r.sender_pub,32).is_some()
        &&valid_id(&r.sender_account_id)&&safe_ts(r.due_at)&&r.due_at>l.cutoff_at&&safe_ts(r.accepted_at)
        &&hex_id(&r.text_hash,64)&&valid_name(&r.name)){return false;}
    let mut recent_ids=HashSet::new();
    l.recent.iter().all(|entry|{
        let Some(id)=entry.id.strip_prefix("scheduled:").filter(|id|canonical_uuid(id))else{return false;};
        recent_ids.insert(&entry.id)&&decode_exact(&entry.from,32).is_some()&&valid_name(&entry.name)&&safe_ts(entry.ts)&&valid_text(&entry.text)
            &&l.receipts.iter().find(|r|r.client_id==id).is_some_and(|r|r.sender_pub==entry.from&&r.name==entry.name&&r.accepted_at==entry.ts&&r.text_hash==text_hash(&entry.text))
    })
}
fn allowed_sender(room:&Value,request:&Request,owner:&str)->bool{
    if room.get("role").and_then(Value::as_str)!=Some("host")||room.get("roomId").and_then(Value::as_str)!=Some(&request.room_id)
        ||room.get("hostAccountId").and_then(Value::as_str)!=Some(owner){return false;}
    let Some(state)=room.get("hostState")else{return false;};
    let has_account=state["memberAccounts"].as_array().is_some_and(|rows|rows.iter().any(|r|r.get(0).and_then(Value::as_str)==Some(&request.sender_pub)
        &&r.get(1).and_then(Value::as_str)==Some(&request.sender_account_id)));
    if !has_account{return false;}
    if ["banned","muted"].iter().any(|k|state[*k].as_array().is_some_and(|v|v.iter().any(|p|p.as_str()==Some(&request.sender_pub)))){return false;}
    let Some(roles)=state["memberRoles"].as_array().and_then(|rows|rows.iter().find(|r|r.get(0).and_then(Value::as_str)==Some(&request.sender_pub))).and_then(|r|r.get(1)).and_then(Value::as_array)else{return false;};
    if room.get("devicePub").and_then(Value::as_str)==Some(&request.sender_pub){return request.sender_account_id==owner&&roles.iter().any(|v|v.as_str()==Some("owner"));}
    state["roleDefs"].as_array().is_some_and(|defs|defs.iter().any(|def|roles.iter().any(|r|r.as_str()==def.get("id").and_then(Value::as_str))
        &&def.get("permissions").and_then(Value::as_array).is_some_and(|p|p.iter().any(|x|x.as_str()==Some("chat")))))
}
fn accept(l:&mut Ledger,r:&Request,name:&str,now:i64)->Result<Accepted,String>{
    if !valid_ledger(l)||!valid_request(r)||!valid_name(name)||!safe_ts(now){return Err("Invalid scheduled community request.".into());}
    let cutoff=l.cutoff_at.max(now.saturating_sub(RETENTION_MS).max(0));
    if r.due_at<=cutoff||r.due_at>now.saturating_add(FUTURE_SKEW_MS){return Err("Scheduled community occurrence is outside its safe delivery window.".into());}
    let hash=text_hash(&r.text);
    if let Some(old)=l.receipts.iter().find(|old|old.client_id==r.client_id){
        if old.sender_pub!=r.sender_pub||old.sender_account_id!=r.sender_account_id||old.due_at!=r.due_at||old.text_hash!=hash{return Err("Scheduled community occurrence conflict.".into());}
        return Ok(Accepted{fresh:false,entry:Entry{id:entry_id(&r.client_id),from:old.sender_pub.clone(),name:old.name.clone(),ts:old.accepted_at,text:r.text.clone()}});
    }
    l.cutoff_at=cutoff;
    l.receipts.retain(|r|r.due_at>cutoff);
    let remaining:HashSet<String>=l.receipts.iter().map(|r|entry_id(&r.client_id)).collect();
    l.recent.retain(|e|remaining.contains(&e.id));
    if l.receipts.len()>=MAX_RECEIPTS{return Err("Scheduled community receipt limit reached; no message was sent.".into());}
    let entry=Entry{id:entry_id(&r.client_id),from:r.sender_pub.clone(),name:name.into(),ts:now,text:r.text.clone()};
    l.receipts.push(Receipt{client_id:r.client_id.clone(),sender_pub:r.sender_pub.clone(),sender_account_id:r.sender_account_id.clone(),
        due_at:r.due_at,text_hash:hash,name:name.into(),accepted_at:now});
    l.recent.push(entry.clone());if l.recent.len()>MAX_RECENT{l.recent.remove(0);}
    Ok(Accepted{entry,fresh:true})
}
async fn owned_room(app:&AppHandle,scope:&AccountCacheSession,room_id:&str)->Result<Value,String>{
    if !hex_id(room_id,24){return Err("Invalid scheduled community.".into());}
    let slot=scope_slot(scope,"p2p-rooms-v1")?;
    let rooms=storage::load_scoped_json::<Vec<Value>>(app,&slot,MAX_ROOM_BYTES).await?.unwrap_or_default();
    let pubkey=public_key(&identity_for_scope(app,scope).await?);
    validate_rooms(&rooms,&scope.user_id,&pubkey)?;
    rooms.into_iter().find(|r|r["roomId"].as_str()==Some(room_id)&&r["role"].as_str()==Some("host")
        &&r["hostAccountId"].as_str()==Some(&scope.user_id)&&r["devicePub"].as_str()==Some(&pubkey))
        .ok_or("Owned saved community unavailable.".into())
}
fn ledger_slot(scope:&AccountCacheSession,room_id:&str)->Result<String,String>{
    if !hex_id(room_id,24){return Err("Invalid scheduled community.".into());}
    scope_slot(scope,&format!("p2p-scheduled-v1-{room_id}"))
}
#[tauri::command]
pub(crate) async fn p2p_scheduled_accept(app:AppHandle,account_id:String,request:Request,sender_name:String)->Result<Accepted,String>{
    let scope=checked_scope(&account_id)?;
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    verify_cache_session(&scope)?;
    if !valid_request(&request){return Err("Invalid scheduled community request.".into());}
    let room=owned_room(&app,&scope,&request.room_id).await?;
    if !allowed_sender(&room,&request,&account_id){return Err("Community schedule sender is not authorized.".into());}
    let slot=ledger_slot(&scope,&request.room_id)?;
    let _lock=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let mut l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_LEDGER_BYTES).await?.unwrap_or_default();
    let result=accept(&mut l,&request,&sender_name,now_millis())?;
    verify_cache_session(&scope)?;
    if result.fresh{
        if !valid_ledger(&l){return Err("Invalid scheduled community ledger.".into());}
        storage::save_p2p_scheduled_json(&app,&slot,MAX_LEDGER_BYTES,&l).await?;
    }
    verify_cache_session(&scope)?;
    Ok(result)
}
#[tauri::command]
pub(crate) async fn p2p_scheduled_load(app:AppHandle,account_id:String,room_id:String)->Result<Vec<Entry>,String>{
    let scope=checked_scope(&account_id)?;
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    verify_cache_session(&scope)?;
    owned_room(&app,&scope,&room_id).await?;
    let slot=ledger_slot(&scope,&room_id)?;
    let _lock=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_LEDGER_BYTES).await?.unwrap_or_default();
    if !valid_ledger(&l){return Err("Invalid scheduled community ledger.".into());}
    verify_cache_session(&scope)?;
    Ok(l.recent)
}

#[cfg(test)]
mod tests{
    use super::*;
    const T:i64=1_800_000_000_000;
    fn key()->Ed25519KeyPair{Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap()}
    fn request(pair:&Ed25519KeyPair)->Request{
        let mut r=Request{room_id:"a".repeat(24),sender_pub:public_key(pair),sender_account_id:"guest".into(),
            client_id:Uuid::new_v4().to_string(),due_at:T,text:"synthetic text".into(),signature:String::new()};
        r.signature=STANDARD.encode(pair.sign(payload(&r).unwrap().as_bytes()).as_ref());r
    }
    #[test]
    fn p2p_scheduled_durable_replay_and_conflict(){
        let pair=key();let request=request(&pair);let mut l=Ledger::default();
        let first=accept(&mut l,&request,"Guest",T).unwrap();assert!(first.fresh);
        let mut restored:Ledger=serde_json::from_slice(&serde_json::to_vec(&l).unwrap()).unwrap();
        let again=accept(&mut restored,&request,"Different name",T+1000).unwrap();
        assert!(!again.fresh);assert_eq!(first.entry,again.entry);assert_eq!(restored.recent.len(),1);
        let mut conflict=request.clone();conflict.text="different".into();
        assert!(accept(&mut restored,&conflict,"Guest",T).is_err());
        conflict.signature=STANDARD.encode(pair.sign(payload(&conflict).unwrap().as_bytes()).as_ref());
        assert!(accept(&mut restored,&conflict,"Guest",T).is_err());
        assert!(accept(&mut restored,&request,"Guest",T+RETENTION_MS+1).is_err());
        let next=self::request(&key());let mut bad=next.clone();bad.room_id="b".repeat(24);
        assert!(accept(&mut restored,&bad,"Guest",T).is_err());
        assert!(valid_ledger(&restored));
    }
    #[test]
    fn p2p_scheduled_requires_account_membership_chat_and_valid_date(){
        let pair=key();let r=request(&pair);
        let room=serde_json::json!({"role":"host","roomId":r.room_id,"hostAccountId":"owner","devicePub":"owner-pub",
            "hostState":{"memberAccounts":[[r.sender_pub,"guest"]],"memberRoles":[[r.sender_pub,["member"]]],
            "roleDefs":[{"id":"member","permissions":["chat"]}],"banned":[],"muted":[]}});
        assert!(allowed_sender(&room,&r,"owner"));
        let mut muted=room.clone();muted["hostState"]["muted"]=serde_json::json!([r.sender_pub]);
        assert!(!allowed_sender(&muted,&r,"owner"));assert!(!allowed_sender(&room,&r,"other"));
        let mut no_chat=room.clone();no_chat["hostState"]["roleDefs"][0]["permissions"]=serde_json::json!([]);
        assert!(!allowed_sender(&no_chat,&r,"owner"));
        let mut ledger=Ledger::default();assert!(accept(&mut ledger,&r,"Guest",T-FUTURE_SKEW_MS-1).is_err());
    }
}
