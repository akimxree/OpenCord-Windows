use axum::{extract::{Path,State},http::{HeaderMap,StatusCode},response::Response,Json};
use base64::{Engine as _,engine::general_purpose::STANDARD};
use chrono::{DateTime,Utc};
use ring::{digest::{digest,SHA256},signature::{UnparsedPublicKey,ED25519}};
use serde::{Deserialize,Serialize};
use sqlx::{Postgres,Row,Transaction,types::Json as SqlJson};
use std::collections::{HashMap,HashSet};
use uuid::Uuid;
use crate::{error::AppError,state::AppState};
use super::message_lifecycle::{
    DeviceAuth,DeviceBinding,CapturedDevice,Intent,canonical_public_key,device_auth,
    lock_current_device,lock_intent_context,capture_targets,db_error,response,
};

const PREKEY_DOMAIN:&[u8]=b"opencord-protected-prekey-v1\0";
const MAX_PUBLISH:usize=64;
const MAX_ACTIVE:i64=512;
// Compact immutable tombstones are retained; this lifetime ceiling avoids
// unbounded registry abuse and never silently reissues a used key.
const MAX_LIFETIME:i64=250_000;
const PUBLICATION_MS:i64=7*24*3600*1000;
const RESERVATION_SECONDS:i64=15*60;
const MAX_PENDING:i64=32;
const MAX_STATUS:usize=256;

