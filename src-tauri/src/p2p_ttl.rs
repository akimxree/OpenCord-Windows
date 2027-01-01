//! Host-authoritative disappearing text, separate from ordinary chat and
//! scheduled messages. Encrypted bounded tombstones never retain expired text.
use super::*;
use uuid::Uuid;
const REQUEST_DOMAIN:&str="opencord-p2p-ttl-request-v1";
const ACCEPT_DOMAIN:&str="opencord-p2p-ttl-accepted-v1";
const MIN_TTL:u32=5;
const MAX_TTL:u32=2_592_000;
const REQUEST_WINDOW:i64=10*60_000;
const CLOCK_SKEW:i64=120_000;
const TOMBSTONE_MS:i64=30*24*60*60_000;
const MAX_ROWS:usize=4096;
const MAX_BYTES:usize=4*1024*1024;
const PREFIX:&str="ttl:";

#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Request{room_id:String,sender_pub:String,sender_account_id:String,client_id:String,requested_at:i64,ttl_seconds:u32,text:String,signature:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Entry{id:String,from:String,name:String,ts:i64,text:String,expires_at:i64,ttl_seconds:u32,sender_account_id:String,ttl_host_proof:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Receipt{client_id:String,sender_pub:String,sender_account_id:String,requested_at:i64,ttl_seconds:u32,text_hash:String,accepted_at:i64,expires_at:i64,name:String,host_proof:String}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Ledger{v:u8,clock_floor:i64,receipts:Vec<Receipt>,recent:Vec<Entry>}
impl Default for Ledger{fn default()->Self{Self{v:1,clock_floor:0,receipts:vec![],recent:vec![]}}}
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Accepted{entry:Entry,fresh:bool}

