use axum::{body::Body,http::{Request,StatusCode,header},Router};
use base64::{Engine,engine::general_purpose::STANDARD};
use http_body_util::BodyExt;
use opencord_server::{app,auth::hash_session_token,routes::{message_lifecycle::{expire_batch,PLACEHOLDER},protected_prekeys::retire_batch},state::AppState};
use ring::{rand::{SecureRandom,SystemRandom},signature::{Ed25519KeyPair,KeyPair}};
use serde_json::{Value,json};
use sqlx::PgPool;
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Clone)]
struct TestSession {
    token:String,key:Uuid,device_id:Uuid,user_id:Uuid,signing:Arc<Ed25519KeyPair>,
    public:String,identity:String,ordinary_spk:String,protected_spk:String,
}
impl TestSession {
    fn binding(&self)->Value {
        json!({"user_id":self.user_id,"device_key":self.key,"public_key":self.public,"identity_key_public":self.identity})
    }
}
async fn call(router:&Router, method:&str, path:&str, token:&TestSession, body:Option<Value>)->(StatusCode,Value,bool) {
    let request=Request::builder().method(method).uri(path)
        .header(header::AUTHORIZATION,format!("Bearer {}",token.token))
        .header("x-opencord-device-id",token.key.to_string())
        .header(header::CONTENT_TYPE,"application/json")
        .body(body.map(|b|Body::from(b.to_string())).unwrap_or_else(Body::empty)).unwrap();
    let response=router.clone().oneshot(request).await.unwrap();
    let status=response.status();
    let no_store=response.headers().get(header::CACHE_CONTROL).and_then(|v|v.to_str().ok()).is_some_and(|v|v.contains("no-store"));
    let bytes=response.into_body().collect().await.unwrap().to_bytes();
    let value=serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status,value,no_store)
}
fn random_public()->String {
    let mut bytes=[0u8;32];SystemRandom::new().fill(&mut bytes).unwrap();STANDARD.encode(bytes)
}
fn id(value:&Value)->Uuid {Uuid::parse_str(value.as_str().unwrap()).unwrap()}
async fn user(pool:&PgPool,name:&str)->(Uuid,TestSession) {
    let id=Uuid::new_v4();
    // DND and no push tokens ensure no production FCM credentials/network
    // are touched, even if the caller's environment has them configured.
    sqlx::query("INSERT INTO users(id,username,display_name,password_hash,status_preference) VALUES($1,$2,$2,'synthetic-only','dnd')")
        .bind(id).bind(name).execute(pool).await.unwrap();
    (id,additional_session(pool,id).await)
}
async fn additional_session(pool:&PgPool,user:Uuid)->TestSession {
    let token=format!("synthetic-{}",Uuid::new_v4());
    let key=Uuid::new_v4();let device_id=Uuid::new_v4();
    let signing=Arc::new(Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap().as_ref()).unwrap());
    let public=STANDARD.encode(signing.public_key().as_ref());let identity=random_public();
    let ordinary_spk=random_public();let protected_spk=random_public();
    sqlx::query("INSERT INTO devices(id,user_id,device_key,name,public_key,x25519_identity_public,signed_prekey_public) VALUES($1,$2,$3,'fixture device',$4,$5,$6)")
        .bind(device_id).bind(user).bind(key).bind(&public).bind(&identity).bind(&ordinary_spk).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(id,user_id,token_hash,expires_at,device_id) VALUES($1,$2,$3,now()+interval '1 hour',$4)")
        .bind(Uuid::new_v4()).bind(user).bind(hash_session_token(&token)).bind(device_id).execute(pool).await.unwrap();
    TestSession{token,key,device_id,user_id:user,signing,public,identity,ordinary_spk,protected_spk}
}
async fn conversation(pool:&PgPool,a:Uuid,b:Uuid)->Uuid {
    let conv=Uuid::new_v4();let (low,high)=if a<b{(a,b)}else{(b,a)};
    sqlx::query("INSERT INTO friendships(user_low,user_high,requested_by,status) VALUES($1,$2,$3,'accepted') ON CONFLICT DO NOTHING")
        .bind(low).bind(high).bind(a).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO conversations(id,type) VALUES($1,'direct')").bind(conv).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)").bind(conv).bind(a).bind(b).execute(pool).await.unwrap();
    conv
}
async fn ensure_fixture(pool:&PgPool){
    let name:String=sqlx::query_scalar("SELECT current_database()").fetch_one(pool).await.unwrap();
    assert!(name.starts_with("_sqlx_test_"),"fixture must use an SQLx-created disposable database");
}
/// Independent implementation of the documented native protected prekey
/// signature framing, with synthetic ephemeral signing keys only.
fn signed_prekey(device:&TestSession,otp_id:Uuid,otp_public:&str,not_after_ms:i64)->Value {
    let mut bytes=b"opencord-protected-prekey-v1\0".to_vec();
    bytes.extend(device.user_id.as_bytes());bytes.extend(device.key.as_bytes());
    bytes.extend(STANDARD.decode(&device.public).unwrap());bytes.extend(STANDARD.decode(&device.identity).unwrap());
    bytes.extend(STANDARD.decode(&device.protected_spk).unwrap());bytes.extend(otp_id.as_bytes());
    bytes.extend(STANDARD.decode(otp_public).unwrap());bytes.extend(not_after_ms.to_be_bytes());
    json!({"device":device.binding(),"signed_prekey_public":device.protected_spk,"otp_id":otp_id,
        "otp_public":otp_public,"not_after_ms":not_after_ms,"signature":STANDARD.encode(device.signing.sign(&bytes).as_ref())})
}
fn records(device:&TestSession,n:usize)->Vec<Value>{
    let deadline=chrono::Utc::now().timestamp_millis()+24*3600*1000;
    (0..n).map(|_|signed_prekey(device,Uuid::new_v4(),&random_public(),deadline)).collect()
}
async fn publish_pool(router:&Router,device:&TestSession,n:usize)->Vec<Value>{
    let keys=records(device,n);
    let (status,response,no_store)=call(router,"POST","/devices/protected-prekeys",device,Some(json!({"prekeys":keys}))).await;
    assert_eq!(status,StatusCode::OK,"protected publication failed");assert!(no_store);
    assert_eq!(response["availableCount"],n);
    keys
}
async fn otp_status(router:&Router,device:&TestSession,ids:&[Uuid])->Value{
    let (status,result,no_store)=call(router,"POST","/devices/protected-prekeys/status",device,Some(json!({"otp_ids":ids}))).await;
    assert_eq!(status,StatusCode::OK);assert!(no_store);result
}
fn intent(token:&TestSession,conv:Uuid,kind:&str,recipients:&[&TestSession])->Value{
    let ids:Vec<Uuid>=recipients.iter().map(|d|d.key).collect();
    let mut bindings:Vec<Value>=recipients.iter().map(|d|d.binding()).collect();
    if kind=="ttl" {bindings.push(token.binding());}
    if kind=="ttl" {
        json!({"conversation_id":conv,"client_id":Uuid::new_v4(),"kind":kind,"ttl_seconds":60,
            "recipient_device_keys":ids,"sender_device_keys":[token.key],"device_bindings":bindings})
    }else{
        json!({"conversation_id":conv,"client_id":Uuid::new_v4(),"kind":kind,"media_kind":"photo",
            "recipient_device_keys":ids,"device_bindings":bindings})
    }
}
async fn reserve(router:&Router,token:&TestSession,request:&Value)->Value{
    let (status,result,no_store)=call(router,"POST","/messages/lifecycle/reserve",token,Some(request.clone())).await;
    assert_eq!(status,StatusCode::CREATED,"protected reservation failed");assert!(no_store);result
}
fn create_body(mut intent:Value,reservation:&Value,cipher:&str)->Value{
    intent["reservation_id"]=reservation["reservationId"].clone();
    intent["payload"]=json!(cipher);intent
}
async fn create(router:&Router,token:&TestSession,request:Value,cipher:&str)->(Uuid,Value,Value){
    let reservation=reserve(router,token,&request).await;
    let body=create_body(request,&reservation,cipher);
    let (status,result,no_store)=call(router,"POST","/messages/lifecycle",token,Some(body.clone())).await;
    assert_eq!(status,StatusCode::CREATED,"protected creation failed");assert!(no_store);
    assert_eq!(result["content"],PLACEHOLDER);
    assert_eq!(result["messageLifecycle"]["kind"],body["kind"]);
    assert_eq!(result["clientId"],body["client_id"]);
    assert!(!result.to_string().contains(cipher));
    (id(&result["id"]),body,reservation)
}
fn target_record<'a>(reservation:&'a Value,device:&TestSession)->&'a Value{
    reservation["prekeys"].as_array().unwrap().iter().find(|r|r["device"]["user_id"]==device.user_id.to_string()&&r["device"]["device_key"]==device.key.to_string()).unwrap()
}
async fn assert_erased(pool:&PgPool,id:Uuid) {
    let (gone,tombstone):(bool,bool)=sqlx::query_as("SELECT l.payload IS NULL,m.deleted_at IS NOT NULL FROM message_lifecycle l JOIN messages m ON m.id=l.message_id WHERE m.id=$1")
        .bind(id).fetch_one(pool).await.unwrap();
    assert!(gone && tombstone);
    let remaining:i64=sqlx::query_scalar("SELECT count(*) FROM message_lifecycle_devices WHERE message_id=$1").bind(id).fetch_one(pool).await.unwrap();
    assert_eq!(remaining,0);
}