#[derive(Clone,Deserialize,Serialize,PartialEq,Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProtectedPrekey {
    device:DeviceBinding,
    signed_prekey_public:String,
    otp_id:Uuid,
    otp_public:String,
    not_after_ms:i64,
    signature:String,
}
impl ProtectedPrekey {
    fn canonical<const N:usize>(text:&str)->Result<[u8;N],AppError>{
        if text.len()!=N.div_ceil(3)*4{return Err(AppError::BadRequest);}
        let raw:[u8;N]=STANDARD.decode(text).map_err(|_|AppError::BadRequest)?.try_into().map_err(|_|AppError::BadRequest)?;
        if STANDARD.encode(raw)!=text {return Err(AppError::BadRequest);}
        Ok(raw)
    }
    fn signature_input(&self)->Result<Vec<u8>,AppError>{
        if self.otp_id.is_nil() || self.device.user_id.is_nil() || self.device.device_key.is_nil() || self.not_after_ms<=0 {
            return Err(AppError::BadRequest);
        }
        let public=Self::canonical::<32>(&self.device.public_key)?;
        let identity=Self::canonical::<32>(&self.device.identity_key_public)?;
        let spk=Self::canonical::<32>(&self.signed_prekey_public)?;
        let otp=Self::canonical::<32>(&self.otp_public)?;
        if identity==[0;32] || spk==[0;32] || otp==[0;32] || spk==otp || spk==identity || otp==identity {
            return Err(AppError::BadRequest);
        }
        let mut bytes=PREKEY_DOMAIN.to_vec();
        bytes.extend(self.device.user_id.as_bytes());
        bytes.extend(self.device.device_key.as_bytes());
        bytes.extend(public);bytes.extend(identity);bytes.extend(spk);
        bytes.extend(self.otp_id.as_bytes());bytes.extend(otp);
        bytes.extend(self.not_after_ms.to_be_bytes());
        Ok(bytes)
    }
    fn verify(&self,current:&DeviceBinding)->Result<(Vec<u8>,Vec<u8>),AppError>{
        if &self.device!=current{return Err(AppError::BadRequest);}
        let mut input=self.signature_input()?;
        let signature=Self::canonical::<64>(&self.signature)?;
        let public=Self::canonical::<32>(&current.public_key)?;
        UnparsedPublicKey::new(&ED25519,public).verify(&input,&signature).map_err(|_|AppError::BadRequest)?;
        input.extend(signature);
        let record_hash=digest(&SHA256,&input).as_ref().to_vec();
        let otp_hash=digest(&SHA256,&Self::canonical::<32>(&self.otp_public)?).as_ref().to_vec();
        Ok((record_hash,otp_hash))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublishRequest {prekeys:Vec<ProtectedPrekey>}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct PublishResponse {available_count:i64}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusRequest {otp_ids:Vec<Uuid>}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct StatusResponse {available_count:i64,items:Vec<StatusItem>}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct StatusItem {
    otp_id:Uuid,state:&'static str,not_after_ms:i64,
    reserved_until:Option<DateTime<Utc>>,
    message_id:Option<Uuid>,message_expires_at:Option<DateTime<Utc>>,can_erase_private:bool,
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct ReservationResponse {reservation_id:Uuid,expires_at:DateTime<Utc>,prekeys:Vec<ProtectedPrekey>}

async fn db_now(tx:&mut Transaction<'_,Postgres>)->Result<DateTime<Utc>,AppError>{
    sqlx::query_scalar("SELECT clock_timestamp()").fetch_one(&mut **tx).await.map_err(db_error)
}

async fn available_count(tx:&mut Transaction<'_,Postgres>,device_id:Uuid,current:&DeviceBinding,now_ms:i64)->Result<i64,AppError>{
    sqlx::query_scalar("SELECT count(*) FROM protected_prekeys WHERE device_id=$1 AND NOT ever_reserved AND record IS NOT NULL AND not_after_ms>$2 AND record->'device'->>'public_key'=$3 AND record->'device'->>'identity_key_public'=$4")
        .bind(device_id).bind(now_ms).bind(&current.public_key).bind(&current.identity_key_public)
        .fetch_one(&mut **tx).await.map_err(db_error)
}

/// Exact immutable publication under the current authenticated device.
pub async fn publish(State(state):State<AppState>,headers:HeaderMap,Json(input):Json<PublishRequest>)->Result<Response,AppError>{
    let auth=device_auth(&state,&headers).await?;
    if input.prekeys.is_empty() || input.prekeys.len()>MAX_PUBLISH {return Err(AppError::BadRequest);}
    let limiter_key=format!("{}:{}",auth.user,auth.key);
    if !state.protected_publish_limiter.try_acquire(&limiter_key) {return Err(AppError::RateLimited(state.protected_publish_limiter.retry_after_seconds(&limiter_key)));}
    let mut tx=state.db.begin().await.map_err(db_error)?;
    sqlx::query("SELECT id FROM users WHERE id=$1 FOR KEY SHARE").bind(auth.user).execute(&mut *tx).await.map_err(db_error)?;
    let device=lock_current_device(&mut tx,auth).await?;
    let current=device.identity(auth)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("protected-publish:{}",device.id)).execute(&mut *tx).await.map_err(db_error)?;
    let now=db_now(&mut tx).await?.timestamp_millis();
    let mut seen_ids=HashSet::new();
    let mut seen_public=HashSet::new();
    let mut verified=Vec::with_capacity(input.prekeys.len());
    for record in &input.prekeys {
        let (record_hash,otp_hash)=record.verify(&current)?;
        if !seen_ids.insert(record.otp_id) || !seen_public.insert(otp_hash.clone()){return Err(AppError::BadRequest);}
        verified.push((record,record_hash,otp_hash));
    }
    let ids:Vec<Uuid>=seen_ids.into_iter().collect();
    let existing:HashMap<Uuid,(Uuid,Vec<u8>)>=sqlx::query_as::<_,(Uuid,Uuid,Vec<u8>)>("SELECT otp_id,device_id,record_hash FROM protected_prekeys WHERE otp_id=ANY($1)")
        .bind(ids).fetch_all(&mut *tx).await.map_err(db_error)?.into_iter().map(|(id,device,hash)|(id,(device,hash))).collect();
    let mut fresh=Vec::new();
    for (record,record_hash,otp_hash) in verified {
        if let Some((owner,old_hash))=existing.get(&record.otp_id) {
            if *owner!=device.id || old_hash!=&record_hash{return Err(AppError::Conflict);}
            // Exact retry never reopens a retired/reserved OTP.
            continue;
        }
        if record.not_after_ms<=now || record.not_after_ms>now.saturating_add(PUBLICATION_MS) {return Err(AppError::BadRequest);}
        if device.signed_prekey_public.as_deref().and_then(canonical_public_key).is_some_and(|normal|normal==record.signed_prekey_public||normal==record.otp_public) {
            return Err(AppError::BadRequest);
        }
        fresh.push((record,record_hash,otp_hash));
    }
    if !fresh.is_empty(){
        let ordinary_keys:Vec<String>=fresh.iter().flat_map(|(record,_,_)|[record.signed_prekey_public.clone(),record.otp_public.clone()]).collect();
        let ordinary_collision:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM device_one_time_prekeys WHERE device_id=$1 AND btrim(public_key)=ANY($2))")
            .bind(device.id).bind(ordinary_keys).fetch_one(&mut *tx).await.map_err(db_error)?;
        if ordinary_collision {return Err(AppError::BadRequest);}
        let otp_hashes:Vec<Vec<u8>>=fresh.iter().map(|(_,_,hash)|hash.clone()).collect();
        let reused:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM protected_prekeys WHERE device_id=$1 AND otp_public_hash=ANY($2))")
            .bind(device.id).bind(otp_hashes).fetch_one(&mut *tx).await.map_err(db_error)?;
        if reused {return Err(AppError::Conflict);}
        let available=available_count(&mut tx,device.id,&current,now).await?;
        let (active,total):(i64,i64)=sqlx::query_as("SELECT count(*) FILTER (WHERE p.record IS NOT NULL AND ((NOT p.ever_reserved AND p.not_after_ms>$2) OR (p.ever_reserved AND r.linked_at IS NULL AND r.expires_at>clock_timestamp()) OR (r.linked_at IS NOT NULL AND m.deleted_at IS NULL AND l.expires_at>clock_timestamp()))),count(*) FROM protected_prekeys p LEFT JOIN protected_reservations r ON r.id=p.reservation_id LEFT JOIN messages m ON m.id=r.linked_message_id LEFT JOIN message_lifecycle l ON l.message_id=m.id WHERE p.device_id=$1")
            .bind(device.id).bind(now).fetch_one(&mut *tx).await.map_err(db_error)?;
        let added=fresh.len() as i64;
        if available+added>MAX_PUBLISH as i64 || active+added>MAX_ACTIVE || total+added>MAX_LIFETIME {return Err(AppError::TooManyRequests);}
        // One parameterized bulk insert, never construct SQL from key data.
        let mut query=sqlx::QueryBuilder::<Postgres>::new("INSERT INTO protected_prekeys(otp_id,device_id,owner_id,device_key,otp_public_hash,record_hash,not_after_ms,record) ");
        query.push_values(fresh.iter(),|mut row,(record,record_hash,otp_hash)|{
            row.push_bind(record.otp_id).push_bind(device.id).push_bind(auth.user).push_bind(auth.key)
                .push_bind(otp_hash).push_bind(record_hash).push_bind(record.not_after_ms).push_bind(SqlJson(record));
        });
        query.push(" ON CONFLICT DO NOTHING");
        if query.build().execute(&mut *tx).await.map_err(db_error)?.rows_affected()!=added as u64{return Err(AppError::Conflict);}
    }
    let available=available_count(&mut tx,device.id,&current,now).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(response(StatusCode::OK,PublishResponse{available_count:available}))
}

