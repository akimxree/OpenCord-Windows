use axum::{
    body::Body,
    extract::{Path, State, Request},
    middleware::Next,
    http::{header::CACHE_CONTROL, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use base64::{Engine,engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};
use std::collections::{HashMap,HashSet};
use uuid::Uuid;
use crate::{error::AppError, state::{AppState, MessageEvent}};
use super::{devices::authenticated_device_key,messages::{authenticated_session, fetch_message, MessageDto}};

pub const PLACEHOLDER: &str = "[OpenCord 0.6.1 protected message]";
pub const MAX_BODY: usize = 73 * 1024 * 1024;
const MAX_TTL_PAYLOAD: usize = 64 * 1024;
const MAX_VIEW_PAYLOAD: usize = 72 * 1024 * 1024;
const MAX_VIEW_DECODED: usize = 52 * 1024 * 1024;
const UNREAD_SECONDS: i64 = 30 * 24 * 3600;
const MAX_USER_BYTES: i64 = 128 * 1024 * 1024;
const MAX_USER_ACTIVE: i64 = 1000;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all="snake_case")]
pub enum Kind { Ttl, ViewOnce }
impl Kind {
    fn as_str(&self) -> &'static str { match self { Self::Ttl=>"ttl", Self::ViewOnce=>"view_once" } }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all="snake_case")]
pub enum MediaKind { Photo, Voice, Video }
impl MediaKind {
    fn as_str(&self) -> &'static str { match self { Self::Photo=>"photo", Self::Voice=>"voice", Self::Video=>"video" } }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct LifecycleDto {
    pub kind: Kind,
    pub expires_at: DateTime<Utc>,
    pub consumed_at: Option<DateTime<Utc>>,
    pub media_kind: Option<MediaKind>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceBinding {
    user_id:Uuid,
    device_key:Uuid,
    public_key:String,
    identity_key_public:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateRequest {
    conversation_id: Uuid,
    client_id: Uuid,
    kind: Kind,
    ttl_seconds: Option<i64>,
    media_kind: Option<MediaKind>,
    recipient_device_keys: Vec<Uuid>,
    #[serde(default)]
    sender_device_keys: Vec<Uuid>,
    device_bindings:Vec<DeviceBinding>,
    payload: String,
}
impl CreateRequest {
    fn duration(&self) -> Result<i64, AppError> {
        if self.recipient_device_keys.is_empty() || !valid_key_list(&self.recipient_device_keys) || !valid_key_list(&self.sender_device_keys)
            || (self.kind==Kind::ViewOnce && !self.sender_device_keys.is_empty()) {return Err(AppError::BadRequest);}
        if self.device_bindings.len()!=self.recipient_device_keys.len()+self.sender_device_keys.len()
            || !valid_bindings(&self.device_bindings) {return Err(AppError::BadRequest);}
        let bytes=self.payload.strip_prefix("ocp061:").ok_or(AppError::BadRequest)?;
        let limit=if self.kind==Kind::Ttl {MAX_TTL_PAYLOAD}else{MAX_VIEW_PAYLOAD};
        if self.payload.len()>limit {return Err(AppError::PayloadTooLarge);}
        // Transport syntax only: the native client must enforce encryption.
        let decoded=decoded_length(bytes)?;
        if self.kind==Kind::ViewOnce && decoded>MAX_VIEW_DECODED {return Err(AppError::PayloadTooLarge);}
        if validate_container(bytes)?!=decoded {return Err(AppError::BadRequest);}
        match (&self.kind, &self.media_kind, self.ttl_seconds) {
            (Kind::Ttl,None,Some(seconds)) if (5..=2592000).contains(&seconds) => Ok(seconds),
            (Kind::ViewOnce,Some(_),None) => Ok(UNREAD_SECONDS),
            _ => Err(AppError::BadRequest),
        }
    }
}
fn decoded_length(encoded:&str)->Result<usize,AppError> {
    if encoded.len()%4!=0 {return Err(AppError::BadRequest);}
    let padding=if encoded.ends_with("=="){2}else if encoded.ends_with("="){1}else{0};
    (encoded.len()/4*3).checked_sub(padding).ok_or(AppError::BadRequest)
}
fn valid_key_list(keys:&[Uuid])->bool {
    keys.len()<=32 && keys.iter().all(|id|!id.is_nil()) && keys.iter().collect::<HashSet<_>>().len()==keys.len()
}

fn canonical_public_key(key:&str)->Option<String> {
    let key=key.trim();
    if key.len()!=44 {return None;}
    let bytes=STANDARD.decode(key).ok()?;
    if bytes.len()!=32 {return None;}
    Some(STANDARD.encode(bytes))
}
fn valid_bindings(bindings:&[DeviceBinding])->bool {
    let mut keys=HashSet::new();
    bindings.len()<=64 && bindings.iter().all(|b| {
        !b.user_id.is_nil() && !b.device_key.is_nil() && keys.insert((b.user_id,b.device_key))
            && canonical_public_key(&b.public_key).as_deref()==Some(&b.public_key)
            && canonical_public_key(&b.identity_key_public).as_deref()==Some(&b.identity_key_public)
    })
}
fn validate_captured_bindings(owner:Uuid,devices:&[CapturedDevice],bindings:&[DeviceBinding])->Result<(),AppError> {
    for device in devices {
        let expected=bindings.iter().find(|b|b.user_id==owner && b.device_key==device.device_key).ok_or(AppError::BadRequest)?;
        if canonical_public_key(&device.public_key).as_deref()!=Some(&expected.public_key)
            || canonical_public_key(&device.identity_key_public).as_deref()!=Some(&expected.identity_key_public) {
            // The roster changed between client encryption and creation. No
            // placeholder or ciphertext is inserted; refetch before retry.
            return Err(AppError::Conflict);
        }
    }
    Ok(())
}

// Validate canonical padded base64 without retaining a second decoded copy.
fn validate_container(encoded:&str)->Result<usize,AppError> {
    let chunks=encoded.as_bytes().chunks(4096);
    let total_chunks=chunks.len();
    let mut buffer=[0u8;3072];
    let mut size=0usize;
    for (i,chunk) in chunks.enumerate() {
        if i+1<total_chunks && chunk.contains(&b'=') {return Err(AppError::BadRequest);}
        size+=STANDARD.decode_slice(chunk,&mut buffer).map_err(|_|AppError::BadRequest)?;
    }
    if size<32 {return Err(AppError::BadRequest);}
    Ok(size)
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct LifecycleResponse {
    message_id: Uuid,
    conversation_id: Uuid,
    sender_id: Uuid,
    client_id: Uuid,
    deleted_at: Option<DateTime<Utc>>,
    available_on_device: bool,
    message_lifecycle: LifecycleDto,
    payload: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StateRequest { message_ids: Vec<Uuid> }
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct StateItem { message_id: Uuid, conversation_id:Uuid, sender_id:Uuid, client_id:Uuid, message_lifecycle: LifecycleDto, deleted_at: Option<DateTime<Utc>>, available_on_device:bool }

fn db_error(_error: sqlx::Error) -> AppError {
    // Don't log SQL parameters: payload is opaque but confidential.
    tracing::error!("protected message database operation failed");
    AppError::Internal
}
fn from_row(row: &sqlx::postgres::PgRow) -> Result<LifecycleDto, AppError> {
    let kind = match row.try_get::<String,_>("kind").map_err(db_error)?.as_str() {
        "ttl"=>Kind::Ttl,"view_once"=>Kind::ViewOnce,_=>return Err(AppError::Internal),
    };
    let media_kind = match row.try_get::<Option<String>,_>("media_kind").map_err(db_error)?.as_deref() {
        None=>None,Some("photo")=>Some(MediaKind::Photo),Some("voice")=>Some(MediaKind::Voice),
        Some("video")=>Some(MediaKind::Video),_=>return Err(AppError::Internal),
    };
    Ok(LifecycleDto { kind, media_kind, expires_at:row.try_get("expires_at").map_err(db_error)?,
        consumed_at:row.try_get("consumed_at").map_err(db_error)? })
}
#[derive(Clone,Copy)]
struct DeviceAuth {user:Uuid,session:Uuid,key:Uuid}
async fn device_auth(state:&AppState,headers:&HeaderMap)->Result<DeviceAuth,AppError> {
    let (user,session)=authenticated_session(state,headers).await?;
    let key=authenticated_device_key(state,headers,user).await?;
    Ok(DeviceAuth{user,session,key})
}
#[derive(sqlx::FromRow)]
struct CapturedDevice {device_key:Uuid,public_key:String,identity_key_public:String}
/// Lock the live device before its session, matching device revocation/login
/// lock order. Recheck both inside the protected content transaction.
async fn lock_current_device(tx:&mut Transaction<'_,Postgres>,auth:DeviceAuth)->Result<(),AppError> {
    let id:Uuid=sqlx::query_scalar("SELECT id FROM devices WHERE user_id=$1 AND device_key=$2 AND revoked_at IS NULL FOR SHARE")
        .bind(auth.user).bind(auth.key).fetch_optional(&mut **tx).await.map_err(db_error)?.ok_or(AppError::Unauthorized)?;
    let session:Option<Uuid>=sqlx::query_scalar("SELECT id FROM sessions WHERE id=$1 AND user_id=$2 AND device_id=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR SHARE")
        .bind(auth.session).bind(auth.user).bind(id).fetch_optional(&mut **tx).await.map_err(db_error)?;
    if session.is_none() {return Err(AppError::Unauthorized);}
    Ok(())
}
async fn capture_devices(tx:&mut Transaction<'_,Postgres>,owner:Uuid,keys:&[Uuid])->Result<Vec<CapturedDevice>,AppError> {
    let rows=sqlx::query_as::<_,CapturedDevice>("SELECT device_key,public_key,x25519_identity_public AS identity_key_public FROM devices WHERE user_id=$1 AND device_key=ANY($2) AND revoked_at IS NULL AND public_key IS NOT NULL AND x25519_identity_public IS NOT NULL AND signed_prekey_public IS NOT NULL ORDER BY device_key FOR SHARE")
        .bind(owner).bind(keys).fetch_all(&mut **tx).await.map_err(db_error)?;
    if rows.len()!=keys.len() {return Err(AppError::BadRequest);}
    Ok(rows)
}
async fn persist_devices(tx:&mut Transaction<'_,Postgres>,message:Uuid,owner:Uuid,devices:Vec<CapturedDevice>)->Result<(),AppError> {
    for device in devices {
        sqlx::query("INSERT INTO message_lifecycle_devices(message_id,owner_id,device_key,public_key,identity_key_public) VALUES($1,$2,$3,$4,$5)")
            .bind(message).bind(owner).bind(device.device_key).bind(device.public_key).bind(device.identity_key_public)
            .execute(&mut **tx).await.map_err(db_error)?;
    }
    Ok(())
}
/// A stable installation UUID alone is insufficient: password login may
/// reset signing/X25519 identities under the same device_key.
async fn available_on_device(tx:&mut Transaction<'_,Postgres>,id:Uuid,auth:DeviceAuth)->Result<bool,AppError> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM message_lifecycle_devices l JOIN devices d ON d.user_id=l.owner_id AND d.device_key=l.device_key WHERE l.message_id=$1 AND l.owner_id=$2 AND l.device_key=$3 AND d.revoked_at IS NULL AND d.public_key=l.public_key AND d.x25519_identity_public=l.identity_key_public)")
        .bind(id).bind(auth.user).bind(auth.key).fetch_one(&mut **tx).await.map_err(db_error)
}

/// Authenticate before reserving large request memory. Keep the owned permit
/// inside the response stream until the body finishes or the connection drops.
pub async fn gate(State(state):State<AppState>, request:Request, next:Next)->Response {
    if let Err(error)=device_auth(&state,request.headers()).await {return error.into_response();}
    let permit=match state.protected_io.clone().try_acquire_owned() {
        Ok(value)=>value,Err(_)=>return AppError::RateLimited(2).into_response(),
    };
    let response=match tokio::time::timeout(std::time::Duration::from_secs(300),next.run(request)).await {
        Ok(value)=>value,Err(_)=>return StatusCode::REQUEST_TIMEOUT.into_response(),
    };
    let (parts,body)=response.into_parts();
    let stream=futures_util::stream::unfold((body.into_data_stream(),permit),|(mut source,permit)|async move {
        use futures_util::StreamExt;
        source.next().await.map(|item|(item,(source,permit)))
    });
    Response::from_parts(parts,Body::from_stream(stream))
}

fn response(status: StatusCode, body: impl Serialize) -> Response {
    (status, [(CACHE_CONTROL,"private, no-store")], Json(body)).into_response()
}

/// Metadata only; no payload column enters history, gallery, preview or WS.
pub(crate) async fn hydrate(db:&PgPool, messages:&mut [MessageDto]) -> Result<(),AppError> {
    if messages.is_empty() { return Ok(()); }
    let ids:Vec<Uuid>=messages.iter().map(|m|m.id).collect();
    let rows=sqlx::query("SELECT l.message_id,m.conversation_id,m.sender_id,m.client_id,l.kind,l.media_kind,l.expires_at,l.consumed_at, COALESCE(m.deleted_at,CASE WHEN l.expires_at<=clock_timestamp() THEN l.expires_at END) AS terminal FROM message_lifecycle l JOIN messages m ON m.id=l.message_id WHERE l.message_id=ANY($1)")
        .bind(ids).fetch_all(db).await.map_err(db_error)?;
    let mut lifecycle=HashMap::new();
    for row in rows {
        lifecycle.insert(row.try_get::<Uuid,_>("message_id").map_err(db_error)?,
            (from_row(&row)?,row.try_get::<Option<DateTime<Utc>>,_>("terminal").map_err(db_error)?,row.try_get::<Uuid,_>("client_id").map_err(db_error)?));
    }
    for m in messages {
        if let Some((metadata,terminal,client_id))=lifecycle.remove(&m.id) {
            m.content=PLACEHOLDER.to_owned();
            m.message_lifecycle=Some(metadata);
            m.client_id=Some(client_id);
            if terminal.is_some() { m.deleted_at=terminal; }
        }
    }
    Ok(())
}

pub async fn create(State(state):State<AppState>,headers:HeaderMap,Json(input):Json<CreateRequest>) -> Result<Response,AppError> {
    let auth=device_auth(&state,&headers).await?;
    let user=auth.user;
    let duration=input.duration()?;
    // Same upload admission limiter as regular attachments; active quota also
    // limits aggregate retained bytes under a per-author transaction lock.
    if !state.upload_limiter.try_acquire(&user.to_string()) { return Err(AppError::TooManyRequests); }
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let authorized:Option<Uuid>=sqlx::query_scalar("SELECT c.id FROM conversations c WHERE c.id=$1 AND c.type='direct' AND EXISTS(SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=c.id AND cm.user_id=$2) FOR UPDATE OF c")
        .bind(input.conversation_id).bind(user).fetch_optional(&mut *tx).await.map_err(db_error)?;
    if authorized.is_none() { return Err(AppError::NotFound); }
    let members:Vec<Uuid>=sqlx::query_scalar("SELECT user_id FROM conversation_members WHERE conversation_id=$1 ORDER BY user_id")
        .bind(input.conversation_id).fetch_all(&mut *tx).await.map_err(db_error)?;
    if members.len()!=2 || !members.contains(&user) { return Err(AppError::NotFound); }
    // Login and revoke lock the user before the device. Acquire user FK
    // locks first as this transaction also inserts message/target rows.
    let locked_users:Vec<Uuid>=sqlx::query_scalar("SELECT id FROM users WHERE id=ANY($1) ORDER BY id FOR KEY SHARE")
        .bind(&members).fetch_all(&mut *tx).await.map_err(db_error)?;
    if locked_users.len()!=2 {return Err(AppError::NotFound);}
    lock_current_device(&mut tx,auth).await?;
    let recipient=*members.iter().find(|&&id|id!=user).ok_or(AppError::NotFound)?;
    let (low,high)=if user<recipient {(user,recipient)}else{(recipient,user)};
    let friendship:Option<String>=sqlx::query_scalar("SELECT status FROM friendships WHERE user_low=$1 AND user_high=$2")
        .bind(low).bind(high).fetch_optional(&mut *tx).await.map_err(db_error)?;
    if friendship.as_deref()==Some("blocked") || (input.kind==Kind::ViewOnce && friendship.as_deref()!=Some("accepted")) {
        return Err(AppError::Forbidden);
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("message-send:{user}:{}",input.client_id)).execute(&mut *tx).await.map_err(db_error)?;
    if let Some(row)=sqlx::query("SELECT m.id,m.conversation_id,l.kind,(cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) AS visible FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 LEFT JOIN message_lifecycle l ON l.message_id=m.id WHERE m.sender_id=$1 AND m.client_id=$2")
        .bind(user).bind(input.client_id).fetch_optional(&mut *tx).await.map_err(db_error)? {
        let id:Uuid=row.try_get("id").map_err(db_error)?;
        let conv:Uuid=row.try_get("conversation_id").map_err(db_error)?;
        let kind:Option<String>=row.try_get("kind").map_err(db_error)?;
        if conv!=input.conversation_id || kind.as_deref()!=Some(input.kind.as_str()) || !row.try_get::<bool,_>("visible").map_err(db_error)? { return Err(AppError::Conflict); }
        tx.rollback().await.map_err(db_error)?;
        return Ok(response(StatusCode::OK,fetch_message(&state.db,id).await?));
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("protected-message-quota:{user}")).execute(&mut *tx).await.map_err(db_error)?;
    let (count,bytes):(i64,i64)=sqlx::query_as("SELECT count(*),COALESCE(sum(octet_length(l.payload)),0) FROM message_lifecycle l JOIN messages m ON m.id=l.message_id WHERE m.sender_id=$1 AND l.payload IS NOT NULL")
        .bind(user).fetch_one(&mut *tx).await.map_err(db_error)?;
    if count>=MAX_USER_ACTIVE || bytes.saturating_add(input.payload.len() as i64)>MAX_USER_BYTES { return Err(AppError::TooManyRequests); }
    let recipient_devices=capture_devices(&mut tx,recipient,&input.recipient_device_keys).await?;
    let sender_devices=capture_devices(&mut tx,user,&input.sender_device_keys).await?;
    validate_captured_bindings(recipient,&recipient_devices,&input.device_bindings)?;
    validate_captured_bindings(user,&sender_devices,&input.device_bindings)?;
    let id=Uuid::new_v4();
    let created:DateTime<Utc>=sqlx::query_scalar("INSERT INTO messages(id,conversation_id,sender_id,content,client_id,created_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()) RETURNING created_at")
        .bind(id).bind(input.conversation_id).bind(user).bind(PLACEHOLDER).bind(input.client_id)
        .fetch_one(&mut *tx).await.map_err(db_error)?;
    let expires=created+chrono::Duration::seconds(duration);
    sqlx::query("INSERT INTO message_lifecycle(message_id,kind,media_kind,expires_at,payload) VALUES($1,$2,$3,$4,$5)")
        .bind(id).bind(input.kind.as_str()).bind(input.media_kind.as_ref().map(MediaKind::as_str)).bind(expires).bind(&input.payload)
        .execute(&mut *tx).await.map_err(db_error)?;
    persist_devices(&mut tx,id,recipient,recipient_devices).await?;
    persist_devices(&mut tx,id,user,sender_devices).await?;
    sqlx::query("UPDATE conversation_members SET hidden_at=NULL WHERE conversation_id=$1 AND hidden_at IS NOT NULL")
        .bind(input.conversation_id).execute(&mut *tx).await.map_err(db_error)?;
    sqlx::query("UPDATE conversations SET updated_at=$2 WHERE id=$1")
        .bind(input.conversation_id).bind(created).execute(&mut *tx).await.map_err(db_error)?;
    sqlx::query("INSERT INTO message_receipts(message_id,recipient_id) VALUES($1,$2)")
        .bind(id).bind(recipient).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let message=fetch_message(&state.db,id).await?;
    publish(&state,input.conversation_id,&message,"message.created",true).await?;
    // Generic push uses sender name only, not protected payload.
    if let Ok(name)=sqlx::query_scalar::<_,String>("SELECT display_name FROM users WHERE id=$1").bind(user).fetch_one(&state.db).await {
        super::push::notify_new_message(&state,recipient,input.conversation_id,&name).await;
    }
    Ok(response(StatusCode::CREATED,message))
}

async fn publish(state:&AppState, conversation:Uuid, message:&MessageDto, event:&'static str, notify:bool) -> Result<(),AppError> {
    let members:Vec<Uuid>=sqlx::query_scalar("SELECT user_id FROM conversation_members WHERE conversation_id=$1")
        .bind(conversation).fetch_all(&state.db).await.map_err(db_error)?;
    for recipient in members {
        let notify=notify && message.sender_id!=recipient && !state.has_active_dialog(recipient,conversation).await;
        let _=state.message_events.send(MessageEvent{recipient_id:recipient,conversation_id:conversation,message:message.clone(),event,notify});
    }
    Ok(())
}

/// Serialize personal/shared clear with a payload retrieval and use the same
/// row lock order (conversation -> message -> lifecycle) as send/clear.
async fn lock_context(tx:&mut Transaction<'_,Postgres>, id:Uuid, user:Uuid) -> Result<Uuid,AppError> {
    sqlx::query_scalar("SELECT c.id FROM conversations c JOIN messages m ON m.conversation_id=c.id JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$2 JOIN message_lifecycle l ON l.message_id=m.id WHERE m.id=$1 AND c.type='direct' FOR UPDATE OF c")
        .bind(id).bind(user).fetch_optional(&mut **tx).await.map_err(db_error)?.ok_or(AppError::NotFound)
}
const CONTEXT:&str="SELECT m.sender_id,m.client_id,m.deleted_at,l.kind,l.media_kind,l.expires_at,l.consumed_at, (l.expires_at<=clock_timestamp()) AS expired, (l.payload IS NOT NULL) AS has_payload FROM messages m JOIN message_lifecycle l ON l.message_id=m.id JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$2 WHERE m.id=$1 AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) FOR UPDATE OF m,l";

pub async fn get(State(state):State<AppState>,headers:HeaderMap,Path(id):Path<Uuid>) -> Result<Response,AppError> {
    let auth=device_auth(&state,&headers).await?;
    let user=auth.user;
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let conversation=lock_context(&mut tx,id,user).await?;
    lock_current_device(&mut tx,auth).await?;
    let row=sqlx::query(CONTEXT).bind(id).bind(user).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(AppError::NotFound)?;
    let lifecycle=from_row(&row)?;
    let sender:Uuid=row.try_get("sender_id").map_err(db_error)?;
    let client_id:Uuid=row.try_get("client_id").map_err(db_error)?;
    let mut deleted_at:Option<DateTime<Utc>>=row.try_get("deleted_at").map_err(db_error)?;
    if deleted_at.is_none() && row.try_get::<bool,_>("expired").map_err(db_error)? { deleted_at=Some(lifecycle.expires_at); }
    let available=deleted_at.is_none() && available_on_device(&mut tx,id,auth).await?;
    let payload:Option<String>=if available && lifecycle.kind==Kind::Ttl && row.try_get::<Option<DateTime<Utc>>,_>("deleted_at").map_err(db_error)?.is_none() && !row.try_get::<bool,_>("expired").map_err(db_error)? {
        sqlx::query_scalar("SELECT payload FROM message_lifecycle WHERE message_id=$1 AND expires_at>clock_timestamp()")
            .bind(id).fetch_optional(&mut *tx).await.map_err(db_error)?.flatten()
    } else { None };
    if available && lifecycle.kind==Kind::Ttl && payload.is_none() && deleted_at.is_none() {deleted_at=Some(lifecycle.expires_at);}
    tx.commit().await.map_err(db_error)?;
    Ok(response(StatusCode::OK,LifecycleResponse{message_id:id,conversation_id:conversation,sender_id:sender,client_id,deleted_at,available_on_device:available && deleted_at.is_none(),message_lifecycle:lifecycle,payload}))
}

pub async fn claim(State(state):State<AppState>,headers:HeaderMap,Path(id):Path<Uuid>) -> Result<Response,AppError> {
    let auth=device_auth(&state,&headers).await?;
    let user=auth.user;
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let conversation=lock_context(&mut tx,id,user).await?;
    lock_current_device(&mut tx,auth).await?;
    let row=sqlx::query(CONTEXT).bind(id).bind(user).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(AppError::NotFound)?;
    let sender:Uuid=row.try_get("sender_id").map_err(db_error)?;
    let client_id:Uuid=row.try_get("client_id").map_err(db_error)?;
    let mut lifecycle=from_row(&row)?;
    if sender==user || lifecycle.kind!=Kind::ViewOnce { return Err(AppError::NotFound); }
    let (low,high)=if user<sender {(user,sender)} else {(sender,user)};
    let blocked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='blocked')")
        .bind(low).bind(high).fetch_one(&mut *tx).await.map_err(db_error)?;
    if blocked { return Err(AppError::Forbidden); }
    if row.try_get::<Option<DateTime<Utc>>,_>("deleted_at").map_err(db_error)?.is_some() || row.try_get::<bool,_>("expired").map_err(db_error)? || !row.try_get::<bool,_>("has_payload").map_err(db_error)? {
        return Err(AppError::Conflict);
    }
    if !available_on_device(&mut tx,id,auth).await? {return Err(AppError::NotFound);}
    // Retrieve only for the transaction owner; the DB update below consumes
    // before any response is constructed. If the HTTP response is lost,
    // a second claim cannot retrieve content.
    let payload:String=sqlx::query_scalar("SELECT payload FROM message_lifecycle WHERE message_id=$1 AND payload IS NOT NULL AND expires_at>clock_timestamp()")
        .bind(id).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(AppError::Conflict)?;
    let consumed:DateTime<Utc>=sqlx::query_scalar("UPDATE message_lifecycle SET payload=NULL,consumed_at=clock_timestamp() WHERE message_id=$1 AND consumed_at IS NULL AND payload IS NOT NULL AND expires_at>clock_timestamp() RETURNING consumed_at")
        .bind(id).fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(AppError::Conflict)?;
    sqlx::query("UPDATE messages SET deleted_at=$2,content=$3 WHERE id=$1 AND deleted_at IS NULL")
        .bind(id).bind(consumed).bind(PLACEHOLDER).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    lifecycle.consumed_at=Some(consumed);
    // Post-commit event failures cannot turn a successfully consumed response
    // into an error; clients also reconcile known IDs on reconnect.
    if let Ok(message)=fetch_message(&state.db,id).await { let _=publish(&state,conversation,&message,"message.deleted",false).await; }
    Ok(response(StatusCode::OK,LifecycleResponse{message_id:id,conversation_id:conversation,sender_id:sender,client_id,deleted_at:Some(consumed),available_on_device:true,message_lifecycle:lifecycle,payload:Some(payload)}))
}

pub async fn state(State(state):State<AppState>,headers:HeaderMap,Json(input):Json<StateRequest>) -> Result<Response,AppError> {
    let auth=device_auth(&state,&headers).await?;
    let user=auth.user;
    if input.message_ids.len()>200 { return Err(AppError::BadRequest); }
    let rows=sqlx::query("SELECT l.message_id,m.conversation_id,m.sender_id,m.client_id,l.kind,l.media_kind,l.expires_at,l.consumed_at, COALESCE(m.deleted_at,CASE WHEN l.expires_at<=clock_timestamp() THEN l.expires_at END) AS terminal, EXISTS(SELECT 1 FROM message_lifecycle_devices v JOIN devices d ON d.user_id=v.owner_id AND d.device_key=v.device_key WHERE v.message_id=l.message_id AND v.owner_id=$1 AND v.device_key=$3 AND d.revoked_at IS NULL AND d.public_key=v.public_key AND d.x25519_identity_public=v.identity_key_public) AS available FROM message_lifecycle l JOIN messages m ON m.id=l.message_id JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 WHERE l.message_id=ANY($2) AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at)")
        .bind(user).bind(input.message_ids).bind(auth.key).fetch_all(&state.db).await.map_err(db_error)?;
    let mut items=Vec::with_capacity(rows.len());
    for row in rows {
        let deleted_at:Option<DateTime<Utc>>=row.try_get("terminal").map_err(db_error)?;
        items.push(StateItem{message_id:row.try_get("message_id").map_err(db_error)?,conversation_id:row.try_get("conversation_id").map_err(db_error)?,sender_id:row.try_get("sender_id").map_err(db_error)?,client_id:row.try_get("client_id").map_err(db_error)?,message_lifecycle:from_row(&row)?,deleted_at,available_on_device:deleted_at.is_none() && row.try_get::<bool,_>("available").map_err(db_error)?});
    }
    Ok(response(StatusCode::OK,items))
}

/// Durable cleanup: on downtime no protected payload can be retrieved after
/// expires_at. Restart sweeps overdue rows; multiple workers skip locked rows.
pub async fn expire_batch(state:&AppState)->Result<usize,AppError> {
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let rows=sqlx::query("WITH due AS (SELECT m.id,l.expires_at FROM messages m JOIN message_lifecycle l ON l.message_id=m.id WHERE l.payload IS NOT NULL AND m.deleted_at IS NULL AND l.expires_at<=clock_timestamp() ORDER BY l.expires_at,m.id LIMIT 100 FOR UPDATE OF m SKIP LOCKED) UPDATE messages m SET deleted_at=due.expires_at,content=$1 FROM due WHERE m.id=due.id RETURNING m.id,m.conversation_id")
        .bind(PLACEHOLDER).fetch_all(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    for row in &rows {
        let id:Uuid=row.try_get("id").map_err(db_error)?;
        let conversation:Uuid=row.try_get("conversation_id").map_err(db_error)?;
        if let Ok(message)=fetch_message(&state.db,id).await { let _=publish(state,conversation,&message,"message.deleted",false).await; }
    }
    Ok(rows.len())
}
pub async fn run_expiry(state:AppState) {
    let mut interval=tokio::time::interval(std::time::Duration::from_secs(2));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop { interval.tick().await; let _=expire_batch(&state).await; }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(kind:Kind,ttl:Option<i64>,media:Option<MediaKind>,payload:String)->CreateRequest {
        let key=Uuid::new_v4();
        let public=STANDARD.encode([1u8;32]);
        CreateRequest {conversation_id:Uuid::new_v4(),client_id:Uuid::new_v4(),kind,ttl_seconds:ttl,media_kind:media,recipient_device_keys:vec![key],sender_device_keys:vec![],device_bindings:vec![DeviceBinding{user_id:Uuid::new_v4(),device_key:key,public_key:public.clone(),identity_key_public:public}],payload}
    }
    #[test]
    fn bounded_and_unambiguous_options() {
        let cipher=format!("ocp061:{}", STANDARD.encode([1u8;32]));
        assert_eq!(request(Kind::Ttl,Some(5),None,cipher.clone()).duration().unwrap(),5);
        assert!(request(Kind::Ttl,Some(4),None,cipher.clone()).duration().is_err());
        assert!(request(Kind::Ttl,Some(2592001),None,cipher.clone()).duration().is_err());
        assert!(request(Kind::Ttl,Some(60),Some(MediaKind::Voice),cipher.clone()).duration().is_err());
        assert!(matches!(request(Kind::Ttl,Some(60),None,format!("ocp061:{}","A".repeat(MAX_TTL_PAYLOAD))).duration(),Err(AppError::PayloadTooLarge)));
        assert!(request(Kind::Ttl,Some(60),None,"ocp061:invalid!".into()).duration().is_err());
        assert!(validate_container(&format!("{}{}",STANDARD.encode([1u8;3071]),STANDARD.encode([2u8;32]))).is_err());
        assert_eq!(validate_container(&STANDARD.encode([3u8;3073])).unwrap(),3073);
        assert!(!valid_key_list(&[Uuid::nil()]));
        let same=Uuid::new_v4();
        assert!(!valid_key_list(&[same,same]));
        assert!(!valid_key_list(&(0..33).map(|_|Uuid::new_v4()).collect::<Vec<_>>()));
        let mut no_targets=request(Kind::ViewOnce,None,Some(MediaKind::Photo),cipher.clone());
        no_targets.recipient_device_keys.clear();
        assert!(no_targets.duration().is_err());
        assert_eq!(request(Kind::ViewOnce,None,Some(MediaKind::Video),cipher.clone()).duration().unwrap(),UNREAD_SECONDS);
        assert!(request(Kind::ViewOnce,Some(60),Some(MediaKind::Photo),cipher.clone()).duration().is_err());
        assert!(request(Kind::ViewOnce,None,None,cipher.clone()).duration().is_err());
        assert!(request(Kind::ViewOnce,None,Some(MediaKind::Photo),"".into()).duration().is_err());
    }
    #[test]
    fn large_media_wire_bound_rejects_before_decode() {
        // Construct a correctly padded zero-filled 52 MiB + 1 byte opaque
        // container without allocating a second decoded buffer.
        let bytes=MAX_VIEW_DECODED+1;
        let mut payload=String::with_capacity(8+bytes.div_ceil(3)*4);
        payload.push_str("ocp061:");
        payload.extend(std::iter::repeat_n('A',bytes/3*4));
        match bytes%3 {1=>payload.push_str("AA=="),2=>payload.push_str("AAA="),_=>{}}
        assert!(payload.len()<=MAX_VIEW_PAYLOAD);
        assert!(matches!(request(Kind::ViewOnce,None,Some(MediaKind::Video),payload).duration(),Err(AppError::PayloadTooLarge)));
        assert!(decoded_length("AAA").is_err());
        assert_eq!(decoded_length("AAA=").unwrap(),2);
    }
}