// SQLx provisions a new temporary database and migrates from scratch.
// Never point DATABASE_URL at production: these tests are deliberately ignored
// in ordinary runs and must be run only against a disposable PostgreSQL admin.
#[sqlx::test(migrations="./migrations")]
#[ignore = "requires disposable, isolated PostgreSQL with CREATE DATABASE privilege"]
async fn protected_http_lifecycle(pool:PgPool) {
    ensure_fixture(&pool).await;
    let (sender,sender_token)=user(&pool,"synthetic_sender").await;
    let (recipient,recipient_token)=user(&pool,"synthetic_recipient").await;
    let sibling=additional_session(&pool,recipient).await;
    let revoked=additional_session(&pool,recipient).await;
    let rotated=additional_session(&pool,recipient).await;
    let (_,outsider_token)=user(&pool,"synthetic_outsider").await;
    let conv=conversation(&pool,sender,recipient).await;
    let state=AppState::new(pool.clone());let mut events=state.message_events.subscribe();let router=app(state.clone());
    publish_pool(&router,&sender_token,3).await;
    publish_pool(&router,&recipient_token,8).await;
    publish_pool(&router,&sibling,2).await;
    publish_pool(&router,&revoked,1).await;
    publish_pool(&router,&rotated,1).await;
    let cipher=format!("ocp061:{}",STANDARD.encode([17u8;64]));
    // No protected payload through ordinary send or without a reservation.
    assert_eq!(call(&router,"POST","/messages",&sender_token,Some(json!({"conversation_id":conv,"content":cipher}))).await.0,StatusCode::BAD_REQUEST);
    let wrong_target=intent(&sender_token,conv,"view_once",&[&outsider_token]);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&sender_token,Some(wrong_target)).await.0,StatusCode::BAD_REQUEST);
    let request=intent(&sender_token,conv,"view_once",&[&recipient_token,&sibling,&revoked,&rotated]);
    let mut missing=request.clone();missing["payload"]=json!(cipher);
    assert!(call(&router,"POST","/messages/lifecycle",&sender_token,Some(missing)).await.0.is_client_error());
    let mut unreserved=request.clone();unreserved["payload"]=json!(cipher);unreserved["reservation_id"]=json!(Uuid::new_v4());
    assert_eq!(call(&router,"POST","/messages/lifecycle",&sender_token,Some(unreserved)).await.0,StatusCode::CONFLICT);
    // Exact reservation retry, order-independent but target set immutable.
    let first=reserve(&router,&sender_token,&request).await;
    let mut reordered=request.clone();
    reordered["recipient_device_keys"].as_array_mut().unwrap().reverse();
    reordered["device_bindings"].as_array_mut().unwrap().reverse();
    let (s,retried,_)=call(&router,"POST","/messages/lifecycle/reserve",&sender_token,Some(reordered)).await;
    assert_eq!(s,StatusCode::OK);assert_eq!(retried["reservationId"],first["reservationId"]);
    let mut changed=intent(&sender_token,conv,"view_once",&[&recipient_token]);
    changed["client_id"]=request["client_id"].clone();
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&sender_token,Some(changed)).await.0,StatusCode::CONFLICT);
    let body=create_body(request.clone(),&first,&cipher);
    let (s,created,_)=call(&router,"POST","/messages/lifecycle",&sender_token,Some(body.clone())).await;
    assert_eq!(s,StatusCode::CREATED);let once=id(&created["id"]);
    let (s,retry,_)=call(&router,"POST","/messages/lifecycle",&sender_token,Some(body.clone())).await;
    assert_eq!(s,StatusCode::OK);assert_eq!(retry["id"],once.to_string());
    let mut wrong_reservation=body;wrong_reservation["reservation_id"]=json!(Uuid::new_v4());
    assert_eq!(call(&router,"POST","/messages/lifecycle",&sender_token,Some(wrong_reservation)).await.0,StatusCode::CONFLICT);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&sender_token,Some(request)).await.0,StatusCode::CONFLICT);

    let get_path=format!("/messages/{once}/lifecycle");let claim_path=format!("/messages/{once}/claim");
    for token in [&sender_token,&recipient_token,&sibling] {
        let (s,m,no_store)=call(&router,"GET",&get_path,token,None).await;
        assert_eq!(s,StatusCode::OK);assert!(m["payload"].is_null());assert!(no_store);
        if token.key==sender_token.key{
            assert_eq!(m["availableOnDevice"],false);assert!(m["protectedOtpId"].is_null());assert!(m["senderDevice"].is_null());
        }else{
            let record=target_record(&first,token);
            assert_eq!(m["availableOnDevice"],true);assert_eq!(m["protectedOtpId"],record["otp_id"]);
            assert_eq!(m["protectedSignedPrekeyPublic"],record["signed_prekey_public"]);assert_eq!(m["senderDevice"],sender_token.binding());
            let st=otp_status(&router,token,&[id(&record["otp_id"])]).await;
            assert_eq!(st["items"][0]["state"],"linked");assert_eq!(st["items"][0]["canErasePrivate"],false);
        }
    }
    // Linked unread OTP must survive the publication deadline.
    let recipient_otp=id(&target_record(&first,&recipient_token)["otp_id"]);
    sqlx::query("UPDATE protected_prekeys SET not_after_ms=(EXTRACT(EPOCH FROM clock_timestamp())*1000)::BIGINT-1 WHERE otp_id=$1")
        .bind(recipient_otp).execute(&pool).await.unwrap();
    retire_batch(&state).await.unwrap();
    let st=otp_status(&router,&recipient_token,&[recipient_otp]).await;
    assert_eq!(st["items"][0]["state"],"linked");assert_eq!(st["items"][0]["canErasePrivate"],false);
    assert_eq!(call(&router,"GET",&get_path,&recipient_token,None).await.1["protectedOtpId"],recipient_otp.to_string());

    assert_eq!(call(&router,"GET",&get_path,&outsider_token,None).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST",&claim_path,&outsider_token,None).await.0,StatusCode::NOT_FOUND);
    let newly_linked=additional_session(&pool,recipient).await;
    let (_,unavailable,_)=call(&router,"GET",&get_path,&newly_linked,None).await;
    assert_eq!(unavailable["availableOnDevice"],false);assert!(unavailable["payload"].is_null());assert!(unavailable["protectedOtpId"].is_null());
    assert_eq!(call(&router,"POST",&claim_path,&newly_linked,None).await.0,StatusCode::NOT_FOUND);
    let mut mismatched=recipient_token.clone();mismatched.key=newly_linked.key;
    assert_eq!(call(&router,"POST",&claim_path,&mismatched,None).await.0,StatusCode::UNAUTHORIZED);
    assert_eq!(call(&router,"DELETE",&format!("/devices/{}",revoked.device_id),&recipient_token,None).await.0,StatusCode::NO_CONTENT);
    assert_eq!(call(&router,"POST",&claim_path,&revoked,None).await.0,StatusCode::UNAUTHORIZED);
    sqlx::query("UPDATE devices SET x25519_identity_public=$2,public_key=$3 WHERE id=$1")
        .bind(rotated.device_id).bind(random_public()).bind(random_public()).execute(&pool).await.unwrap();
    let (_,rotated_metadata,_)=call(&router,"GET",&get_path,&rotated,None).await;
    assert_eq!(rotated_metadata["availableOnDevice"],false);assert_eq!(call(&router,"POST",&claim_path,&rotated,None).await.0,StatusCode::NOT_FOUND);
    let (_,unlisted_state,_)=call(&router,"POST","/messages/lifecycle/state",&newly_linked,Some(json!({"message_ids":[once]}))).await;
    assert_eq!(unlisted_state[0]["availableOnDevice"],false);assert!(unlisted_state[0]["deletedAt"].is_null());

    for path in [format!("/messages?conversation_id={conv}"),format!("/messages/conversations/{conv}"),"/messages/conversations".to_owned(),
        format!("/messages/conversations/{conv}/messages/{once}"),format!("/attachments?message_id={once}"),format!("/messages/conversations/{conv}/attachments")]{
        let (s,body,_)=call(&router,"GET",&path,&recipient_token,None).await;
        assert_eq!(s,StatusCode::OK,"{path}");assert!(!body.to_string().contains(&cipher),"{path}");
    }
    assert_eq!(call(&router,"PUT",&format!("/messages/{once}"),&sender_token,Some(json!({"content":"ordinary-edit"}))).await.0,StatusCode::BAD_REQUEST);
    assert_eq!(call(&router,"PUT",&format!("/messages/{once}/pin"),&recipient_token,Some(json!({"pinned":true}))).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST","/messages",&recipient_token,Some(json!({"conversation_id":conv,"content":"ordinary reply","reply_to_message_id":once}))).await.0,StatusCode::BAD_REQUEST);

    let replica_a_state=AppState::new(pool.clone());let replica_b_state=AppState::new(pool.clone());
    let mut replica_a_events=replica_a_state.message_events.subscribe();let mut replica_b_events=replica_b_state.message_events.subscribe();
    let replica_a=app(replica_a_state);let replica_b=app(replica_b_state);
    let (a,b,c)=tokio::join!(call(&replica_a,"POST",&claim_path,&sender_token,None),call(&router,"POST",&claim_path,&recipient_token,None),call(&replica_b,"POST",&claim_path,&sibling,None));
    assert_eq!(a.0,StatusCode::NOT_FOUND);
    assert_eq!([b.0,c.0].iter().filter(|&&s|s==StatusCode::OK).count(),1);
    assert_eq!([b.0,c.0].iter().filter(|&&s|s==StatusCode::CONFLICT).count(),1);
    let (winner,device)=if b.0==StatusCode::OK {(b,&recipient_token)}else{(c,&sibling)};
    assert_eq!(winner.1["payload"],cipher);assert!(winner.2);assert!(winner.1["messageLifecycle"]["consumedAt"].is_string());
    assert_eq!(winner.1["protectedOtpId"],target_record(&first,device)["otp_id"]);assert_eq!(winner.1["senderDevice"],sender_token.binding());
    assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::CONFLICT);
    assert_erased(&pool,once).await;
    let st=otp_status(&router,&recipient_token,&[recipient_otp]).await;assert_eq!(st["items"][0]["canErasePrivate"],true);
    let mut tombstone_recipients=Vec::new();
    for receiver in [&mut events,&mut replica_a_events,&mut replica_b_events] {
        while let Ok(event)=receiver.try_recv(){
            assert!(!serde_json::to_string(&event.message).unwrap().contains(&cipher));
            if event.event=="message.deleted" && event.message.id==once{tombstone_recipients.push(event.recipient_id);assert!(event.message.deleted_at.is_some());}
        }
    }
    assert_eq!(tombstone_recipients.len(),2);
    assert_eq!(winner.1["messageId"],once.to_string());assert_eq!(winner.1["senderId"],sender.to_string());assert_eq!(winner.1["conversationId"],conv.to_string());
    // HTTP gate retains permit until response body is dropped.
    let pending=router.clone().oneshot(Request::builder().method("POST").uri(&claim_path).header(header::AUTHORIZATION,format!("Bearer {}",sender_token.token)).header("x-opencord-device-id",sender_token.key.to_string()).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(pending.status(),StatusCode::NOT_FOUND);assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::TOO_MANY_REQUESTS);
    drop(pending);assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::CONFLICT);
    let (_,known,_)=call(&router,"POST","/messages/lifecycle/state",&sibling,Some(json!({"message_ids":[once]}))).await;
    assert!(known[0]["deletedAt"].is_string());assert!(known[0]["messageLifecycle"]["consumedAt"].is_string());
    let (_,unseen,_)=call(&router,"POST","/messages/lifecycle/state",&outsider_token,Some(json!({"message_ids":[once]}))).await;assert_eq!(unseen,json!([]));

    let (ttl,_,r)=create(&router,&sender_token,intent(&sender_token,conv,"ttl",&[&recipient_token]),&cipher).await;
    let ttl_path=format!("/messages/{ttl}/lifecycle");
    let (s,live,no_store)=call(&router,"GET",&ttl_path,&recipient_token,None).await;
    assert_eq!(s,StatusCode::OK);assert_eq!(live["payload"],cipher);assert!(no_store);assert_eq!(live["availableOnDevice"],true);
    let ttl_otp=id(&target_record(&r,&recipient_token)["otp_id"]);
    assert_eq!(live["protectedOtpId"],ttl_otp.to_string());
    let (_,new_ttl,_)=call(&router,"GET",&ttl_path,&newly_linked,None).await;assert_eq!(new_ttl["availableOnDevice"],false);assert!(new_ttl["payload"].is_null());
    assert_eq!(call(&router,"POST",&format!("/messages/{ttl}/claim"),&recipient_token,None).await.0,StatusCode::NOT_FOUND);
    sqlx::query("UPDATE message_lifecycle SET expires_at=clock_timestamp() WHERE message_id=$1").bind(ttl).execute(&pool).await.unwrap();
    let (_,expired,_)=call(&router,"GET",&ttl_path,&recipient_token,None).await;assert!(expired["payload"].is_null());
    let st=otp_status(&router,&recipient_token,&[ttl_otp]).await;assert_eq!(st["items"][0]["canErasePrivate"],true);
    assert_eq!(expire_batch(&state).await.unwrap(),1);assert_erased(&pool,ttl).await;assert_eq!(expire_batch(&state).await.unwrap(),0);
    retire_batch(&state).await.unwrap();

    let (deleted,_,_)=create(&router,&sender_token,intent(&sender_token,conv,"view_once",&[&recipient_token]),&cipher).await;
    assert_eq!(call(&router,"DELETE",&format!("/messages/{deleted}"),&sender_token,None).await.0,StatusCode::OK);assert_erased(&pool,deleted).await;
    let (cleared,_,_)=create(&router,&sender_token,intent(&sender_token,conv,"view_once",&[&recipient_token]),&cipher).await;
    assert_eq!(call(&router,"POST",&format!("/messages/conversations/{conv}/clear"),&recipient_token,Some(json!({}))).await.0,StatusCode::OK);
    assert_eq!(call(&router,"POST",&format!("/messages/{cleared}/claim"),&recipient_token,None).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST",&format!("/messages/conversations/{conv}/clear-both"),&sender_token,Some(json!({"confirmBoth":true}))).await.0,StatusCode::OK);
    assert_erased(&pool,cleared).await;
    for member in [&sender_token,&recipient_token] {
        assert_eq!(call(&router,"GET",&format!("/messages/{cleared}/lifecycle"),member,None).await.0,StatusCode::NOT_FOUND);
        let (_,terminal,_)=call(&router,"POST","/messages/lifecycle/state",member,Some(json!({"message_ids":[cleared]}))).await;assert_eq!(terminal,json!([]));
    }
    // Ordinary message behavior remains available.
    let (s,ordinary,_)=call(&router,"POST","/messages",&sender_token,Some(json!({"conversation_id":conv,"content":"ordinary synthetic"}))).await;
    assert_eq!(s,StatusCode::CREATED);assert!(ordinary.get("messageLifecycle").is_none());
}