fn otp_state(record:Option<&ProtectedPrekey>,current:&DeviceBinding,ever_reserved:bool,not_after_ms:i64,now:DateTime<Utc>,
             reserved_until:Option<DateTime<Utc>>,linked_at:Option<DateTime<Utc>>,message_expires:Option<DateTime<Utc>>,deleted:Option<DateTime<Utc>>)->(&'static str,bool){
    if record.is_none_or(|record|&record.device!=current){return ("retired",true);}
    if !ever_reserved {
        return if not_after_ms>now.timestamp_millis(){("available",false)}else{("expired",true)};
    }
    if linked_at.is_some(){
        // Publication expiry never erases a private OTP for an unopened
        // linked message that is still live.
        return if deleted.is_none() && message_expires.is_some_and(|expiry|expiry>now){("linked",false)}else{("terminal",true)};
    }
    if reserved_until.is_some_and(|until|until>now){("reserved",false)}else{("burned",true)}
}

pub async fn status(State(state):State<AppState>,headers:HeaderMap,Json(input):Json<StatusRequest>)->Result<Response,AppError>{
    let auth=device_auth(&state,&headers).await?;
    if input.otp_ids.len()>MAX_STATUS || input.otp_ids.iter().any(Uuid::is_nil){return Err(AppError::BadRequest);}
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let device=lock_current_device(&mut tx,auth).await?;
    let current=device.identity(auth)?;
    let now=db_now(&mut tx).await?;
    let available=available_count(&mut tx,device.id,&current,now.timestamp_millis()).await?;
    // A create holding target OTP locks may commit a valid linked message
    // just as an unlinked reservation expires. Skip busy rows, then read
    // fresh state after acquiring the locks. Omitted IDs are NOT erasable.
    let locked_ids:Vec<Uuid>=sqlx::query_scalar("SELECT otp_id FROM protected_prekeys WHERE device_id=$1 AND owner_id=$2 AND device_key=$3 AND otp_id=ANY($4) ORDER BY otp_id FOR SHARE SKIP LOCKED")
        .bind(device.id).bind(auth.user).bind(auth.key).bind(input.otp_ids).fetch_all(&mut *tx).await.map_err(db_error)?;
    let rows=sqlx::query("SELECT p.otp_id,p.not_after_ms,p.ever_reserved,p.record,r.expires_at AS reserved_until,r.linked_at,r.linked_message_id,l.expires_at AS message_expires_at,m.deleted_at FROM protected_prekeys p LEFT JOIN protected_reservations r ON r.id=p.reservation_id LEFT JOIN messages m ON m.id=r.linked_message_id LEFT JOIN message_lifecycle l ON l.message_id=m.id WHERE p.device_id=$1 AND p.owner_id=$2 AND p.device_key=$3 AND p.otp_id=ANY($4)")
        .bind(device.id).bind(auth.user).bind(auth.key).bind(locked_ids).fetch_all(&mut *tx).await.map_err(db_error)?;
    let mut items=Vec::with_capacity(rows.len());
    for row in rows{
        let record:Option<SqlJson<ProtectedPrekey>>=row.try_get("record").map_err(db_error)?;
        let not_after_ms:i64=row.try_get("not_after_ms").map_err(db_error)?;
        let reserved_until:Option<DateTime<Utc>>=row.try_get("reserved_until").map_err(db_error)?;
        let message_expires_at:Option<DateTime<Utc>>=row.try_get("message_expires_at").map_err(db_error)?;
        let (state,can_erase_private)=otp_state(record.as_ref().map(|r|&r.0),&current,row.try_get("ever_reserved").map_err(db_error)?,not_after_ms,now,
            reserved_until,row.try_get("linked_at").map_err(db_error)?,message_expires_at,row.try_get("deleted_at").map_err(db_error)?);
        items.push(StatusItem{otp_id:row.try_get("otp_id").map_err(db_error)?,state,not_after_ms,reserved_until,
            message_id:row.try_get("linked_message_id").map_err(db_error)?,message_expires_at,can_erase_private});
    }
    tx.commit().await.map_err(db_error)?;
    Ok(response(StatusCode::OK,StatusResponse{available_count:available,items}))
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct TargetReadiness {user_id:Uuid,device_key:Uuid,ready:bool}

/// Booleans for the same encryption-capable direct roster, not public stock
/// counts or OTP records. Reserve always rechecks actual stock/identities.
pub(crate) async fn targets(State(state):State<AppState>,headers:HeaderMap,Path(conversation):Path<Uuid>)->Result<Response,AppError>{
    let auth=device_auth(&state,&headers).await?;
    let mut tx=state.db.begin().await.map_err(db_error)?;
    lock_current_device(&mut tx,auth).await?;
    let members:Vec<Uuid>=sqlx::query_scalar("SELECT cm.user_id FROM conversation_members cm JOIN conversations c ON c.id=cm.conversation_id AND c.type='direct' WHERE c.id=$1 AND EXISTS(SELECT 1 FROM conversation_members own WHERE own.conversation_id=c.id AND own.user_id=$2) ORDER BY cm.user_id")
        .bind(conversation).bind(auth.user).fetch_all(&mut *tx).await.map_err(db_error)?;
    if members.len()!=2||!members.contains(&auth.user){return Err(AppError::NotFound);}
    let blocked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM friendships WHERE user_low=$1 AND user_high=$2 AND status='blocked')")
        .bind(members[0]).bind(members[1]).fetch_one(&mut *tx).await.map_err(db_error)?;
    if blocked{return Err(AppError::Forbidden);}
    let deadline=(db_now(&mut tx).await?+chrono::Duration::seconds(RESERVATION_SECONDS)).timestamp_millis();
    let rows=sqlx::query("SELECT d.user_id,d.device_key,EXISTS(SELECT 1 FROM protected_prekeys p WHERE p.device_id=d.id AND p.owner_id=d.user_id AND p.device_key=d.device_key AND NOT p.ever_reserved AND p.record IS NOT NULL AND p.not_after_ms>=$3 AND p.record->'device'->>'public_key'=btrim(d.public_key) AND p.record->'device'->>'identity_key_public'=btrim(d.x25519_identity_public,E' \r\n\t')) AS ready FROM devices d JOIN conversation_members cm ON cm.user_id=d.user_id WHERE cm.conversation_id=$1 AND d.revoked_at IS NULL AND d.public_key IS NOT NULL AND d.x25519_identity_public IS NOT NULL AND d.signed_prekey_public IS NOT NULL ORDER BY (d.user_id=$2) ASC,d.last_seen_at DESC LIMIT 32")
        .bind(conversation).bind(auth.user).bind(deadline).fetch_all(&mut *tx).await.map_err(db_error)?;
    let mut out=Vec::with_capacity(rows.len());
    for row in rows{out.push(TargetReadiness{user_id:row.try_get("user_id").map_err(db_error)?,device_key:row.try_get("device_key").map_err(db_error)?,ready:row.try_get("ready").map_err(db_error)?});}
    tx.commit().await.map_err(db_error)?;
    Ok(response(StatusCode::OK,out))
}
fn target_matches(record:&ProtectedPrekey,owner:Uuid,device:&CapturedDevice)->bool{
    record.device.user_id==owner && record.device.device_key==device.device_key
        && canonical_public_key(&device.public_key).as_deref()==Some(&record.device.public_key)
        && canonical_public_key(&device.identity_key_public).as_deref()==Some(&record.device.identity_key_public)
}
async fn load_reserved(tx:&mut Transaction<'_,Postgres>,id:Uuid,recipient:Uuid,recipient_devices:&[CapturedDevice],sender:Uuid,sender_devices:&[CapturedDevice])->Result<Vec<ProtectedPrekey>,AppError>{
    let rows=sqlx::query("SELECT device_id,owner_id,device_key,record FROM protected_prekeys WHERE reservation_id=$1 AND ever_reserved AND record IS NOT NULL ORDER BY owner_id,device_key FOR UPDATE")
        .bind(id).fetch_all(&mut **tx).await.map_err(db_error)?;
    if rows.len()!=recipient_devices.len()+sender_devices.len(){return Err(AppError::Conflict);}
    let targets:HashMap<(Uuid,Uuid),&CapturedDevice>=recipient_devices.iter().map(|d|((recipient,d.device_key),d))
        .chain(sender_devices.iter().map(|d|((sender,d.device_key),d))).collect();
    let mut records=Vec::with_capacity(rows.len());
    for row in rows{
        let owner:Uuid=row.try_get("owner_id").map_err(db_error)?;
        let key:Uuid=row.try_get("device_key").map_err(db_error)?;
        let target=targets.get(&(owner,key)).ok_or(AppError::Conflict)?;
        let record:SqlJson<ProtectedPrekey>=row.try_get("record").map_err(db_error)?;
        if row.try_get::<Uuid,_>("device_id").map_err(db_error)?!=target.id || !target_matches(&record.0,owner,target){return Err(AppError::Conflict);}
        records.push(record.0);
    }
    Ok(records)
}

