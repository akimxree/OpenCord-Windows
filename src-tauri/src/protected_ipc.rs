//! Dedicated protected message IPC. Ordinary message ratchets, attachment
//! storage, history/outbox and P2P cache are not used for protected content.
use super::{AccountCacheSession,DeviceIdentity,DevicePrekeys,DeviceSigningKey,MessageDto};
use crate::{protected_lifecycle as crypto,storage};
use base64::{Engine as _,engine::general_purpose::STANDARD};
use futures_util::StreamExt;
use ring::{digest::{digest,SHA256},signature::{Ed25519KeyPair,KeyPair}};
use serde::{Deserialize,Serialize,de::DeserializeOwned};
use std::{collections::{HashMap,HashSet},sync::OnceLock,time::{Duration,SystemTime,UNIX_EPOCH}};
use tauri::Manager;
use uuid::Uuid;
use zeroize::{Zeroize,Zeroizing};
use crypto::{DevicePublic,ProtectedPrekey,Kind,MediaKind,Context,Target,AccessState,LocalKeys,OneTimeSecret,TtlVaultRecord};

pub(crate) const PLACEHOLDER:&str="[OpenCord 0.6.1 protected message]";
const VAULT_MAX:usize=4*1024*1024;
const SEND_MAX:usize=75*1024*1024;
const RESPONSE_MAX:usize=74*1024*1024;
const META_MAX:usize=2*1024*1024;
const MAX_LOCAL_OTPS:usize=1024;
const MAX_TTL_KEYS:usize=1000;
const MAX_PENDING:usize=4;
const MAX_RETIRED_MARKERS:usize=4096;
const PENDING_GRACE_MS:i64=5*60*1000;
const RETIRED_SEND_WARNING:&str="Protected retry was retired locally. Delivery may have occurred; check the conversation before sending again.";
const RETIRE_FAILED_WARNING:&str="Protected retry could not be retired locally. Delivery may have occurred; check the conversation before retrying.";
const STOCK_TARGET:usize=64;
const STOCK_REFILL:usize=16;
const OTP_LIFE_MS:i64=6*24*3600*1000;
const MEDIA_HEADER_MAX:usize=16*1024;
static SERIAL:OnceLock<tokio::sync::Mutex<()>>=OnceLock::new();
fn serial()->&'static tokio::sync::Mutex<()> {SERIAL.get_or_init(||tokio::sync::Mutex::new(()))}
fn unavailable()->String{"Protected message unavailable on this device.".into()}
fn invalid()->String{"Invalid protected message context.".into()}
fn storage_error()->String{"Protected key vault unavailable; no content was released.".into()}
fn uuid(raw:&str)->Result<Uuid,String>{let id=Uuid::parse_str(raw).map_err(|_|invalid())?;if id.is_nil(){return Err(invalid());}Ok(id)}
fn now_ms()->Result<i64,String>{i64::try_from(SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|invalid())?.as_millis()).map_err(|_|invalid())}
fn timestamp(raw:&str)->Result<i64,String>{
    let value=time::OffsetDateTime::parse(raw,&time::format_description::well_known::Rfc3339).map_err(|_|invalid())?;
    i64::try_from(value.unix_timestamp_nanos().div_euclid(1_000_000)).map_err(|_|invalid())
}
fn key32(raw:&str)->Result<Zeroizing<[u8;32]>,String>{
    let bytes=Zeroizing::new(STANDARD.decode(raw.trim()).map_err(|_|storage_error())?);
    let mut key=Zeroizing::new([0u8;32]);if bytes.len()!=32{return Err(storage_error());}key.copy_from_slice(&bytes[..]);Ok(key)
}
fn canonical(raw:&str)->Result<String,String>{Ok(STANDARD.encode(&*key32(raw)?))}
fn sha(data:&[u8])->String{STANDARD.encode(digest(&SHA256,data).as_ref())}