#[sqlx::test(migrations="./migrations")]
#[ignore = "requires disposable, isolated PostgreSQL with CREATE DATABASE privilege"]
async fn protected_reservation_races(pool:PgPool){
    ensure_fixture(&pool).await;
    let (sender,s)=user(&pool,"synthetic_reserve_sender").await;
    let (recipient,r)=user(&pool,"synthetic_reserve_recipient").await;
    let (other,o)=user(&pool,"synthetic_other_sender").await;
    let conv=conversation(&pool,sender,recipient).await;let other_conv=conversation(&pool,other,recipient).await;
    let state=AppState::new(pool.clone());let router=app(state.clone());let replica=app(AppState::new(pool.clone()));
    let cipher=format!("ocp061:{}",STANDARD.encode([41u8;64]));
    // Signed registration is immutable, bound to actual owner, and separate
    // from ordinary prekeys.
    let normal=random_public();
    sqlx::query("INSERT INTO device_one_time_prekeys(device_id,key_id,public_key) VALUES($1,9001,$2)").bind(r.device_id).bind(&normal).execute(&pool).await.unwrap();
    let deadline=chrono::Utc::now().timestamp_millis()+24*3600*1000;
    let collision=signed_prekey(&r,Uuid::new_v4(),&normal,deadline);
    assert_eq!(call(&router,"POST","/devices/protected-prekeys",&r,Some(json!({"prekeys":[collision]}))).await.0,StatusCode::BAD_REQUEST);
    let mut corrupt=records(&r,1).pop().unwrap();corrupt["signature"]=json!(STANDARD.encode([0u8;64]));
    assert_eq!(call(&router,"POST","/devices/protected-prekeys",&r,Some(json!({"prekeys":[corrupt]}))).await.0,StatusCode::BAD_REQUEST);
    let one=publish_pool(&router,&r,1).await.pop().unwrap();let otp=id(&one["otp_id"]);
    let (a,b)=tokio::join!(call(&router,"POST","/messages/lifecycle/reserve",&s,Some(intent(&s,conv,"view_once",&[&r]))),
        call(&replica,"POST","/messages/lifecycle/reserve",&o,Some(intent(&o,other_conv,"view_once",&[&r]))));
    assert_eq!([a.0,b.0].iter().filter(|&&v|v==StatusCode::CREATED).count(),1);
    assert_eq!([a.0,b.0].iter().filter(|&&v|v==StatusCode::CONFLICT).count(),1);
    let winner=if a.0==StatusCode::CREATED{a.1}else{b.1};let res_id=id(&winner["reservationId"]);
    assert_eq!(winner["prekeys"][0]["otp_id"],otp.to_string());
    let st=otp_status(&router,&r,&[otp]).await;assert_eq!(st["items"][0]["state"],"reserved");assert_eq!(st["items"][0]["canErasePrivate"],false);
    let foreign=otp_status(&router,&s,&[otp]).await;assert_eq!(foreign["items"],json!([]));
    let unused:bool=sqlx::query_scalar("SELECT used_at IS NULL FROM device_one_time_prekeys WHERE device_id=$1 AND key_id=9001").bind(r.device_id).fetch_one(&pool).await.unwrap();assert!(unused);
    // While an OTP row is owned by an in-flight reservation/create, status
    // must omit rather than authorize erasure; compaction must skip too.
    sqlx::query("UPDATE protected_reservations SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE id=$1")
        .bind(res_id).execute(&pool).await.unwrap();
    let mut held=pool.begin().await.unwrap();
    sqlx::query("SELECT otp_id FROM protected_prekeys WHERE otp_id=$1 FOR UPDATE").bind(otp).execute(&mut *held).await.unwrap();
    let while_locked=otp_status(&router,&r,&[otp]).await;assert_eq!(while_locked["items"],json!([]));
    retire_batch(&state).await.unwrap();held.commit().await.unwrap();
    let st=otp_status(&router,&r,&[otp]).await;assert_eq!(st["items"][0]["state"],"burned");assert_eq!(st["items"][0]["canErasePrivate"],true);
    retire_batch(&state).await.unwrap();
    let compact:bool=sqlx::query_scalar("SELECT record IS NULL AND ever_reserved FROM protected_prekeys WHERE otp_id=$1").bind(otp).fetch_one(&pool).await.unwrap();assert!(compact);
    let (status,retry,_)=call(&router,"POST","/devices/protected-prekeys",&r,Some(json!({"prekeys":[one.clone()]}))).await;
    assert_eq!(status,StatusCode::OK);assert_eq!(retry["availableCount"],0);
    let duplicate=signed_prekey(&r,Uuid::new_v4(),one["otp_public"].as_str().unwrap(),deadline);
    assert_eq!(call(&router,"POST","/devices/protected-prekeys",&r,Some(json!({"prekeys":[duplicate]}))).await.0,StatusCode::CONFLICT);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&s,Some(intent(&s,conv,"view_once",&[&r]))).await.0,StatusCode::CONFLICT);

    // All-or-none reservation across two devices, and post-reserve rotation.
    let d1=additional_session(&pool,recipient).await;let d2=additional_session(&pool,recipient).await;
    let (stock,empty)=if d1.key<d2.key{(d1,d2)}else{(d2,d1)};
    let stock_key=publish_pool(&router,&stock,1).await.pop().unwrap();
    let two=intent(&s,conv,"view_once",&[&stock,&empty]);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&s,Some(two.clone())).await.0,StatusCode::CONFLICT);
    let stock_status=otp_status(&router,&stock,&[id(&stock_key["otp_id"])]).await;assert_eq!(stock_status["items"][0]["state"],"available");
    publish_pool(&router,&empty,1).await;
    let reserved=reserve(&router,&s,&two).await;assert_eq!(reserved["prekeys"].as_array().unwrap().len(),2);
    sqlx::query("UPDATE devices SET x25519_identity_public=$2 WHERE id=$1").bind(empty.device_id).bind(random_public()).execute(&pool).await.unwrap();
    assert_eq!(call(&router,"POST","/messages/lifecycle",&s,Some(create_body(two.clone(),&reserved,&cipher))).await.0,StatusCode::CONFLICT);
    let no_message:bool=sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM messages WHERE sender_id=$1 AND client_id=$2)").bind(sender).bind(id(&two["client_id"])).fetch_one(&pool).await.unwrap();assert!(no_message);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&s,Some(two)).await.0,StatusCode::CONFLICT);

    // A real unlinked reservation expiry burns its OTP and cannot create or
    // reserve again under the same client UUID.
    let fresh=additional_session(&pool,recipient).await;publish_pool(&router,&fresh,1).await;
    let dead=intent(&s,conv,"view_once",&[&fresh]);let dead_res=reserve(&router,&s,&dead).await;
    sqlx::query("UPDATE protected_reservations SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE id=$1")
        .bind(id(&dead_res["reservationId"])).execute(&pool).await.unwrap();
    assert_eq!(call(&router,"POST","/messages/lifecycle",&s,Some(create_body(dead.clone(),&dead_res,&cipher))).await.0,StatusCode::CONFLICT);
    assert_eq!(call(&router,"POST","/messages/lifecycle/reserve",&s,Some(dead)).await.0,StatusCode::CONFLICT);
    let dead_otp=id(&target_record(&dead_res,&fresh)["otp_id"]);
    let st=otp_status(&router,&fresh,&[dead_otp]).await;assert_eq!(st["items"][0]["canErasePrivate"],true);

    // Available stock quota (bulk signed registration, not a bypass fixture).
    let quota=additional_session(&pool,recipient).await;publish_pool(&router,&quota,64).await;
    assert_eq!(call(&router,"POST","/devices/protected-prekeys",&quota,Some(json!({"prekeys":records(&quota,1)}))).await.0,StatusCode::TOO_MANY_REQUESTS);
    let absent=otp_status(&router,&quota,&[]).await;assert_eq!(absent["availableCount"],64);
    retire_batch(&state).await.unwrap();
}