/// Reserve one immutable, fresh public OTP per exact target in a single
/// transaction. Failure of any target rolls back the entire reservation.
pub(crate) async fn reserve(State(state):State<AppState>,headers:HeaderMap,Json(intent):Json<Intent>)->Result<Response,AppError>{
    let auth=device_auth(&state,&headers).await?;
    intent.duration()?;
    let limiter_key=auth.user.to_string();
    if !state.protected_reserve_limiter.try_acquire(&limiter_key){return Err(AppError::RateLimited(state.protected_reserve_limiter.retry_after_seconds(&limiter_key)));}
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let (recipient,current)=lock_intent_context(&mut tx,auth,&intent).await?;
    let sender=current.identity(auth)?;
    let hash=intent.fingerprint(&sender,recipient)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("message-send:{}:{}",auth.user,intent.client_id)).execute(&mut *tx).await.map_err(db_error)?;
    // No collision with ordinary idempotent sends or already linked content.
    let prior_message:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM messages WHERE sender_id=$1 AND client_id=$2)")
        .bind(auth.user).bind(intent.client_id).fetch_one(&mut *tx).await.map_err(db_error)?;
    if prior_message {return Err(AppError::Conflict);}
    let (recipient_devices,sender_devices)=capture_targets(&mut tx,auth.user,recipient,&intent).await?;
    let now=db_now(&mut tx).await?;
    if let Some(row)=sqlx::query("SELECT id,intent_hash,expires_at,linked_at FROM protected_reservations WHERE sender_id=$1 AND client_id=$2 FOR UPDATE")
        .bind(auth.user).bind(intent.client_id).fetch_optional(&mut *tx).await.map_err(db_error)?{
        let id:Uuid=row.try_get("id").map_err(db_error)?;
        let expires_at:DateTime<Utc>=row.try_get("expires_at").map_err(db_error)?;
        if row.try_get::<Vec<u8>,_>("intent_hash").map_err(db_error)?!=hash
            || row.try_get::<Option<DateTime<Utc>>,_>("linked_at").map_err(db_error)?.is_some() || expires_at<=now {
            return Err(AppError::Conflict);
        }
        let prekeys=load_reserved(&mut tx,id,recipient,&recipient_devices,auth.user,&sender_devices).await?;
        tx.commit().await.map_err(db_error)?;
        return Ok(response(StatusCode::OK,ReservationResponse{reservation_id:id,expires_at,prekeys}));
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("protected-reserve-quota:{}",auth.user)).execute(&mut *tx).await.map_err(db_error)?;
    let pending:i64=sqlx::query_scalar("SELECT count(*) FROM protected_reservations WHERE sender_id=$1 AND linked_at IS NULL AND expires_at>clock_timestamp()")
        .bind(auth.user).fetch_one(&mut *tx).await.map_err(db_error)?;
    if pending>=MAX_PENDING {return Err(AppError::TooManyRequests);}
    let expires_at=now+chrono::Duration::seconds(RESERVATION_SECONDS);
    let id=Uuid::new_v4();
    sqlx::query("INSERT INTO protected_reservations(id,sender_id,recipient_id,conversation_id,client_id,sender_device_key,sender_public_key,sender_identity_key_public,intent_hash,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)")
        .bind(id).bind(auth.user).bind(recipient).bind(intent.conversation_id).bind(intent.client_id).bind(auth.key)
        .bind(&sender.public_key).bind(&sender.identity_key_public).bind(hash).bind(now).bind(expires_at)
        .execute(&mut *tx).await.map_err(db_error)?;
    let mut prekeys=Vec::with_capacity(recipient_devices.len()+sender_devices.len());
    // Deterministic target order, independent of user-supplied list ordering.
    let mut targets:Vec<(Uuid,&CapturedDevice)>=recipient_devices.iter().map(|d|(recipient,d)).chain(sender_devices.iter().map(|d|(auth.user,d))).collect();
    targets.sort_by_key(|(owner,d)|(*owner,d.device_key));
    for (owner,device) in targets {
        let public=canonical_public_key(&device.public_key).ok_or(AppError::BadRequest)?;
        let identity=canonical_public_key(&device.identity_key_public).ok_or(AppError::BadRequest)?;
        let row=sqlx::query("SELECT otp_id,record FROM protected_prekeys WHERE device_id=$1 AND owner_id=$2 AND device_key=$3 AND NOT ever_reserved AND record IS NOT NULL AND not_after_ms>=$4 AND record->'device'->>'public_key'=$5 AND record->'device'->>'identity_key_public'=$6 ORDER BY not_after_ms,otp_id LIMIT 1 FOR UPDATE SKIP LOCKED")
            .bind(device.id).bind(owner).bind(device.device_key).bind(expires_at.timestamp_millis()).bind(public).bind(identity)
            .fetch_optional(&mut *tx).await.map_err(db_error)?.ok_or(AppError::Conflict)?;
        let otp_id:Uuid=row.try_get("otp_id").map_err(db_error)?;
        let record:SqlJson<ProtectedPrekey>=row.try_get("record").map_err(db_error)?;
        if !target_matches(&record.0,owner,device){return Err(AppError::Conflict);}
        let changed=sqlx::query("UPDATE protected_prekeys SET reservation_id=$2,ever_reserved=TRUE,reserved_at=$3 WHERE otp_id=$1 AND NOT ever_reserved AND record IS NOT NULL")
            .bind(otp_id).bind(id).bind(now).execute(&mut *tx).await.map_err(db_error)?;
        if changed.rows_affected()!=1{return Err(AppError::Conflict);}
        prekeys.push(record.0);
    }
    tx.commit().await.map_err(db_error)?;
    Ok(response(StatusCode::CREATED,ReservationResponse{reservation_id:id,expires_at,prekeys}))
}