fn uuid_id(s:&str)->bool{Uuid::parse_str(s).is_ok_and(|id|!id.is_nil()&&id.to_string()==s)}
fn timestamp(t:i64)->bool{(0..=MAX_SAFE_INT).contains(&t)}
fn ttl(t:u32)->bool{(MIN_TTL..=MAX_TTL).contains(&t)}
fn text(s:&str)->bool{!s.trim().is_empty()&&s.trim()==s&&s.encode_utf16().count()<=4000&&!s.chars().any(|c|c.is_control()&&!matches!(c,'\n'|'\r'|'\t'))}
fn name(s:&str)->bool{!s.trim().is_empty()&&s.encode_utf16().count()<=48&&!s.chars().any(char::is_control)}
fn digest(s:&str)->String{ring::digest::digest(&ring::digest::SHA256,s.as_bytes()).as_ref().iter().map(|b|format!("{b:02x}")).collect()}
fn request_payload(r:&Request)->Result<String,String>{serde_json::to_string(&serde_json::json!([REQUEST_DOMAIN,r.room_id,r.sender_pub,r.sender_account_id,r.client_id,r.requested_at,r.ttl_seconds,r.text])).map_err(|_|"Invalid disappearing message request.".into())}
fn entry_payload(room:&str,e:&Entry)->Result<String,String>{serde_json::to_string(&serde_json::json!([ACCEPT_DOMAIN,room,e.id,e.from,e.sender_account_id,e.name,e.ts,e.expires_at,e.ttl_seconds,e.text])).map_err(|_|"Invalid disappearing message receipt.".into())}
fn valid_request(r:&Request)->bool{
    hex_id(&r.room_id,24)&&decode_exact(&r.sender_pub,32).is_some()&&valid_id(&r.sender_account_id)&&uuid_id(&r.client_id)&&timestamp(r.requested_at)
        &&ttl(r.ttl_seconds)&&text(&r.text)&&request_payload(r).is_ok_and(|p|verify_signature(&r.sender_pub,&p,&r.signature))
}
fn valid_entry(room:&str,host:&str,e:&Entry)->bool{
    e.id.strip_prefix(PREFIX).is_some_and(uuid_id)&&decode_exact(&e.from,32).is_some()&&valid_id(&e.sender_account_id)&&name(&e.name)&&text(&e.text)
        &&timestamp(e.ts)&&timestamp(e.expires_at)&&ttl(e.ttl_seconds)&&e.ts.checked_add(i64::from(e.ttl_seconds)*1000)==Some(e.expires_at)
        &&entry_payload(room,e).is_ok_and(|p|verify_signature(host,&p,&e.ttl_host_proof))
}
fn receipt_entry(r:&Receipt,body:String)->Entry{
    Entry{id:format!("{PREFIX}{}",r.client_id),from:r.sender_pub.clone(),name:r.name.clone(),ts:r.accepted_at,text:body,
        expires_at:r.expires_at,ttl_seconds:r.ttl_seconds,sender_account_id:r.sender_account_id.clone(),ttl_host_proof:r.host_proof.clone()}
}
fn validate_ledger(l:&Ledger,room:&str,host:&str)->bool{
    let mut ids=HashSet::new();
    if l.v!=1||!timestamp(l.clock_floor)||l.receipts.len()>MAX_ROWS||l.recent.len()>MAX_HISTORY{return false;}
    if !l.receipts.iter().all(|r|uuid_id(&r.client_id)&&ids.insert(&r.client_id)&&decode_exact(&r.sender_pub,32).is_some()&&valid_id(&r.sender_account_id)
        &&timestamp(r.requested_at)&&ttl(r.ttl_seconds)&&hex_id(&r.text_hash,64)&&timestamp(r.accepted_at)&&timestamp(r.expires_at)&&name(&r.name)
        &&decode_exact(&r.host_proof,64).is_some()&&r.accepted_at.checked_add(i64::from(r.ttl_seconds)*1000)==Some(r.expires_at)){return false;}
    let mut recent=HashSet::new();
    l.recent.iter().all(|e|valid_entry(room,host,e)&&recent.insert(&e.id)&&l.receipts.iter().any(|r|e.id==format!("{PREFIX}{}",r.client_id)&&r.text_hash==digest(&e.text)&&receipt_entry(r,e.text.clone())==*e))
}
fn prune(l:&mut Ledger,now:i64)->bool{
    let cutoff=l.clock_floor.max(now);let before_recent=l.recent.len();let before_receipts=l.receipts.len();
    l.recent.retain(|e|e.expires_at>cutoff);
    l.receipts.retain(|r|r.expires_at.saturating_add(TOMBSTONE_MS)>cutoff);
    let changed=l.clock_floor!=cutoff||l.recent.len()!=before_recent||l.receipts.len()!=before_receipts;
    l.clock_floor=cutoff;changed
}
fn accept(l:&mut Ledger,r:&Request,sender_name:&str,now:i64,host:&Ed25519KeyPair)->Result<Accepted,String>{
    if !valid_request(r)||!name(sender_name)||!timestamp(now)||!validate_ledger(l,&r.room_id,&public_key(host)){
        return Err("Invalid disappearing message request.".into());
    }
    let now=l.clock_floor.max(now);let hash=digest(&r.text);
    if let Some(old)=l.receipts.iter().find(|old|old.client_id==r.client_id){
        if old.sender_pub!=r.sender_pub||old.sender_account_id!=r.sender_account_id||old.requested_at!=r.requested_at||old.ttl_seconds!=r.ttl_seconds||old.text_hash!=hash{
            return Err("Disappearing message occurrence conflict.".into());
        }
        if old.expires_at<=now{return Err("Disappearing message expired; it will not be sent again.".into());}
        let entry=receipt_entry(old,r.text.clone());
        if !valid_entry(&r.room_id,&public_key(host),&entry){return Err("Invalid disappearing message receipt.".into());}
        return Ok(Accepted{entry,fresh:false});
    }
    if r.requested_at<now.saturating_sub(REQUEST_WINDOW)||r.requested_at>now.saturating_add(CLOCK_SKEW){
        return Err("Disappearing message request expired.".into());
    }
    if l.receipts.len()>=MAX_ROWS{return Err("Disappearing message receipt limit reached; no message sent.".into());}
    let expires=now.checked_add(i64::from(r.ttl_seconds)*1000).filter(|v|timestamp(*v)).ok_or("Invalid disappearing message expiry.")?;
    let mut e=Entry{id:format!("{PREFIX}{}",r.client_id),from:r.sender_pub.clone(),name:sender_name.into(),ts:now,text:r.text.clone(),
        expires_at:expires,ttl_seconds:r.ttl_seconds,sender_account_id:r.sender_account_id.clone(),ttl_host_proof:String::new()};
    e.ttl_host_proof=STANDARD.encode(host.sign(entry_payload(&r.room_id,&e)?.as_bytes()).as_ref());
    l.receipts.push(Receipt{client_id:r.client_id.clone(),sender_pub:r.sender_pub.clone(),sender_account_id:r.sender_account_id.clone(),
        requested_at:r.requested_at,ttl_seconds:r.ttl_seconds,text_hash:hash,accepted_at:now,expires_at:expires,name:sender_name.into(),host_proof:e.ttl_host_proof.clone()});
    l.recent.push(e.clone());if l.recent.len()>MAX_HISTORY{l.recent.remove(0);}
    l.clock_floor=now;Ok(Accepted{entry:e,fresh:true})
}
fn allowed_sender(room:&Value,r:&Request,owner:&str)->bool{
    if room["role"].as_str()!=Some("host")||room["roomId"].as_str()!=Some(&r.room_id)||room["hostAccountId"].as_str()!=Some(owner){return false;}
    let state=&room["hostState"];
    let owns=state["memberAccounts"].as_array().is_some_and(|rows|rows.iter().any(|x|x.get(0).and_then(Value::as_str)==Some(&r.sender_pub)&&x.get(1).and_then(Value::as_str)==Some(&r.sender_account_id)));
    if !owns||["banned","muted"].iter().any(|k|state[*k].as_array().is_some_and(|v|v.iter().any(|p|p.as_str()==Some(&r.sender_pub)))){return false;}
    let Some(roles)=state["memberRoles"].as_array().and_then(|rows|rows.iter().find(|x|x.get(0).and_then(Value::as_str)==Some(&r.sender_pub))).and_then(|x|x.get(1)).and_then(Value::as_array)else{return false;};
    if room["devicePub"].as_str()==Some(&r.sender_pub){return r.sender_account_id==owner&&roles.iter().any(|x|x.as_str()==Some("owner"));}
    state["roleDefs"].as_array().is_some_and(|defs|defs.iter().any(|d|roles.iter().any(|role|role.as_str()==d["id"].as_str())
        &&d["permissions"].as_array().is_some_and(|p|p.iter().any(|x|x.as_str()==Some("chat")))))
}
async fn owned_room(app:&AppHandle,scope:&AccountCacheSession,room_id:&str)->Result<(Value,Ed25519KeyPair),String>{
    if !hex_id(room_id,24){return Err("Invalid disappearing message room.".into());}
    let slot=scope_slot(scope,"p2p-rooms-v1")?;
    let rooms=storage::load_scoped_json::<Vec<Value>>(app,&slot,MAX_ROOM_BYTES).await?.unwrap_or_default();
    let pair=identity_for_scope(app,scope).await?;let pubkey=public_key(&pair);
    validate_rooms(&rooms,&scope.user_id,&pubkey)?;
    let room=rooms.into_iter().find(|r|r["roomId"].as_str()==Some(room_id)&&r["role"].as_str()==Some("host")&&r["hostAccountId"].as_str()==Some(&scope.user_id)&&r["devicePub"].as_str()==Some(&pubkey))
        .ok_or("Owned saved community unavailable.")?;
    Ok((room,pair))
}
fn ledger_slot(scope:&AccountCacheSession,room:&str)->Result<String,String>{if !hex_id(room,24){return Err("Invalid disappearing room.".into());}scope_slot(scope,&format!("p2p-ttl-v1-{room}"))}
#[tauri::command]
pub(crate) async fn p2p_ttl_accept(app:AppHandle,account_id:String,request:Request,sender_name:String)->Result<Accepted,String>{
    let scope=checked_scope(&account_id)?;
    let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    verify_cache_session(&scope)?;
    if !valid_request(&request){return Err("Invalid disappearing request.".into());}
    let (room,pair)=owned_room(&app,&scope,&request.room_id).await?;
    if !allowed_sender(&room,&request,&account_id){return Err("Disappearing message sender not authorized.".into());}
    let slot=ledger_slot(&scope,&request.room_id)?;let _lock=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let mut l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_BYTES).await?.unwrap_or_default();
    if !validate_ledger(&l,&request.room_id,&public_key(&pair)){return Err("Disappearing message storage invalid.".into());}
    let now=now_millis();if prune(&mut l,now){storage::save_p2p_scheduled_json(&app,&slot,MAX_BYTES,&l).await?;}
    let result=accept(&mut l,&request,&sender_name,now,&pair)?;
    verify_cache_session(&scope)?;
    if result.fresh{storage::save_p2p_scheduled_json(&app,&slot,MAX_BYTES,&l).await?;}
    verify_cache_session(&scope)?;Ok(result)
}
#[tauri::command]
pub(crate) async fn p2p_ttl_load(app:AppHandle,account_id:String,room_id:String)->Result<Vec<Entry>,String>{
    let scope=checked_scope(&account_id)?;let _guard=E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    verify_cache_session(&scope)?;let (_,pair)=owned_room(&app,&scope,&room_id).await?;
    let slot=ledger_slot(&scope,&room_id)?;let _lock=storage::lock_p2p_scheduled_slot(&app,&slot)?;
    let mut l=storage::load_p2p_scheduled_json::<Ledger>(&app,&slot,MAX_BYTES).await?.unwrap_or_default();
    if !validate_ledger(&l,&room_id,&public_key(&pair)){return Err("Disappearing message storage invalid.".into());}
    if prune(&mut l,now_millis()){storage::save_p2p_scheduled_json(&app,&slot,MAX_BYTES,&l).await?;}
    verify_cache_session(&scope)?;Ok(l.recent)
}