#[sqlx::test(migrations="./migrations")]
#[ignore = "requires disposable, isolated PostgreSQL with CREATE DATABASE privilege"]
async fn protected_targets_metadata(pool:PgPool){
    ensure_fixture(&pool).await;
    let (a,s)=user(&pool,"synthetic_targets_sender").await;
    let (b,r)=user(&pool,"synthetic_targets_recipient").await;
    let (_,outsider)=user(&pool,"synthetic_targets_outsider").await;
    let old=additional_session(&pool,b).await;
    let conv=conversation(&pool,a,b).await;
    let router=app(AppState::new(pool.clone()));
    publish_pool(&router,&s,2).await;publish_pool(&router,&r,1).await;
    let path=format!("/messages/conversations/{conv}/protected-targets");
    let (status,result,no_store)=call(&router,"GET",&path,&s,None).await;
    assert_eq!(status,StatusCode::OK);assert!(no_store);
    let list=result.as_array().unwrap();assert_eq!(list.len(),3);
    for row in list{assert_eq!(row.as_object().unwrap().len(),3);}
    assert_eq!(list.iter().find(|row|row["deviceKey"]==s.key.to_string()).unwrap()["ready"],true);
    assert_eq!(list.iter().find(|row|row["deviceKey"]==r.key.to_string()).unwrap()["ready"],true);
    assert_eq!(list.iter().find(|row|row["deviceKey"]==old.key.to_string()).unwrap()["ready"],false);
    assert_eq!(call(&router,"GET",&path,&outsider,None).await.0,StatusCode::NOT_FOUND);
    let _=reserve(&router,&s,&intent(&s,conv,"view_once",&[&r])).await;
    let (_,after,_)=call(&router,"GET",&path,&s,None).await;
    assert_eq!(after.as_array().unwrap().iter().find(|row|row["deviceKey"]==r.key.to_string()).unwrap()["ready"],false);
    let (low,high)=if a<b{(a,b)}else{(b,a)};
    sqlx::query("UPDATE friendships SET status='blocked' WHERE user_low=$1 AND user_high=$2").bind(low).bind(high).execute(&pool).await.unwrap();
    assert_eq!(call(&router,"GET",&path,&s,None).await.0,StatusCode::FORBIDDEN);
}