/// Called inside existing create transaction with locked sender/target
/// identities, exact same canonical intent and sender/client advisory lock.
pub(crate) async fn require_reservation(tx:&mut Transaction<'_,Postgres>,id:Uuid,auth:DeviceAuth,recipient:Uuid,intent:&Intent,hash:&[u8],recipient_devices:&[CapturedDevice],sender_devices:&[CapturedDevice])->Result<(),AppError>{
    let row=sqlx::query("SELECT intent_hash,expires_at,linked_at FROM protected_reservations WHERE id=$1 AND sender_id=$2 AND recipient_id=$3 AND conversation_id=$4 AND client_id=$5 AND sender_device_key=$6 FOR UPDATE")
        .bind(id).bind(auth.user).bind(recipient).bind(intent.conversation_id).bind(intent.client_id).bind(auth.key)
        .fetch_optional(&mut **tx).await.map_err(db_error)?.ok_or(AppError::Conflict)?;
    let now=db_now(tx).await?;
    if row.try_get::<Vec<u8>,_>("intent_hash").map_err(db_error)?.as_slice()!=hash
        || row.try_get::<Option<DateTime<Utc>>,_>("linked_at").map_err(db_error)?.is_some()
        || row.try_get::<DateTime<Utc>,_>("expires_at").map_err(db_error)?<=now{return Err(AppError::Conflict);}
    let _=load_reserved(tx,id,recipient,recipient_devices,auth.user,sender_devices).await?;
    Ok(())
}
pub(crate) async fn mark_linked(tx:&mut Transaction<'_,Postgres>,reservation:Uuid,message:Uuid,created:DateTime<Utc>)->Result<(),AppError>{
    let changed=sqlx::query("UPDATE protected_reservations SET linked_message_id=$2,linked_at=$3 WHERE id=$1 AND linked_at IS NULL AND expires_at>$3")
        .bind(reservation).bind(message).bind(created).execute(&mut **tx).await.map_err(db_error)?;
    if changed.rows_affected()!=1{return Err(AppError::Conflict);}
    Ok(())
}