/// Called during room-registry load/save for inactive hosted rooms as well.
/// Does not acquire E2EE_SESSION_SERIAL (the caller already owns it).
pub(super) async fn purge_host_ledger(app:&tauri::AppHandle,scope:&AccountCacheSession,room:&Value)->Result<(),String>{
    if room["role"].as_str()!=Some("host")||room["hostAccountId"].as_str()!=Some(&scope.user_id)||room["ttlPrunedAt"].as_i64().is_none(){return Ok(());}
    let room_id=room["roomId"].as_str().ok_or("Invalid disappearing message room.")?;
    let host=room["devicePub"].as_str().ok_or("Invalid disappearing message owner.")?;
    let slot=ledger_slot(scope,room_id)?;let _lock=storage::lock_p2p_scheduled_slot(app,&slot)?;
    let Some(mut l)=storage::load_p2p_scheduled_json::<Ledger>(app,&slot,MAX_BYTES).await? else{return Ok(());};
    if !validate_ledger(&l,room_id,host){return Err("Disappearing message storage invalid.".into());}
    let floor=room["ttlPrunedAt"].as_i64().unwrap_or(0).max(now_millis());
    if prune(&mut l,floor){storage::save_p2p_scheduled_json(app,&slot,MAX_BYTES,&l).await?;}
    Ok(())
}