#[derive(Clone,Copy,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="snake_case")]
pub(crate) enum LifecycleKind{Ttl,ViewOnce}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="camelCase")]
pub(crate) struct LifecycleDto{
    kind:LifecycleKind,expires_at:Option<String>,consumed_at:Option<String>,media_kind:Option<MediaKind>,
}
impl LifecycleDto{
    fn kind(&self)->Result<Kind,String>{match (self.kind,self.media_kind){
        (LifecycleKind::Ttl,None)=>Ok(Kind::Ttl),(LifecycleKind::ViewOnce,Some(media_kind))=>Ok(Kind::ViewOnce{media_kind}),_=>Err(invalid())
    }}
    fn expiry(&self)->Result<i64,String>{timestamp(self.expires_at.as_deref().ok_or_else(invalid)?)}
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct ServerMetadata{
    message_id:Uuid,conversation_id:Uuid,sender_id:Uuid,client_id:Uuid,deleted_at:Option<String>,available_on_device:bool,
    message_lifecycle:LifecycleDto,sender_device:Option<DevicePublic>,protected_otp_id:Option<Uuid>,protected_signed_prekey_public:Option<String>,
    #[serde(default)] payload:Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct SafeMetadata{
    message_id:Uuid,conversation_id:Uuid,sender_id:Uuid,client_id:Uuid,deleted_at:Option<String>,available_on_device:bool,
    message_lifecycle:LifecycleDto,ready_to_open:bool,#[serde(skip_serializing_if="Option::is_none")]reason:Option<String>,
}
impl ServerMetadata{
    fn check(&self,conversation:Uuid,message:Uuid)->Result<(),String>{
        if self.message_id!=message||self.conversation_id!=conversation||self.sender_id.is_nil()||self.client_id.is_nil(){return Err(invalid());}
        self.message_lifecycle.kind()?;self.message_lifecycle.expiry()?;Ok(())
    }
    fn live(&self)->bool{self.deleted_at.is_none()&&self.message_lifecycle.consumed_at.is_none()&&self.message_lifecycle.expiry().is_ok_and(|e|now_ms().is_ok_and(|n|n<e))}
    fn safe(&self,ready:bool)->SafeMetadata{
        SafeMetadata{message_id:self.message_id,conversation_id:self.conversation_id,sender_id:self.sender_id,client_id:self.client_id,
            deleted_at:self.deleted_at.clone(),available_on_device:self.available_on_device,message_lifecycle:self.message_lifecycle.clone(),
            ready_to_open:ready,reason:(!ready).then(||"protected_unavailable".into())}
    }
}
#[derive(Serialize)]
pub(crate) struct Capabilities{supported:bool,ready:bool}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct TextResult{content:String,expires_at:String}

struct DeviceCtx{
    scope:AccountCacheSession,base:String,token:Zeroizing<String>,identity:DeviceIdentity,
    signing:Ed25519KeyPair,public:DevicePublic,x_private:Zeroizing<[u8;32]>,
}
impl DeviceCtx{
    async fn get(app:&tauri::AppHandle,owner:&str)->Result<Self,String>{
        let scope=super::current_cache_session(Some(owner))?;
        let base=super::api_base()?;let token=Zeroizing::new(super::read_session_token()?);
        if !scope.matches(&base,&token){return Err("Current account changed.".into());}
        // Protected provisioning never generates/rotates ordinary OTPs or
        // changes ordinary key stores. Wait for normal authenticated readiness.
        let prekeys:DevicePrekeys=storage::load_json(app,"device-prekeys.json").await?.ok_or_else(unavailable)?;
        super::verify_cache_session(&scope)?;
        if storage::load_json::<DeviceSigningKey>(app,"device-signing-key.json").await?.is_none(){return Err(unavailable());}
        super::verify_cache_session(&scope)?;
        let identity=super::device_identity(app).await?;super::verify_cache_session(&scope)?;
        let signing=super::device_signing_keypair(app).await?;super::verify_cache_session(&scope)?;
        let x_private=key32(&prekeys.identity_private)?;
        let identity_public=STANDARD.encode(crypto::x25519_public(&x_private));
        if canonical(&prekeys.identity_public)?!=identity_public{return Err(unavailable());}
        drop(prekeys);
        let public=DevicePublic{user_id:uuid(owner)?,device_key:uuid(&identity.id)?,
            public_key:STANDARD.encode(signing.public_key().as_ref()),identity_key_public:identity_public};
        Ok(Self{scope,base,token,identity,signing,public,x_private})
    }
    fn verify(&self)->Result<(),String>{super::verify_cache_session(&self.scope)}
    fn request(&self,method:reqwest::Method,path:&str)->Result<reqwest::RequestBuilder,String>{
        self.verify()?;
        Ok(super::http_client().request(method,format!("{}{}",self.base,path)).bearer_auth(&*self.token)
            .header("x-opencord-device-id",&self.identity.id).header("x-opencord-device-public-key",&self.public.public_key)
            .header("x-opencord-device-name",&self.identity.name).header("x-opencord-device-platform",&self.identity.platform)
            .timeout(Duration::from_secs(30)))
    }
    fn vault_slot(&self)->Result<String,String>{
        Ok(format!("protected-vault-{}-{}.json",super::account_cache_scope(&self.scope.origin,&self.scope.user_id)?,self.public.device_key.simple()))
    }
    fn send_slot(&self,id:Uuid)->Result<String,String>{
        Ok(format!("protected-send-{}-{}.json",super::account_cache_scope(&self.scope.origin,&self.scope.user_id)?,id.simple()))
    }
}
async fn read_json<T:DeserializeOwned>(response:reqwest::Response,max:usize)->Result<T,String>{
    if !response.status().is_success(){return Err(super::api_error(response.status()));}
    if response.content_length().is_some_and(|n|n>max as u64){return Err(invalid());}
    let mut stream=response.bytes_stream();let mut bytes=Zeroizing::new(Vec::new());
    while let Some(chunk)=stream.next().await{
        let chunk=chunk.map_err(|_|unavailable())?;
        if bytes.len().saturating_add(chunk.len())>max{return Err(invalid());}
        bytes.extend(chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_|invalid())
}
async fn get_json<T:DeserializeOwned>(ctx:&DeviceCtx,path:&str,max:usize)->Result<T,String>{
    let response=ctx.request(reqwest::Method::GET,path)?.send().await.map_err(|_|unavailable())?;
    ctx.verify()?;let result=read_json(response,max).await?;ctx.verify()?;Ok(result)
}
async fn post_json<T:DeserializeOwned>(ctx:&DeviceCtx,path:&str,body:&impl Serialize,max:usize)->Result<T,String>{
    let response=ctx.request(reqwest::Method::POST,path)?.json(body).send().await.map_err(|_|unavailable())?;
    ctx.verify()?;let result=read_json(response,max).await?;ctx.verify()?;Ok(result)
}

#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct SignedPrivate{public:String,private:String,created_ms:i64}
impl Drop for SignedPrivate{fn drop(&mut self){self.private.zeroize();}}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredOtp{record:ProtectedPrekey,private:String}
impl Drop for StoredOtp{fn drop(&mut self){self.private.zeroize();}}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredTtl{message_id:Uuid,key:TtlVaultRecord}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Vault{
    version:u8,device:DevicePublic,session_epoch:String,
    signed:Vec<SignedPrivate>,otps:Vec<StoredOtp>,ttl:Vec<StoredTtl>,pending:Vec<Uuid>,
    #[serde(default)] retired_markers:Vec<Uuid>,
}
impl Vault{
    fn new(ctx:&DeviceCtx)->Self{Self{version:1,device:ctx.public.clone(),session_epoch:ctx.scope.token_sha256.clone(),signed:Vec::new(),otps:Vec::new(),ttl:Vec::new(),pending:Vec::new(),retired_markers:Vec::new()}}
    fn validate(&self)->Result<(),String>{
        if self.version!=1||self.otps.len()>MAX_LOCAL_OTPS||self.signed.len()>MAX_LOCAL_OTPS||self.ttl.len()>MAX_TTL_KEYS||self.pending.len()>MAX_PENDING||self.retired_markers.len()>MAX_RETIRED_MARKERS{return Err(storage_error());}
        let mut pending=HashSet::new();let mut marked=HashSet::new();
        if self.pending.iter().any(|id|id.is_nil()||!pending.insert(*id))||self.retired_markers.iter().any(|id|id.is_nil()||!marked.insert(*id)){return Err(storage_error());}
        let mut ids=HashSet::new();let mut spks=HashSet::new();
        for key in &self.signed{
            if !spks.insert(&key.public)||STANDARD.encode(crypto::x25519_public(&*key32(&key.private)?))!=key.public{return Err(storage_error());}
        }
        for otp in &self.otps{
            if !ids.insert(otp.record.otp_id)||otp.record.device!=self.device||!spks.contains(&otp.record.signed_prekey_public)
                ||STANDARD.encode(crypto::x25519_public(&*key32(&otp.private)?))!=otp.record.otp_public||otp.record.verify(&self.device,1).is_err(){return Err(storage_error());}
        }
        let mut messages=HashSet::new();if self.ttl.iter().any(|entry|!messages.insert(entry.message_id)){return Err(storage_error());}
        Ok(())
    }
    // Reserve capacity before writing a marker, so a crash cannot create an
    // unaccounted marker. Never recycle a retired UUID. At the hard cap a
    // new retirement fails closed rather than removing old refusal records.
    fn reserve_retired_marker(&mut self,id:Uuid)->Result<bool,String>{
        if id.is_nil(){return Err(invalid());}
        if self.retired_markers.contains(&id){return Ok(false);}
        if self.retired_markers.len()>=MAX_RETIRED_MARKERS{return Err(RETIRE_FAILED_WARNING.into());}
        self.retired_markers.push(id);Ok(true)
    }
    fn prune_signed(&mut self){
        let referenced:HashSet<&str>=self.otps.iter().map(|o|o.record.signed_prekey_public.as_str()).collect();
        let latest=self.signed.last().map(|k|k.public.clone());
        self.signed.retain(|key|referenced.contains(key.public.as_str())||latest.as_ref()==Some(&key.public));
    }
    fn add_otps(&mut self,ctx:&DeviceCtx,count:usize,now:i64)->Result<Vec<ProtectedPrekey>,String>{
        if count==0{return Ok(Vec::new());}
        if self.otps.len().saturating_add(count)>MAX_LOCAL_OTPS{return Err(storage_error());}
        if self.signed.last().is_none_or(|k|now.saturating_sub(k.created_ms)>=OTP_LIFE_MS){
            let private=crypto::fresh_x25519_private()?;let public=STANDARD.encode(crypto::x25519_public(&private));
            self.signed.push(SignedPrivate{public,private:STANDARD.encode(&*private),created_ms:now});
        }
        let spk=key32(&self.signed.last().ok_or_else(storage_error)?.private)?;
        let deadline=now.checked_add(OTP_LIFE_MS).ok_or_else(invalid)?;
        let mut records=Vec::with_capacity(count);
        for _ in 0..count{
            let (record,otp)=crypto::create_prekey(&ctx.public,&ctx.signing,&ctx.x_private,&spk,deadline)?;
            let secret=otp.private_for_vault().ok_or_else(storage_error)?;
            self.otps.push(StoredOtp{record:record.clone(),private:STANDARD.encode(secret)});
            records.push(record);
        }
        Ok(records)
    }
    fn material(&self,metadata:&ServerMetadata,created_ms:i64)->Result<(OneTimeSecret,Zeroizing<[u8;32]>),String>{
        let id=metadata.protected_otp_id.ok_or_else(unavailable)?;
        let otp=self.otps.iter().find(|o|o.record.otp_id==id).ok_or_else(unavailable)?;
        if metadata.protected_signed_prekey_public.as_deref()!=Some(&otp.record.signed_prekey_public){return Err(unavailable());}
        otp.record.verify(&self.device,created_ms)?;
        let spk=self.signed.iter().find(|key|key.public==otp.record.signed_prekey_public).ok_or_else(unavailable)?;
        let private=key32(&otp.private)?;let signed=key32(&spk.private)?;
        if STANDARD.encode(crypto::x25519_public(&private))!=otp.record.otp_public||STANDARD.encode(crypto::x25519_public(&signed))!=spk.public{return Err(storage_error());}
        Ok((OneTimeSecret::from_private(id,*private)?,signed))
    }
}
async fn load_vault(app:&tauri::AppHandle,ctx:&DeviceCtx)->Result<Option<Vault>,String>{
    let loaded:Option<Vault>=storage::load_protected_json(app,&ctx.vault_slot()?,VAULT_MAX).await?;
    ctx.verify()?;
    if let Some(v)=loaded.as_ref(){
        if v.device.user_id!=ctx.public.user_id||v.device.device_key!=ctx.public.device_key{return Err(storage_error());}
        v.validate()?;
    }
    Ok(loaded)
}
async fn save_vault(app:&tauri::AppHandle,ctx:&DeviceCtx,vault:&Vault)->Result<(),String>{
    ctx.verify()?;vault.validate()?;
    storage::save_protected_json(app,&ctx.vault_slot()?,VAULT_MAX,vault).await?;
    ctx.verify()
}
async fn live_vault(app:&tauri::AppHandle,ctx:&DeviceCtx)->Result<Vault,String>{
    let mut vault=load_vault(app,ctx).await?.ok_or_else(unavailable)?;
    if vault.device!=ctx.public{return Err(unavailable());}
    // Never resurrect a previously-read TTL key across logout/account epoch.
    let before=vault.ttl.len();
    let epoch_changed=vault.session_epoch!=ctx.scope.token_sha256;
    if epoch_changed{vault.ttl.clear();vault.session_epoch=ctx.scope.token_sha256.clone();}
    let now=now_ms()?;vault.ttl.retain(|entry|entry.key.expires_at_ms>now);
    if epoch_changed||before!=vault.ttl.len(){save_vault(app,ctx,&vault).await?;}
    Ok(vault)
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct OtpStatus{otp_id:Uuid,state:String,can_erase_private:bool}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct StatusResponse{available_count:usize,items:Vec<OtpStatus>}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct PublishResponse{available_count:usize}
async fn fetch_status(ctx:&DeviceCtx,ids:&[Uuid])->Result<(usize,HashMap<Uuid,OtpStatus>),String>{
    let mut result=HashMap::new();let mut count=0;
    for chunk in ids.chunks(256).chain(ids.is_empty().then_some(&[][..])){
        let answer:StatusResponse=post_json(ctx,"/devices/protected-prekeys/status",&serde_json::json!({"otp_ids":chunk}),META_MAX).await?;
        if answer.available_count>STOCK_TARGET{return Err(invalid());}count=answer.available_count;
        for item in answer.items{
            if !chunk.contains(&item.otp_id)||result.insert(item.otp_id,item).is_some(){return Err(invalid());}
        }
    }
    Ok((count,result))
}
fn apply_status(vault:&mut Vault,status:&HashMap<Uuid,OtpStatus>)->bool{
    let before=vault.otps.len();
    // Omitted/busy/unknown ids MUST be retained. Do not infer private erasure
    // from publication deadline or wall clock alone.
    vault.otps.retain(|otp|!status.get(&otp.record.otp_id).is_some_and(|s|s.can_erase_private));
    vault.prune_signed();before!=vault.otps.len()
}
async fn publish(ctx:&DeviceCtx,records:&[ProtectedPrekey])->Result<(),String>{
    if records.is_empty(){return Ok(());}
    for chunk in records.chunks(STOCK_TARGET){
        let answer:PublishResponse=post_json(ctx,"/devices/protected-prekeys",&serde_json::json!({"prekeys":chunk}),META_MAX).await?;
        if answer.available_count>STOCK_TARGET{return Err(invalid());}
    }
    Ok(())
}
async fn provision(app:&tauri::AppHandle,ctx:&DeviceCtx)->Result<Vault,String>{
    let existing=load_vault(app,ctx).await?;
    let mut vault=match existing{
        Some(v) if v.device==ctx.public=>v,
        _=>{
            // A lost local vault with orphan server stock must not falsely
            // report readiness. No automatic reissue/reset of published OTPs.
            let (available,_)=fetch_status(ctx,&[]).await?;
            if available!=0{return Err("Protected device keys are unavailable; wait for prior stock to retire.".into());}
            let v=Vault::new(ctx);save_vault(app,ctx,&v).await?;v
        }
    };
    let before=vault.ttl.len();let epoch_changed=vault.session_epoch!=ctx.scope.token_sha256;
    if epoch_changed{vault.ttl.clear();vault.session_epoch=ctx.scope.token_sha256.clone();}
    let now=now_ms()?;vault.ttl.retain(|entry|entry.key.expires_at_ms>now);
    if epoch_changed||before!=vault.ttl.len(){save_vault(app,ctx,&vault).await?;}
    let ids:Vec<Uuid>=vault.otps.iter().map(|o|o.record.otp_id).collect();
    let (mut available,mut statuses)=fetch_status(ctx,&ids).await?;
    if apply_status(&mut vault,&statuses){save_vault(app,ctx,&vault).await?;}
    let now=now_ms()?;
    // Retry immutable locally-durable records whose prior publication result
    // was lost. Busy existing records are safe to retry; server never reopens.
    let unknown:Vec<ProtectedPrekey>=vault.otps.iter().filter(|o|!statuses.contains_key(&o.record.otp_id)&&o.record.not_after_ms>now).map(|o|o.record.clone()).collect();
    if !unknown.is_empty(){
        publish(ctx,&unknown).await?;
        let ids:Vec<Uuid>=vault.otps.iter().map(|o|o.record.otp_id).collect();
        (available,statuses)=fetch_status(ctx,&ids).await?;
        if apply_status(&mut vault,&statuses){save_vault(app,ctx,&vault).await?;}
    }
    let known=|v:&Vault,st:&HashMap<Uuid,OtpStatus>|v.otps.iter().filter(|o|st.get(&o.record.otp_id).is_some_and(|x|x.state=="available"&&!x.can_erase_private)).count();
    if available!=known(&vault,&statuses){return Err(unavailable());}
    if available<STOCK_REFILL{
        let records=vault.add_otps(ctx,STOCK_TARGET-available,now)?;
        // Persist private OTP/SPK before publishing even one public record.
        save_vault(app,ctx,&vault).await?;
        publish(ctx,&records).await?;
        let ids:Vec<Uuid>=vault.otps.iter().map(|o|o.record.otp_id).collect();
        (available,statuses)=fetch_status(ctx,&ids).await?;
        if apply_status(&mut vault,&statuses){save_vault(app,ctx,&vault).await?;}
    }
    if available==0||available!=known(&vault,&statuses){return Err(unavailable());}
    ctx.verify()?;Ok(vault)
}

#[tauri::command]
pub(crate) async fn protected_capabilities(app:tauri::AppHandle,owner_id:String)->Capabilities{
    let _guard=serial().lock().await;
    let Ok(ctx)=DeviceCtx::get(&app,&owner_id).await else{return Capabilities{supported:false,ready:false};};
    // Verified endpoint + active device is necessary but never sufficient:
    // actual locally-held published stock must agree with the server.
    if fetch_status(&ctx,&[]).await.is_err(){return Capabilities{supported:false,ready:false};}
    match provision(&app,&ctx).await{Ok(_)=>Capabilities{supported:true,ready:true},Err(_)=>Capabilities{supported:true,ready:false}}
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct ReadyTarget{user_id:Uuid,device_key:Uuid,ready:bool}
async fn trusted_roster(app:&tauri::AppHandle,ctx:&DeviceCtx,conversation:Uuid)->Result<Vec<DevicePublic>,String>{
    let roster=super::fetch_conversation_roster_fresh(&ctx.base,&ctx.token,&ctx.identity,&conversation.to_string()).await?;
    ctx.verify()?;
    if roster.is_empty()||roster.len()>32{return Err(unavailable());}
    // Honor existing ordinary per-device Ed25519 pins, but do not mutate a
    // normal session, consume normal OTPs or advance any ordinary ratchet.
    let _guard=super::E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    ctx.verify()?;
    let sessions=super::load_e2ee_sessions(app).await?;
    ctx.verify()?;
    let mut identities=Vec::with_capacity(roster.len());let mut seen=HashSet::new();
    for row in roster{
        let user_id=uuid(&row.user_id)?;let device_key=uuid(&row.device_key)?;
        if !seen.insert((user_id,device_key)){return Err(unavailable());}
        let public=canonical(&row.public_key)?;let x=canonical(&row.identity_key_public)?;
        if (row.own!=(user_id==ctx.public.user_id))||sessions.iter().any(|session|
            session.conversation_id==conversation.to_string()&&!session.peer_public_key.is_empty()
                &&(session.peer_device_id==row.device_id||session.peer_device_key==row.device_key)
                &&canonical(&session.peer_public_key).ok().as_deref()!=Some(public.as_str())){
            return Err("Protected peer identity changed; compare safety numbers.".into());
        }
        let identity=DevicePublic{user_id,device_key,public_key:public,identity_key_public:x};
        if user_id==ctx.public.user_id&&device_key==ctx.public.device_key&&identity!=ctx.public{return Err(unavailable());}
        identities.push(identity);
    }
    if !identities.iter().any(|d|d==&ctx.public){return Err(unavailable());}
    Ok(identities)
}
fn recipient_for(roster:&[DevicePublic],owner:Uuid)->Result<Uuid,String>{
    let ids:HashSet<Uuid>=roster.iter().filter(|d|d.user_id!=owner).map(|d|d.user_id).collect();
    if ids.len()!=1{return Err(unavailable());}ids.into_iter().next().ok_or_else(unavailable)
}
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct IntentWire{
    conversation_id:Uuid,client_id:Uuid,kind:String,ttl_seconds:Option<u32>,media_kind:Option<MediaKind>,
    recipient_device_keys:Vec<Uuid>,sender_device_keys:Vec<Uuid>,device_bindings:Vec<DevicePublic>,
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct Reservation{reservation_id:Uuid,expires_at:String,prekeys:Vec<ProtectedPrekey>}
async fn reserve_send(app:&tauri::AppHandle,ctx:&DeviceCtx,conversation:Uuid,client:Uuid,kind:Kind,duration:u32)->Result<(Context,IntentWire,Reservation,Vec<Target>),String>{
    let roster=trusted_roster(app,ctx,conversation).await?;
    let recipient=recipient_for(&roster,ctx.public.user_id)?;
    let ready:Vec<ReadyTarget>=get_json(ctx,&format!("/messages/conversations/{conversation}/protected-targets"),META_MAX).await?;
    let mut ready_ids=HashSet::new();
    for row in ready{
        if !roster.iter().any(|d|d.user_id==row.user_id&&d.device_key==row.device_key){return Err(unavailable());}
        if row.ready&&!ready_ids.insert((row.user_id,row.device_key)){return Err(invalid());}
    }
    let mut targets:Vec<DevicePublic>=roster.into_iter().filter(|d|
        ready_ids.contains(&(d.user_id,d.device_key))&&(d.user_id==recipient||(kind==Kind::Ttl&&d.user_id==ctx.public.user_id))).collect();
    targets.sort_by_key(|d|(d.user_id,d.device_key));
    if !targets.iter().any(|d|d.user_id==recipient)||kind==Kind::Ttl&&!targets.iter().any(|d|d==&ctx.public){return Err(unavailable());}
    let context=Context{conversation_id:conversation,client_id:client,sender_id:ctx.public.user_id,recipient_id:recipient,sender_device_key:ctx.public.device_key,kind,duration_seconds:duration};
    let (wire_kind,ttl_seconds,media_kind)=match kind{Kind::Ttl=>("ttl",Some(duration),None),Kind::ViewOnce{media_kind}=>("view_once",None,Some(media_kind))};
    let intent=IntentWire{conversation_id:conversation,client_id:client,kind:wire_kind.into(),ttl_seconds,media_kind,
        recipient_device_keys:targets.iter().filter(|d|d.user_id==recipient).map(|d|d.device_key).collect(),
        sender_device_keys:targets.iter().filter(|d|d.user_id==ctx.public.user_id).map(|d|d.device_key).collect(),device_bindings:targets.clone()};
    let reservation:Reservation=post_json(ctx,"/messages/lifecycle/reserve",&intent,META_MAX).await?;
    let now=now_ms()?;
    if reservation.reservation_id.is_nil()||timestamp(&reservation.expires_at)?<=now||reservation.prekeys.len()!=targets.len(){return Err(unavailable());}
    let mut seen=HashSet::new();let mut result=Vec::with_capacity(targets.len());
    for record in &reservation.prekeys{
        let target=targets.iter().find(|d|**d==record.device).ok_or_else(unavailable)?;
        if !seen.insert((target.user_id,target.device_key)){return Err(unavailable());}
        record.verify(target,now)?;
        if record.not_after_ms<timestamp(&reservation.expires_at)?{return Err(unavailable());}
        result.push(Target{trusted:target.clone(),prekey:record.clone()});
    }
    ctx.verify()?;Ok((context,intent,reservation,result))
}
#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingSend{
    context:Context,intent:IntentWire,reservation_id:Uuid,reservation_expires_at:String,device:DevicePublic,
    payload:String,content_sha256:String,
    #[serde(default,skip_serializing_if="is_false")] retired:bool,
}
#[derive(Serialize)]
struct CreateWire<'a>{
    #[serde(flatten)]intent:&'a IntentWire,reservation_id:Uuid,payload:&'a str,
}
fn is_false(value:&bool)->bool{!*value}
impl PendingSend{
    fn retirement_due(&self,now:i64)->bool{!self.retired&&timestamp(&self.reservation_expires_at).is_ok_and(|deadline|deadline.saturating_add(PENDING_GRACE_MS)<=now)}
    fn retired_marker(&self)->Self{
        let mut intent=self.intent.clone();intent.recipient_device_keys.clear();intent.sender_device_keys.clear();intent.device_bindings.clear();
        Self{context:self.context.clone(),intent,reservation_id:self.reservation_id,reservation_expires_at:self.reservation_expires_at.clone(),device:self.device.clone(),payload:String::new(),content_sha256:String::new(),retired:true}
    }
}
fn pending_matches(pending:&PendingSend,ctx:&DeviceCtx,conversation:Uuid,client:Uuid,kind:Kind,duration:u32,content:&[u8])->bool{
    !pending.retired&&pending.device==ctx.public&&pending.context.conversation_id==conversation&&pending.context.client_id==client
        &&pending.context.sender_id==ctx.public.user_id&&pending.context.sender_device_key==ctx.public.device_key
        &&pending.context.kind==kind&&pending.context.duration_seconds==duration&&pending.content_sha256==sha(content)
        &&pending.intent.conversation_id==conversation&&pending.intent.client_id==client&&!pending.reservation_id.is_nil()
        &&pending.payload.starts_with(crypto::PREFIX)
}
async fn finish_pending(app:&tauri::AppHandle,ctx:&DeviceCtx,vault:&mut Vault,client:Uuid){
    // After server success/confirmed rejection, local ciphertext cleanup is
    // best effort. Retried same client UUID remains server-idempotent.
    if storage::remove_protected_json(app,&ctx.send_slot(client).unwrap_or_default()).await.is_ok(){
        vault.pending.retain(|id|*id!=client);
        vault.retired_markers.retain(|id|*id!=client);
        let _=save_vault(app,ctx,vault).await;
    }
}
// A durable marker replaces the potentially large ciphertext; the exact
// client UUID can never be resealed from this device, including a local
// clock jump. The server independently retains the reservation tombstone.
async fn retire_pending(app:&tauri::AppHandle,ctx:&DeviceCtx,vault:&mut Vault,pending:&PendingSend)->Result<(),String>{
    if pending.device!=ctx.public||pending.context.client_id.is_nil(){return Err(invalid());}
    ctx.verify()?;
    if vault.reserve_retired_marker(pending.context.client_id)?{save_vault(app,ctx,vault).await?;}
    storage::save_protected_json(app,&ctx.send_slot(pending.context.client_id)?,SEND_MAX,&pending.retired_marker()).await?;
    ctx.verify()?;
    vault.pending.retain(|id|*id!=pending.context.client_id);
    save_vault(app,ctx,vault).await
}
async fn transmit_pending(app:&tauri::AppHandle,ctx:&DeviceCtx,vault:&mut Vault,pending:&PendingSend)->Result<MessageDto,String>{
    if pending.retired{return Err(RETIRED_SEND_WARNING.into());}
    let body=CreateWire{intent:&pending.intent,reservation_id:pending.reservation_id,payload:&pending.payload};
    let response=ctx.request(reqwest::Method::POST,"/messages/lifecycle")?.timeout(Duration::from_secs(300)).json(&body).send().await.map_err(|_|"Protected send interrupted; retry the same message.".to_string())?;
    ctx.verify()?;
    let status=response.status();
    if !status.is_success(){
        // Network errors, 429/5xx and session changes preserve the exact
        // ciphertext/reservation. Confirmed terminal rejection never
        // re-encrypts the same logical send with the same OTP.
        if matches!(status.as_u16(),400|403|404|409|422){
            // Even a terminal response may follow a prior interrupted commit.
            // Retire locally, never guess whether the earlier delivery occurred.
            return Err(if retire_pending(app,ctx,vault,pending).await.is_ok(){RETIRED_SEND_WARNING}else{RETIRE_FAILED_WARNING}.into());
        }
        return Err(super::api_error(status));
    }
    let mut message:MessageDto=read_json(response,META_MAX).await?;ctx.verify()?;
    let lifecycle=message.message_lifecycle.as_ref().ok_or_else(invalid)?;
    if message.sender_id!=ctx.public.user_id.to_string()||message.client_id.as_deref()!=Some(&pending.context.client_id.to_string())
        ||lifecycle.kind()?!=pending.context.kind||message.content!=PLACEHOLDER{return Err(invalid());}
    super::sanitize_message_for_ui(&mut message);
    finish_pending(app,ctx,vault,pending.context.client_id).await;
    ctx.verify()?;Ok(message)
}
async fn send_protected(app:&tauri::AppHandle,ctx:&DeviceCtx,conversation:Uuid,client:Uuid,kind:Kind,duration:u32,plaintext:&[u8])->Result<MessageDto,String>{
    let slot=ctx.send_slot(client)?;
    if let Some(pending)=storage::load_protected_json::<PendingSend>(app,&slot,SEND_MAX).await?{
        ctx.verify()?;
        if pending.retired{return Err(RETIRED_SEND_WARNING.into());}
        if !pending_matches(&pending,ctx,conversation,client,kind,duration,plaintext){return Err("Retry the original protected message, or start a new message.".into());}
        let mut vault=live_vault(app,ctx).await?;
        return transmit_pending(app,ctx,&mut vault,&pending).await;
    }
    let mut vault=provision(app,ctx).await?;
    if vault.retired_markers.contains(&client){return Err(RETIRED_SEND_WARNING.into());}
    // An indexed slot may be missing after an interrupted first write or
    // acknowledged cleanup. Never reseal that client ID on an old reservation.
    // Account for its refusal marker in the strict vault before freeing it.
    let mut missing_any=false;
    for id in vault.pending.clone(){
        if !storage::protected_slot_exists(app,&ctx.send_slot(id)?).await?{
            ctx.verify()?;vault.reserve_retired_marker(id)?;
            vault.pending.retain(|entry|*entry!=id);missing_any=true;
        }
        ctx.verify()?;
    }
    if missing_any{save_vault(app,ctx,&vault).await.map_err(|_|RETIRE_FAILED_WARNING.to_owned())?;return Err(RETIRED_SEND_WARNING.into());}
    if vault.pending.len()>=MAX_PENDING{
        // Never replay an abandoned send merely to recover capacity. Only
        // after deadline + grace, replace its local ciphertext with an
        // irreversible retired-ID marker and stop this new send with an
        // explicit ambiguity warning. The user must check history first.
        let now=now_ms()?;let mut retired_any=false;
        for id in vault.pending.clone(){
            let Some(pending)=storage::load_protected_json::<PendingSend>(app,&ctx.send_slot(id)?,SEND_MAX).await? else{continue;};
            ctx.verify()?;
            if pending.context.client_id!=id||pending.device!=ctx.public{return Err(invalid());}
            if pending.retired{
                vault.pending.retain(|entry|*entry!=id);save_vault(app,ctx,&vault).await?;retired_any=true;
            }else if pending.retirement_due(now){
                retire_pending(app,ctx,&mut vault,&pending).await.map_err(|_|RETIRE_FAILED_WARNING.to_owned())?;retired_any=true;
            }
        }
        if retired_any{return Err(RETIRED_SEND_WARNING.into());}
        if vault.pending.len()>=MAX_PENDING{return Err("Protected send retry queue is full; retry the original message or wait for its reservation to expire.".into());}
    }
    let (context,intent,reservation,targets)=reserve_send(app,ctx,conversation,client,kind,duration).await?;
    ctx.verify()?;
    // Record the client ID before generating ciphertext. A crash after
    // sealing but before persisting the exact wire leaves this index and
    // the next attempt refuses to reseal it, even if the reservation is live.
    vault.pending.push(client);
    save_vault(app,ctx,&vault).await?;
    let payload=crypto::seal(&context,&ctx.public,&ctx.signing,&ctx.x_private,&targets,now_ms()?,plaintext)?;
    ctx.verify()?;
    let pending=PendingSend{context,intent,reservation_id:reservation.reservation_id,reservation_expires_at:reservation.expires_at,
        device:ctx.public.clone(),payload,content_sha256:sha(plaintext),retired:false};
    // Exact encrypted wire only, no protected plaintext or key in outbox.
    storage::save_protected_json(app,&slot,SEND_MAX,&pending).await?;
    ctx.verify()?;
    transmit_pending(app,ctx,&mut vault,&pending).await
}

#[tauri::command]
pub(crate) async fn protected_text_send(app:tauri::AppHandle,conversation_id:String,content:String,ttl_seconds:u32,client_id:String,owner_id:String)->Result<MessageDto,String>{
    let text=Zeroizing::new(content);
    if text.trim().is_empty()||text.chars().count()>4000||!(5..=2_592_000).contains(&ttl_seconds){return Err(invalid());}
    let _guard=serial().lock().await;let ctx=DeviceCtx::get(&app,&owner_id).await?;
    send_protected(&app,&ctx,uuid(&conversation_id)?,uuid(&client_id)?,Kind::Ttl,ttl_seconds,text.as_bytes()).await
}

#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct MediaHeader{kind:MediaKind,mime:String,#[serde(skip_serializing_if="Option::is_none")]duration_ms:Option<u64>}
fn media_valid(header:&MediaHeader,bytes:&[u8])->bool{
    let mime=header.mime.as_str();
    let (limit,allowed,duration)=match header.kind{
        MediaKind::Photo=>(25*1024*1024,matches!(mime,"image/jpeg"|"image/png"|"image/webp"|"image/gif"|"image/bmp"),header.duration_ms.is_none_or(|n|n==0)),
        MediaKind::Voice=>(8*1024*1024,matches!(mime,"audio/webm"|"audio/mp4"|"audio/m4a"|"audio/ogg"),header.duration_ms.is_some_and(|n|(1..=602_000).contains(&n))),
        MediaKind::Video=>(50*1024*1024,matches!(mime,"video/webm"|"video/mp4"),header.duration_ms.is_some_and(|n|(1..=92_000).contains(&n))),
    };
    if bytes.is_empty()||bytes.len()>limit||!allowed||!duration||mime.len()>80{return false;}
    match mime{
        "image/jpeg"=>bytes.starts_with(&[0xff,0xd8,0xff]),
        "image/png"=>bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/webp"=>bytes.len()>=12&&bytes.starts_with(b"RIFF")&&&bytes[8..12]==b"WEBP",
        "image/gif"=>bytes.starts_with(b"GIF87a")||bytes.starts_with(b"GIF89a"),
        "image/bmp"=>bytes.starts_with(b"BM"),
        "audio/webm"|"video/webm"=>bytes.starts_with(&[0x1a,0x45,0xdf,0xa3]),
        "audio/mp4"|"audio/m4a"|"video/mp4"=>bytes.len()>=8&&matches!(&bytes[4..8],b"ftyp"|b"styp"),
        "audio/ogg"=>bytes.starts_with(b"OggS"),
        _=>false,
    }
}
fn media_frame(header:&MediaHeader,bytes:&[u8])->Result<Zeroizing<Vec<u8>>,String>{
    if !media_valid(header,bytes){return Err(invalid());}
    let json=serde_json::to_vec(header).map_err(|_|invalid())?;
    if json.len()>MEDIA_HEADER_MAX{return Err(invalid());}
    let mut frame=Zeroizing::new(Vec::with_capacity(4+json.len()+bytes.len()));
    frame.extend((json.len() as u32).to_be_bytes());frame.extend(json);frame.extend(bytes);Ok(frame)
}
fn validate_media_frame(frame:&[u8],kind:MediaKind)->Result<(),String>{
    if frame.len()<5||frame.len()>crypto::MAX_MEDIA_PLAINTEXT{return Err(invalid());}
    let n=u32::from_be_bytes(frame[..4].try_into().map_err(|_|invalid())?) as usize;
    if n==0||n>MEDIA_HEADER_MAX||4+n>=frame.len(){return Err(invalid());}
    let header:MediaHeader=serde_json::from_slice(&frame[4..4+n]).map_err(|_|invalid())?;
    if header.kind!=kind||!media_valid(&header,&frame[4+n..]){return Err(invalid());}
    Ok(())
}
#[tauri::command]
pub(crate) async fn protected_media_send_bytes(app:tauri::AppHandle,request:tauri::ipc::Request<'_>)->Result<MessageDto,String>{
    let get=|name:&str|request.headers().get(name).and_then(|v|v.to_str().ok()).map(str::to_owned).ok_or_else(invalid);
    let conversation=uuid(&get("x-opencord-conversation-id")?)?;let client=uuid(&get("x-opencord-client-id")?)?;
    let owner=get("x-opencord-owner-id")?;let mime=get("x-opencord-media-mime")?.to_ascii_lowercase();
    let kind=match get("x-opencord-media-kind")?.as_str(){"photo"=>MediaKind::Photo,"voice"=>MediaKind::Voice,"video"=>MediaKind::Video,_=>return Err(invalid())};
    let duration_ms=request.headers().get("x-opencord-duration-ms").and_then(|v|v.to_str().ok()).map(str::parse::<u64>).transpose().map_err(|_|invalid())?;
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else{return Err(invalid());};
    let header=MediaHeader{kind,mime,duration_ms};
    let plaintext=media_frame(&header,bytes)?;
    let _guard=serial().lock().await;let ctx=DeviceCtx::get(&app,&owner).await?;
    send_protected(&app,&ctx,conversation,client,Kind::ViewOnce{media_kind:kind},2_592_000,&plaintext).await
}

async fn capture_verified(window:&tauri::WebviewWindow)->Result<(),String>{
    if window.label()!="main"{return Err(unavailable());}
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowDisplayAffinity;
        let (tx,rx)=tokio::sync::oneshot::channel();let target=window.clone();
        window.run_on_main_thread(move||{
            let verified=target.hwnd().ok().is_some_and(|hwnd|{
                let mut value=0u32;(unsafe{GetWindowDisplayAffinity(hwnd.0 as _,&mut value)!=0})&&value==0x11
            });
            let _=tx.send(verified);
        }).map_err(|_|unavailable())?;
        if rx.await.map_err(|_|unavailable())? {Ok(())}else{Err("Protected window capture protection is not active.".into())}
    }
    #[cfg(target_os="android")]
    {
        // Android integration supplies actual Activity FLAG_SECURE verification
        // in protected_capture, never trust an IPC/renderer boolean.
        if crate::protected_capture::protected_capture_verify(window.clone()).await?{Ok(())}else{Err("Protected window capture protection is not active.".into())}
    }
    #[cfg(not(any(windows,target_os="android")))]
    {Err("Protected window capture protection is unavailable.".into())}
}
async fn lifecycle(ctx:&DeviceCtx,conversation:Uuid,message:Uuid)->Result<ServerMetadata,String>{
    let metadata:ServerMetadata=get_json(ctx,&format!("/messages/{message}/lifecycle"),RESPONSE_MAX).await?;
    metadata.check(conversation,message)?;Ok(metadata)
}
struct Preflight{context:Context,sender:DevicePublic,created_ms:i64,expires_ms:i64}
async fn preflight(app:&tauri::AppHandle,ctx:&DeviceCtx,metadata:&ServerMetadata)->Result<Preflight,String>{
    if !metadata.available_on_device||!metadata.live(){return Err(unavailable());}
    let captured=metadata.sender_device.as_ref().ok_or_else(unavailable)?;
    if captured.user_id!=metadata.sender_id{return Err(invalid());}
    let roster=trusted_roster(app,ctx,metadata.conversation_id).await?;
    // Never trust the embedded sender or a self-asserted signature key.
    // If old/revoked sender identity is no longer verifiable, do not claim.
    let sender=roster.iter().find(|d|*d==captured).cloned().ok_or_else(unavailable)?;
    let peer=recipient_for(&roster,ctx.public.user_id)?;
    let recipient=if metadata.sender_id==ctx.public.user_id{peer}else if metadata.sender_id==peer{ctx.public.user_id}else{return Err(invalid());};
    let message:MessageDto=get_json(ctx,&format!("/messages/conversations/{}/messages/{}",metadata.conversation_id,metadata.message_id),META_MAX).await?;
    if message.id!=metadata.message_id.to_string()||message.sender_id!=metadata.sender_id.to_string()
        ||message.client_id.as_deref()!=Some(&metadata.client_id.to_string())||message.deleted_at.is_some()
        ||message.message_lifecycle.as_ref()!=Some(&metadata.message_lifecycle)||message.content!=PLACEHOLDER{return Err(unavailable());}
    let created_ms=timestamp(&message.created_at)?;let expires_ms=metadata.message_lifecycle.expiry()?;
    let elapsed=expires_ms.checked_sub(created_ms).ok_or_else(invalid)?;
    if elapsed<=0||elapsed%1000!=0{return Err(invalid());}
    let duration_seconds=u32::try_from(elapsed/1000).map_err(|_|invalid())?;
    let kind=metadata.message_lifecycle.kind()?;
    if kind==Kind::Ttl&&!(5..=2_592_000).contains(&duration_seconds)||kind!=Kind::Ttl&&duration_seconds!=2_592_000{return Err(invalid());}
    let context=Context{conversation_id:metadata.conversation_id,client_id:metadata.client_id,sender_id:metadata.sender_id,
        recipient_id:recipient,sender_device_key:sender.device_key,kind,duration_seconds};
    ctx.verify()?;Ok(Preflight{context,sender,created_ms,expires_ms})
}
fn access(metadata:&ServerMetadata,preflight:&Preflight,claimed_here:bool)->Result<AccessState,String>{
    Ok(AccessState{created_at_ms:preflight.created_ms,expires_at_ms:metadata.message_lifecycle.expiry()?,
        deleted_at_ms:metadata.deleted_at.as_deref().map(timestamp).transpose()?,
        consumed_at_ms:metadata.message_lifecycle.consumed_at.as_deref().map(timestamp).transpose()?,
        available_on_device:metadata.available_on_device,now_ms:now_ms()?,claimed_here})
}
fn local_ready(vault:&Vault,metadata:&ServerMetadata,flight:&Preflight)->bool{
    if flight.context.kind==Kind::Ttl&&vault.ttl.iter().any(|entry|entry.message_id==metadata.message_id&&entry.key.matches(&flight.context,&vault.device,flight.expires_ms)){return true;}
    vault.material(metadata,flight.created_ms).is_ok()
}
async fn erase_ttl_entry(app:&tauri::AppHandle,ctx:&DeviceCtx,message:Uuid)->Result<(),String>{
    if let Ok(mut vault)=live_vault(app,ctx).await{
        let before=vault.ttl.len();vault.ttl.retain(|entry|entry.message_id!=message);
        if before!=vault.ttl.len(){save_vault(app,ctx,&vault).await?;}
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn protected_message_metadata(app:tauri::AppHandle,conversation_id:String,message_id:String,owner_id:String)->Result<SafeMetadata,String>{
    let _guard=serial().lock().await;let ctx=DeviceCtx::get(&app,&owner_id).await?;
    let metadata=lifecycle(&ctx,uuid(&conversation_id)?,uuid(&message_id)?).await?;
    if !metadata.live()||!metadata.available_on_device{
        erase_ttl_entry(&app,&ctx,metadata.message_id).await?;
        return Ok(metadata.safe(false));
    }
    let ready=if let Ok(vault)=live_vault(&app,&ctx).await{
        if let Ok(flight)=preflight(&app,&ctx,&metadata).await{local_ready(&vault,&metadata,&flight)}else{false}
    }else{false};
    ctx.verify()?;Ok(metadata.safe(ready))
}
#[tauri::command]
pub(crate) async fn protected_text_open(app:tauri::AppHandle,window:tauri::WebviewWindow,conversation_id:String,message_id:String,owner_id:String)->Result<TextResult,String>{
    let _guard=serial().lock().await;capture_verified(&window).await?;
    let ctx=DeviceCtx::get(&app,&owner_id).await?;
    let mut metadata=lifecycle(&ctx,uuid(&conversation_id)?,uuid(&message_id)?).await?;
    if !metadata.live()||!metadata.available_on_device{erase_ttl_entry(&app,&ctx,metadata.message_id).await?;return Err(unavailable());}
    let flight=preflight(&app,&ctx,&metadata).await?;
    if flight.context.kind!=Kind::Ttl{return Err(invalid());}
    let mut vault=live_vault(&app,&ctx).await?;
    let wire=metadata.payload.take().ok_or_else(unavailable)?;
    let parsed=crypto::parse_for_kind(&wire,Kind::Ttl)?;
    let state=access(&metadata,&flight,false)?;
    let plaintext=if let Some(cached)=vault.ttl.iter().find(|entry|entry.message_id==metadata.message_id){
        let key=cached.key.restore()?;
        crypto::open_cached_ttl(parsed,&flight.context,&flight.sender,&ctx.public,state,&key)?
    }else{
        let (mut otp,spk)=vault.material(&metadata,flight.created_ms)?;
        let mut keys=LocalKeys{public:&ctx.public,identity_private:&ctx.x_private,protected_signed_private:&spk,otp:&mut otp};
        let opened=crypto::open_first(parsed,&flight.context,&flight.sender,&mut keys,state)?;
        if otp.is_available(){return Err(storage_error());}
        let cache=opened.ttl_key.ok_or_else(storage_error)?;
        if vault.ttl.len()>=MAX_TTL_KEYS{return Err(storage_error());}
        vault.otps.retain(|entry|entry.record.otp_id!=otp.id());vault.prune_signed();
        vault.ttl.push(StoredTtl{message_id:metadata.message_id,key:cache.into_vault()});
        // Atomic strict replacement retires OTP and stores only scoped TTL
        // key. No plaintext is returned if persistence fails.
        save_vault(&app,&ctx,&vault).await?;
        opened.plaintext
    };
    ctx.verify()?;capture_verified(&window).await?;ctx.verify()?;
    if now_ms()?>=flight.expires_ms{return Err(unavailable());}
    let content=std::str::from_utf8(&plaintext).map_err(|_|invalid())?.to_owned();
    Ok(TextResult{content,expires_at:metadata.message_lifecycle.expires_at.ok_or_else(invalid)?})
}
fn check_claim(before:&ServerMetadata,after:&ServerMetadata)->Result<(),String>{
    after.check(before.conversation_id,before.message_id)?;
    if after.sender_id!=before.sender_id||after.client_id!=before.client_id||after.sender_device!=before.sender_device
        ||after.protected_otp_id!=before.protected_otp_id||after.protected_signed_prekey_public!=before.protected_signed_prekey_public
        ||after.message_lifecycle.kind!=before.message_lifecycle.kind||after.message_lifecycle.media_kind!=before.message_lifecycle.media_kind
        ||after.message_lifecycle.expires_at!=before.message_lifecycle.expires_at||!after.available_on_device
        ||after.deleted_at.is_none()||after.deleted_at!=after.message_lifecycle.consumed_at{return Err(invalid());}
    Ok(())
}
#[tauri::command]
pub(crate) async fn protected_media_claim(app:tauri::AppHandle,window:tauri::WebviewWindow,conversation_id:String,message_id:String,owner_id:String)->Result<tauri::ipc::Response,String>{
    let _guard=serial().lock().await;capture_verified(&window).await?;
    let ctx=DeviceCtx::get(&app,&owner_id).await?;
    let metadata=lifecycle(&ctx,uuid(&conversation_id)?,uuid(&message_id)?).await?;
    let flight=preflight(&app,&ctx,&metadata).await?;
    let Kind::ViewOnce{media_kind}=flight.context.kind else{return Err(invalid());};
    if metadata.sender_id==ctx.public.user_id||metadata.payload.is_some(){return Err(unavailable());}
    let mut vault=live_vault(&app,&ctx).await?;
    // Verify actual private OTP/SPK and sender pin before making the
    // irreversible claim. Hold SERIAL across the request and retirement.
    let (mut otp,spk)=vault.material(&metadata,flight.created_ms)?;
    capture_verified(&window).await?;ctx.verify()?;
    let response=ctx.request(reqwest::Method::POST,&format!("/messages/{}/claim",metadata.message_id))?.timeout(Duration::from_secs(300)).send().await.map_err(|_|"Protected claim interrupted; content may already be consumed.".to_string())?;
    ctx.verify()?;
    let mut claimed:ServerMetadata=read_json(response,RESPONSE_MAX).await?;ctx.verify()?;
    check_claim(&metadata,&claimed)?;
    let wire=claimed.payload.take().ok_or_else(unavailable)?;
    let parsed=crypto::parse_for_kind(&wire,flight.context.kind)?;
    let state=access(&claimed,&flight,true)?;
    let mut keys=LocalKeys{public:&ctx.public,identity_private:&ctx.x_private,protected_signed_private:&spk,otp:&mut otp};
    let mut opened=crypto::open_first(parsed,&flight.context,&flight.sender,&mut keys,state)?;
    if otp.is_available()||opened.ttl_key.is_some(){return Err(storage_error());}
    vault.otps.retain(|entry|entry.record.otp_id!=otp.id());vault.prune_signed();
    // Even an invalid media frame after an authenticated AEAD decrypt is
    // terminal; retire the key before validating/rendering any raw bytes.
    save_vault(&app,&ctx,&vault).await?;
    validate_media_frame(&opened.plaintext,media_kind)?;
    ctx.verify()?;capture_verified(&window).await?;ctx.verify()?;
    if now_ms()?>=flight.expires_ms{return Err(unavailable());}
    // Tauri raw IPC owns this buffer; renderer must dispose immediately on
    // protected viewer close/expiry/account change. No file/temp/base64 IPC.
    Ok(tauri::ipc::Response::new(std::mem::take(&mut *opened.plaintext)))
}
#[tauri::command]
pub(crate) async fn protected_message_state(app:tauri::AppHandle,message_ids:Vec<String>,owner_id:String)->Result<Vec<SafeMetadata>,String>{
    if message_ids.len()>200{return Err(invalid());}
    let ids:Vec<Uuid>=message_ids.iter().map(|id|uuid(id)).collect::<Result<_,_>>()?;
    let _guard=serial().lock().await;let ctx=DeviceCtx::get(&app,&owner_id).await?;
    let metadata:Vec<ServerMetadata>=post_json(&ctx,"/messages/lifecycle/state",&serde_json::json!({"message_ids":ids}),META_MAX).await?;
    let mut returned=HashSet::new();
    if metadata.iter().any(|m|!ids.contains(&m.message_id)||!returned.insert(m.message_id)||m.payload.is_some()){return Err(invalid());}
    if let Ok(mut vault)=live_vault(&app,&ctx).await{
        let before=vault.ttl.len();
        vault.ttl.retain(|entry|!ids.contains(&entry.message_id)||metadata.iter().any(|m|m.message_id==entry.message_id&&m.live()&&m.available_on_device));
        let known:Vec<Uuid>=vault.otps.iter().map(|o|o.record.otp_id).collect();
        let pruned=if let Ok((_,status))=fetch_status(&ctx,&known).await{apply_status(&mut vault,&status)}else{false};
        if pruned||before!=vault.ttl.len(){save_vault(&app,&ctx,&vault).await?;}
    }
    ctx.verify()?;
    // State endpoint reconciles terminals only. Fresh full sender/material
    // preflight through protected_message_metadata is required before claim.
    Ok(metadata.iter().map(|item|item.safe(false)).collect())
}

/// Called after logout invalidates the account epoch. Unopened OTPs remain
/// encrypted for that same verified account; previously-read TTL keys are
/// discarded. If disk is unavailable the next session epoch also purges them.
pub(crate) async fn purge_cached_reads(app:&tauri::AppHandle,scope:&AccountCacheSession)->Result<(),String>{
    let _guard=serial().lock().await;
    let path=app.path().app_data_dir().map_err(|_|storage_error())?.join("device.json");
    let bytes=match tokio::fs::read(path).await{Ok(bytes)=>bytes,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(()),Err(_)=>return Err(storage_error())};
    let identity:DeviceIdentity=serde_json::from_slice(&bytes).map_err(|_|storage_error())?;
    let slot=format!("protected-vault-{}-{}.json",super::account_cache_scope(&scope.origin,&scope.user_id)?,uuid(&identity.id)?.simple());
    if let Some(mut vault)=storage::load_protected_json::<Vault>(app,&slot,VAULT_MAX).await?{
        if vault.device.user_id!=uuid(&scope.user_id)?||vault.device.device_key!=uuid(&identity.id)?{return Err(storage_error());}
        vault.ttl.clear();
        storage::save_protected_json(app,&slot,VAULT_MAX,&vault).await?;
    }
    Ok(())
}

pub(crate) async fn purge_conversation_reads(app:&tauri::AppHandle,scope:&AccountCacheSession,conversation:&str,cutoff:&str)->Result<(),String>{
    let _guard=serial().lock().await;
    super::verify_cache_session(scope)?;
    let ctx=DeviceCtx::get(app,&scope.user_id).await?;
    if &ctx.scope!=scope{return Err("Current account changed.".into());}
    let mut vault=match live_vault(app,&ctx).await{Ok(v)=>v,Err(_)=>return Ok(())};
    let conv=uuid(conversation)?;let cutoff_ms=timestamp(cutoff)?;let before=vault.ttl.len();
    vault.ttl.retain(|entry|!entry.key.cleared_by(conv,cutoff_ms));
    if before!=vault.ttl.len(){save_vault(app,&ctx,&vault).await?;}
    // Reconcile public terminal statuses, never retire still-valid unopened
    // private keys or unknown/busy OTP rows.
    let known:Vec<Uuid>=vault.otps.iter().map(|o|o.record.otp_id).collect();
    if let Ok((_,statuses))=fetch_status(&ctx,&known).await{
        if apply_status(&mut vault,&statuses){save_vault(app,&ctx,&vault).await?;}
    }
    Ok(())
}
pub(crate) async fn purge_message_read(app:&tauri::AppHandle,scope:&AccountCacheSession,message:&str)->Result<(),String>{
    let _guard=serial().lock().await;super::verify_cache_session(scope)?;
    let ctx=DeviceCtx::get(app,&scope.user_id).await?;
    if &ctx.scope!=scope{return Err("Current account changed.".into());}
    erase_ttl_entry(app,&ctx,uuid(message)?).await
}
#[cfg(test)]
mod tests{
    use super::*;
    use ring::rand::SystemRandom;
    fn fixture()->DeviceCtx{
        let user_id=Uuid::new_v4();let device_key=Uuid::new_v4();
        let signing=Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap();
        let x_private=crypto::fresh_x25519_private().unwrap();
        let public=DevicePublic{user_id,device_key,public_key:STANDARD.encode(signing.public_key().as_ref()),identity_key_public:STANDARD.encode(crypto::x25519_public(&x_private))};
        let base="https://synthetic.invalid".to_owned();let token=Zeroizing::new("fixture-token".to_owned());
        let scope=AccountCacheSession::new(&base,&user_id.to_string(),&token).unwrap();
        DeviceCtx{scope,base,token,identity:DeviceIdentity{id:device_key.to_string(),name:"fixture".into(),platform:"windows".into()},signing,public,x_private}
    }
    #[test]
    fn protected_vault_only_erases_explicit_server_terminal_otp(){
        let ctx=fixture();let mut vault=Vault::new(&ctx);let now=now_ms().unwrap();
        let records=vault.add_otps(&ctx,3,now).unwrap();
        vault.validate().unwrap();
        assert_eq!(vault.signed.len(),1);assert_eq!(vault.otps.len(),3);
        let mut status=HashMap::new();
        status.insert(records[0].otp_id,OtpStatus{otp_id:records[0].otp_id,state:"linked".into(),can_erase_private:false});
        status.insert(records[1].otp_id,OtpStatus{otp_id:records[1].otp_id,state:"terminal".into(),can_erase_private:true});
        // Third is omitted/busy; it must stay, even if a local clock is wrong.
        assert!(apply_status(&mut vault,&status));
        assert!(vault.otps.iter().any(|o|o.record.otp_id==records[0].otp_id));
        assert!(vault.otps.iter().any(|o|o.record.otp_id==records[2].otp_id));
        assert!(!vault.otps.iter().any(|o|o.record.otp_id==records[1].otp_id));
        vault.validate().unwrap();
    }
    #[test]
    fn protected_pending_retry_cannot_change_context_or_plaintext(){
        let ctx=fixture();let context=Context{conversation_id:Uuid::new_v4(),client_id:Uuid::new_v4(),sender_id:ctx.public.user_id,recipient_id:Uuid::new_v4(),sender_device_key:ctx.public.device_key,kind:Kind::Ttl,duration_seconds:60};
        let pending=PendingSend{context:context.clone(),intent:IntentWire{conversation_id:context.conversation_id,client_id:context.client_id,kind:"ttl".into(),ttl_seconds:Some(60),media_kind:None,recipient_device_keys:vec![],sender_device_keys:vec![],device_bindings:vec![]},
            reservation_id:Uuid::new_v4(),reservation_expires_at:"fixture".into(),device:ctx.public.clone(),payload:"ocp061:ciphertext".into(),content_sha256:sha(b"original"),retired:false};
        assert!(pending_matches(&pending,&ctx,context.conversation_id,context.client_id,Kind::Ttl,60,b"original"));
        assert!(!pending_matches(&pending,&ctx,context.conversation_id,context.client_id,Kind::Ttl,60,b"changed"));
        assert!(!pending_matches(&pending,&ctx,Uuid::new_v4(),context.client_id,Kind::Ttl,60,b"original"));
        assert!(!pending_matches(&pending,&ctx,context.conversation_id,context.client_id,Kind::Ttl,120,b"original"));
        assert!(!pending_matches(&pending,&fixture(),context.conversation_id,context.client_id,Kind::Ttl,60,b"original"));
        assert!(!serde_json::to_string(&pending).unwrap().contains("original"));
    }
    #[test]
    fn protected_pending_retirement_is_bounded_and_never_reseals_after_clock_jump(){
        let ctx=fixture();let mut vault=Vault::new(&ctx);
        let deadline="2027-01-01T00:15:00Z";let deadline_ms=timestamp(deadline).unwrap();
        let new_pending=|deadline:&str|{
            let context=Context{conversation_id:Uuid::new_v4(),client_id:Uuid::new_v4(),sender_id:ctx.public.user_id,recipient_id:Uuid::new_v4(),sender_device_key:ctx.public.device_key,kind:Kind::Ttl,duration_seconds:60};
            PendingSend{context:context.clone(),intent:IntentWire{conversation_id:context.conversation_id,client_id:context.client_id,kind:"ttl".into(),ttl_seconds:Some(60),media_kind:None,recipient_device_keys:vec![],sender_device_keys:vec![ctx.public.device_key],device_bindings:vec![ctx.public.clone()]},
                reservation_id:Uuid::new_v4(),reservation_expires_at:deadline.into(),device:ctx.public.clone(),payload:"ocp061:synthetic-encrypted-wire".into(),content_sha256:sha(b"fixture"),retired:false}
        };
        let pending=[new_pending(deadline),new_pending(deadline),new_pending("2027-01-01T01:00:00Z"),new_pending("invalid")];
        vault.pending=pending.iter().map(|p|p.context.client_id).collect();
        // Backwards clock and within grace cannot retire any pending wire.
        assert!(pending.iter().all(|p|!p.retirement_due(deadline_ms-86_400_000)));
        assert!(pending.iter().all(|p|!p.retirement_due(deadline_ms+PENDING_GRACE_MS-1)));
        for p in &pending[..2]{
            assert!(p.retirement_due(deadline_ms+PENDING_GRACE_MS));
            let id=p.context.client_id;assert!(vault.reserve_retired_marker(id).unwrap());assert!(!vault.reserve_retired_marker(id).unwrap());
            let marker=p.retired_marker();let encoded=serde_json::to_string(&marker).unwrap();
            assert!(!encoded.contains("synthetic-encrypted-wire"));assert!(!encoded.contains(&p.content_sha256));assert!(marker.retired);assert!(marker.intent.device_bindings.is_empty());
            let decoded:PendingSend=serde_json::from_str(&encoded).unwrap();
            assert!(!pending_matches(&decoded,&ctx,p.context.conversation_id,id,Kind::Ttl,60,b"fixture"));
            assert!(!decoded.retirement_due(deadline_ms+86_400_000));
            assert!(!decoded.retirement_due(deadline_ms-86_400_000));
            vault.pending.retain(|item|*item!=id);
        }
        assert_eq!(vault.pending.len(),2);assert_eq!(vault.retired_markers.len(),2);
        assert!(!pending[2].retirement_due(deadline_ms+PENDING_GRACE_MS));assert!(!pending[3].retirement_due(i64::MAX));
        // Clock jumps may force a warning but can never reopen the marker or
        // assert non-delivery. Existing legacy JSON defaults to active.
        let encoded=serde_json::to_value(&pending[2]).unwrap();assert!(encoded.get("retired").is_none());
        assert!(!serde_json::from_value::<PendingSend>(encoded).unwrap().retired);
        assert!(RETIRED_SEND_WARNING.contains("Delivery may have occurred"));assert!(RETIRE_FAILED_WARNING.contains("Delivery may have occurred"));
        while vault.retired_markers.len()<MAX_RETIRED_MARKERS{vault.reserve_retired_marker(Uuid::new_v4()).unwrap();}
        let earlier=vault.retired_markers[0];assert!(!vault.reserve_retired_marker(earlier).unwrap());
        assert!(vault.reserve_retired_marker(Uuid::new_v4()).is_err());assert!(vault.retired_markers.contains(&earlier));vault.validate().unwrap();
    }
    #[test]
    fn protected_media_frame_binary_bounds_and_metadata(){
        let image=b"\x89PNG\r\n\x1a\nfixture";
        let header=MediaHeader{kind:MediaKind::Photo,mime:"image/png".into(),duration_ms:None};
        let frame=media_frame(&header,image).unwrap();assert!(validate_media_frame(&frame,MediaKind::Photo).is_ok());
        assert!(validate_media_frame(&frame,MediaKind::Video).is_err());
        assert!(media_frame(&MediaHeader{kind:MediaKind::Photo,mime:"image/svg+xml".into(),duration_ms:None},image).is_err());
        assert!(media_frame(&header,b"not a png").is_err());
        let webm=[0x1a,0x45,0xdf,0xa3,9,8,7];
        let voice=MediaHeader{kind:MediaKind::Voice,mime:"audio/webm".into(),duration_ms:Some(600_000)};
        assert!(media_frame(&voice,&webm).is_ok());
        assert!(media_frame(&MediaHeader{duration_ms:Some(603_000),..voice},&webm).is_err());
        let mut video=vec![0u8;50*1024*1024];video[..4].copy_from_slice(&webm[..4]);
        let header=MediaHeader{kind:MediaKind::Video,mime:"video/webm".into(),duration_ms:Some(90_000)};
        let frame=media_frame(&header,&video).unwrap();assert!(frame.len()<=crypto::MAX_MEDIA_PLAINTEXT);
        assert!(validate_media_frame(&frame,MediaKind::Video).is_ok());
        video.push(0);assert!(media_frame(&header,&video).is_err());
    }
    fn metadata_fixture(ctx:&DeviceCtx)->ServerMetadata{
        ServerMetadata{message_id:Uuid::new_v4(),conversation_id:Uuid::new_v4(),sender_id:ctx.public.user_id,client_id:Uuid::new_v4(),deleted_at:None,
            available_on_device:true,message_lifecycle:LifecycleDto{kind:LifecycleKind::ViewOnce,expires_at:Some("2099-01-01T00:00:00Z".into()),consumed_at:None,media_kind:Some(MediaKind::Photo)},
            sender_device:Some(ctx.public.clone()),protected_otp_id:Some(Uuid::new_v4()),protected_signed_prekey_public:Some("fixture-public".into()),payload:None}
    }
    #[test]
    fn metadata_and_claim_binding_never_exposes_keys_to_renderer(){
        let ctx=fixture();let before=metadata_fixture(&ctx);
        let encoded=serde_json::to_value(before.safe(true)).unwrap();
        assert!(encoded.get("payload").is_none());assert!(encoded.get("senderDevice").is_none());assert!(encoded.get("protectedOtpId").is_none());
        assert!(encoded.get("protectedSignedPrekeyPublic").is_none());assert_eq!(encoded["readyToOpen"],true);
        let mut after=ServerMetadata{message_id:before.message_id,conversation_id:before.conversation_id,sender_id:before.sender_id,client_id:before.client_id,
            deleted_at:Some("2098-01-01T00:00:00Z".into()),available_on_device:true,message_lifecycle:before.message_lifecycle.clone(),
            sender_device:before.sender_device.clone(),protected_otp_id:before.protected_otp_id,protected_signed_prekey_public:before.protected_signed_prekey_public.clone(),payload:Some("opaque".into())};
        after.message_lifecycle.consumed_at=after.deleted_at.clone();
        assert!(check_claim(&before,&after).is_ok());
        after.protected_otp_id=Some(Uuid::new_v4());assert!(check_claim(&before,&after).is_err());
        after.protected_otp_id=before.protected_otp_id;after.client_id=Uuid::new_v4();assert!(check_claim(&before,&after).is_err());
    }
    #[test]
    fn ordinary_history_projection_never_returns_protected_plaintext(){
        let mut message:MessageDto=serde_json::from_value(serde_json::json!({"id":Uuid::new_v4(),"senderId":Uuid::new_v4(),
            "content":"synthetic protected plaintext","createdAt":"2027-01-01T00:00:00Z","replyToContent":"secret reply",
            "messageLifecycle":{"kind":"ttl","expiresAt":"2027-01-01T00:01:00Z","consumedAt":null,"mediaKind":null},"clientId":Uuid::new_v4()})).unwrap();
        super::super::sanitize_message_for_ui(&mut message);
        let encoded=serde_json::to_string(&message).unwrap();
        assert!(!encoded.contains("synthetic protected plaintext"));assert!(!encoded.contains("secret reply"));assert_eq!(message.content,PLACEHOLDER);
    }
}