/// Only this device's intended OTP and authenticated captured sender public
/// identity. No ciphertext, private keys or other targets.
pub(crate) struct TargetMetadata {
    pub(crate) otp_id:Uuid,
    pub(crate) signed_prekey_public:String,
    pub(crate) sender_device:DeviceBinding,
}
pub(crate) fn target_from_row(row:&sqlx::postgres::PgRow)->Result<Option<TargetMetadata>,AppError>{
    let Some(otp_id)=row.try_get::<Option<Uuid>,_>("target_otp_id").map_err(db_error)? else{return Ok(None);};
    Ok(Some(TargetMetadata{otp_id,signed_prekey_public:row.try_get("target_signed_prekey").map_err(db_error)?,
        sender_device:DeviceBinding{user_id:row.try_get("target_sender_id").map_err(db_error)?,
            device_key:row.try_get("target_sender_device_key").map_err(db_error)?,
            public_key:row.try_get("target_sender_public_key").map_err(db_error)?,
            identity_key_public:row.try_get("target_sender_identity_key").map_err(db_error)?}}))
}
pub(crate) async fn eligible_target(tx:&mut Transaction<'_,Postgres>,message:Uuid,auth:DeviceAuth)->Result<Option<TargetMetadata>,AppError>{
    let row=sqlx::query("SELECT p.otp_id AS target_otp_id,p.record->>'signed_prekey_public' AS target_signed_prekey,r.sender_id AS target_sender_id,r.sender_device_key AS target_sender_device_key,r.sender_public_key AS target_sender_public_key,r.sender_identity_key_public AS target_sender_identity_key FROM message_lifecycle l JOIN protected_reservations r ON r.id=l.protected_reservation_id AND r.linked_message_id=l.message_id JOIN protected_prekeys p ON p.reservation_id=r.id AND p.owner_id=$2 AND p.device_key=$3 AND p.record IS NOT NULL JOIN message_lifecycle_devices cap ON cap.message_id=l.message_id AND cap.owner_id=p.owner_id AND cap.device_key=p.device_key JOIN devices d ON d.id=p.device_id AND d.user_id=cap.owner_id AND d.device_key=cap.device_key AND d.revoked_at IS NULL AND d.public_key=cap.public_key AND d.x25519_identity_public=cap.identity_key_public WHERE l.message_id=$1")
        .bind(message).bind(auth.user).bind(auth.key).fetch_optional(&mut **tx).await.map_err(db_error)?;
    match row {Some(row)=>target_from_row(&row),None=>Ok(None)}
}