/// Native room registry sanitation is also applied when no WebView room
/// session exists. Previously observed time floor is merged from the durable
/// record so a stale save or wall-clock rollback cannot resurrect plaintext.
pub(super) fn prune_room_history(rooms:&mut[Value],previous:&[Value],now:i64)->bool{
    let mut changed=false;
    for room in rooms{
        let Some(id)=room["roomId"].as_str().map(str::to_owned)else{continue;};
        let Some(host)=room["invite"]["hostPub"].as_str().map(str::to_owned)else{continue;};
        let old_floor=previous.iter().find(|r|r["roomId"].as_str()==Some(&id)).and_then(|r|r["ttlPrunedAt"].as_i64()).filter(|v|timestamp(*v)).unwrap_or(0);
        let supplied=room["ttlPrunedAt"].as_i64().filter(|v|timestamp(*v)&&*v<=now.saturating_add(CLOCK_SKEW)).unwrap_or(0);
        let cutoff=now.max(old_floor).max(supplied);
        let mut special=false;
        if let Some(history)=room["history"].as_array_mut(){
            let old=history.len();
            history.retain(|item|{
                let is_ttl=item["id"].as_str().is_some_and(|s|s.starts_with(PREFIX))||item.get("expiresAt").is_some()||item.get("ttlHostProof").is_some()||item.get("ttlSeconds").is_some();
                if !is_ttl{return true;}special=true;
                serde_json::from_value::<Entry>(item.clone()).is_ok_and(|e|valid_entry(&id,&host,&e)&&e.expires_at>cutoff)
            });
            changed|=old!=history.len();
        }
        if special||old_floor>0||supplied>0{
            if room["ttlPrunedAt"].as_i64()!=Some(cutoff){room["ttlPrunedAt"]=Value::from(cutoff);changed=true;}
        }
    }
    changed
}
#[cfg(test)]
mod tests{
    use super::*;
    const T:i64=1_800_000_000_000;
    fn pair()->Ed25519KeyPair{Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap()}
    fn request(sender:&Ed25519KeyPair,ttl:u32)->Request{
        let mut r=Request{room_id:"a".repeat(24),sender_pub:public_key(sender),sender_account_id:"guest".into(),client_id:Uuid::new_v4().to_string(),requested_at:T,ttl_seconds:ttl,text:"synthetic TTL secret".into(),signature:String::new()};
        r.signature=STANDARD.encode(sender.sign(request_payload(&r).unwrap().as_bytes()).as_ref());r
    }
    #[test]
    fn ttl_host_time_durable_retry_and_expired_tombstone(){
        let sender=pair();let host=pair();let r=request(&sender,5);let mut l=Ledger::default();
        let first=accept(&mut l,&r,"Guest",T+10,&host).unwrap();assert!(first.fresh);
        assert_eq!(first.entry.ts,T+10);assert_eq!(first.entry.expires_at,T+5010);
        let mut restored:Ledger=serde_json::from_slice(&serde_json::to_vec(&l).unwrap()).unwrap();
        let retry=accept(&mut restored,&r,"Changed name",T+100,&host).unwrap();assert!(!retry.fresh);assert_eq!(retry.entry,first.entry);
        prune(&mut restored,T+5010);assert!(restored.recent.is_empty());assert_eq!(restored.receipts.len(),1);
        assert!(!serde_json::to_string(&restored).unwrap().contains(&r.text));
        assert!(accept(&mut restored,&r,"Guest",T+200,&host).is_err(),"clock rollback must not revive");
        assert!(accept(&mut restored,&request(&sender,4),"Guest",T+5010,&host).is_err());
        assert!(accept(&mut restored,&request(&sender,MAX_TTL+1),"Guest",T+5010,&host).is_err());
    }
    #[test]
    fn ttl_registry_prunes_expired_bad_proof_and_stale_clock_snapshot(){
        let sender=pair();let host=pair();let r=request(&sender,5);let mut ledger=Ledger::default();
        let entry=accept(&mut ledger,&r,"Guest",T,&host).unwrap().entry;
        let mut bad=entry.clone();bad.text="tampered".into();
        let normal=serde_json::json!({"id":"ordinary","text":"ordinary"});
        let original=serde_json::json!({"roomId":r.room_id,"invite":{"hostPub":public_key(&host)},"history":[entry,bad,normal]});
        let mut current=vec![original.clone()];
        assert!(prune_room_history(&mut current,&[],T));assert_eq!(current[0]["history"].as_array().unwrap().len(),2);
        let mut expired=current.clone();assert!(prune_room_history(&mut expired,&current,T+5000));assert_eq!(expired[0]["history"].as_array().unwrap().len(),1);
        let mut stale=vec![original];prune_room_history(&mut stale,&expired,T+1);
        assert_eq!(stale[0]["history"].as_array().unwrap().len(),1);
    }
}