/// Compact public-only old records without deleting their immutable ID/hash
/// tombstones, so no publication/retry can ever reissue a reserved OTP.
pub async fn retire_batch(state:&AppState)->Result<u64,AppError>{
    // Row locks alone are not sufficient under READ COMMITTED: the initial
    // statement could see an older unlinked reservation while its creator
    // commits. Re-evaluate the exact due predicate in a fresh statement, with
    // OTP locks held, before compaction. Never retire a still-live linked OTP.
    const JOINS:&str="protected_prekeys p LEFT JOIN protected_reservations r ON r.id=p.reservation_id LEFT JOIN messages m ON m.id=r.linked_message_id LEFT JOIN message_lifecycle l ON l.message_id=m.id";
    const DUE:&str="p.record IS NOT NULL AND ((NOT p.ever_reserved AND p.not_after_ms<=(EXTRACT(EPOCH FROM clock_timestamp())*1000)::BIGINT) OR (p.ever_reserved AND r.id IS NULL) OR (r.id IS NOT NULL AND r.linked_at IS NULL AND r.expires_at<=clock_timestamp()) OR (r.linked_at IS NOT NULL AND (m.id IS NULL OR m.deleted_at IS NOT NULL OR l.message_id IS NULL OR l.expires_at<=clock_timestamp())) OR NOT EXISTS(SELECT 1 FROM devices d WHERE d.id=p.device_id AND d.revoked_at IS NULL AND btrim(d.public_key)=p.record->'device'->>'public_key' AND btrim(d.x25519_identity_public,E' \r\n\t')=p.record->'device'->>'identity_key_public'))";
    let mut tx=state.db.begin().await.map_err(db_error)?;
    let select=format!("SELECT p.otp_id FROM {JOINS} WHERE {DUE} ORDER BY p.not_after_ms,p.otp_id LIMIT 100 FOR UPDATE OF p SKIP LOCKED");
    let locked:Vec<Uuid>=sqlx::query_scalar(&select).fetch_all(&mut *tx).await.map_err(db_error)?;
    if locked.is_empty(){tx.commit().await.map_err(db_error)?;return Ok(0);}
    let recheck=format!("SELECT p.otp_id FROM {JOINS} WHERE p.otp_id=ANY($1) AND {DUE}");
    let due:Vec<Uuid>=sqlx::query_scalar(&recheck).bind(locked).fetch_all(&mut *tx).await.map_err(db_error)?;
    let result=sqlx::query("UPDATE protected_prekeys SET record=NULL,retired_at=clock_timestamp() WHERE otp_id=ANY($1) AND record IS NOT NULL")
        .bind(due).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(result.rows_affected())
}

#[cfg(test)]
mod tests{
    use super::*;
    use ring::{rand::SystemRandom,signature::{Ed25519KeyPair,KeyPair}};
    fn signed()->(ProtectedPrekey,DeviceBinding){
        let key=Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap();
        let device=DeviceBinding{user_id:Uuid::new_v4(),device_key:Uuid::new_v4(),public_key:STANDARD.encode(key.public_key().as_ref()),identity_key_public:STANDARD.encode([1u8;32])};
        let mut record=ProtectedPrekey{device:device.clone(),signed_prekey_public:STANDARD.encode([2u8;32]),otp_id:Uuid::new_v4(),otp_public:STANDARD.encode([3u8;32]),not_after_ms:1_800_000_000_000,signature:String::new()};
        record.signature=STANDARD.encode(key.sign(&record.signature_input().unwrap()).as_ref());
        (record,device)
    }
    #[test]
    fn protected_signature_binds_all_fields(){
        let (record,device)=signed();assert!(record.verify(&device).is_ok());
        let mut altered=record.clone();altered.otp_id=Uuid::new_v4();assert!(altered.verify(&device).is_err());
        let mut altered=record.clone();altered.not_after_ms+=1;assert!(altered.verify(&device).is_err());
        let mut altered=record.clone();altered.otp_public=STANDARD.encode([4u8;32]);assert!(altered.verify(&device).is_err());
        let mut wrong=device.clone();wrong.device_key=Uuid::new_v4();assert!(record.verify(&wrong).is_err());
    }
    #[test]
    fn linked_otp_survives_publication_expiry_until_message_terminal(){
        let (record,device)=signed();
        let now=DateTime::<Utc>::from_timestamp_millis(record.not_after_ms+1).unwrap();
        assert_eq!(otp_state(Some(&record),&device,false,record.not_after_ms,now,None,None,None,None),("expired",true));
        let future=now+chrono::Duration::minutes(1);
        assert_eq!(otp_state(Some(&record),&device,true,record.not_after_ms,now,Some(future),None,None,None),("reserved",false));
        assert_eq!(otp_state(Some(&record),&device,true,record.not_after_ms,now,Some(now),None,None,None),("burned",true));
        assert_eq!(otp_state(Some(&record),&device,true,record.not_after_ms,now,Some(now),Some(now),Some(future),None),("linked",false));
        assert_eq!(otp_state(Some(&record),&device,true,record.not_after_ms,now,Some(now),Some(now),Some(now),None),("terminal",true));
        assert_eq!(otp_state(Some(&record),&device,true,record.not_after_ms,now,Some(now),Some(now),Some(future),Some(now)),("terminal",true));
    }
}
