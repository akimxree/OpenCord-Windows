use axum::{body::Body,http::{Request,StatusCode,header},Router};
use base64::{Engine,engine::general_purpose::STANDARD};
use http_body_util::BodyExt;
use opencord_server::{app,auth::hash_session_token,routes::message_lifecycle::{expire_batch,PLACEHOLDER},state::AppState};
use serde_json::{Value,json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Clone)]
struct TestSession { token:String,key:Uuid,device_id:Uuid,user_id:Uuid }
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
    let key=Uuid::new_v4();
    let device_id=Uuid::new_v4();
    let public=STANDARD.encode([1u8;32]);
    let identity=STANDARD.encode([2u8;32]);
    sqlx::query("INSERT INTO devices(id,user_id,device_key,name,public_key,x25519_identity_public,signed_prekey_public) VALUES($1,$2,$3,'fixture device',$4,$5,$6)")
        .bind(device_id).bind(user).bind(key).bind(&public).bind(&identity).bind(&identity).execute(pool).await.unwrap();
    sqlx::query("INSERT INTO sessions(id,user_id,token_hash,expires_at,device_id) VALUES($1,$2,$3,now()+interval '1 hour',$4)")
        .bind(Uuid::new_v4()).bind(user).bind(hash_session_token(&token)).bind(device_id).execute(pool).await.unwrap();
    TestSession{token,key,device_id,user_id:user}
}
fn binding(owner:Uuid,key:Uuid)->Value {
    json!({"user_id":owner,"device_key":key,"public_key":STANDARD.encode([1u8;32]),"identity_key_public":STANDARD.encode([2u8;32])})
}
async fn create(router:&Router,token:&TestSession,conversation:Uuid,kind:&str,cipher:&str,recipient:Uuid,recipients:&[Uuid])->(Uuid,Value) {
    let client=Uuid::new_v4();
    let mut bindings:Vec<Value>=recipients.iter().map(|&key|binding(recipient,key)).collect();
    if kind=="ttl" {bindings.push(binding(token.user_id,token.key));}
    let body=if kind=="ttl" {
        json!({"conversation_id":conversation,"client_id":client,"kind":kind,"ttl_seconds":60,"recipient_device_keys":recipients,"sender_device_keys":[token.key],"device_bindings":bindings,"payload":cipher})
    } else {
        json!({"conversation_id":conversation,"client_id":client,"kind":kind,"media_kind":"photo","recipient_device_keys":recipients,"device_bindings":bindings,"payload":cipher})
    };
    let (status,result,no_store)=call(router,"POST","/messages/lifecycle",token,Some(body.clone())).await;
    assert_eq!(status,StatusCode::CREATED,"create response did not succeed"); assert!(no_store);
    assert_eq!(result["content"],PLACEHOLDER);
    assert_eq!(result["messageLifecycle"]["kind"],kind);
    assert_eq!(result["clientId"],client.to_string());
    assert!(!result.to_string().contains(cipher));
    let id=Uuid::parse_str(result["id"].as_str().unwrap()).unwrap();
    (id,body)
}
async fn assert_erased(pool:&PgPool,id:Uuid) {
    let (gone,tombstone):(bool,bool)=sqlx::query_as("SELECT l.payload IS NULL,m.deleted_at IS NOT NULL FROM message_lifecycle l JOIN messages m ON m.id=l.message_id WHERE m.id=$1")
        .bind(id).fetch_one(pool).await.unwrap();
    assert!(gone && tombstone);
    let remaining:i64=sqlx::query_scalar("SELECT count(*) FROM message_lifecycle_devices WHERE message_id=$1").bind(id).fetch_one(pool).await.unwrap();
    assert_eq!(remaining,0);
}

// SQLx provisions a new temporary database and migrates it from scratch.
// Never point DATABASE_URL at production: this test is deliberately ignored
// in ordinary runs and must be run only against a disposable PostgreSQL admin.
#[sqlx::test(migrations="./migrations")]
#[ignore = "requires disposable, isolated PostgreSQL with CREATE DATABASE privilege"]
async fn protected_http_lifecycle(pool:PgPool) {
    let db_name:String=sqlx::query_scalar("SELECT current_database()").fetch_one(&pool).await.unwrap();
    assert!(db_name.starts_with("_sqlx_test_"),"fixture must use an SQLx-created disposable database");
    let (sender,sender_token)=user(&pool,"synthetic_sender").await;
    let (recipient,recipient_token)=user(&pool,"synthetic_recipient").await;
    let sibling=additional_session(&pool,recipient).await;
    let revoked=additional_session(&pool,recipient).await;
    let rotated=additional_session(&pool,recipient).await;
    let (_,outsider_token)=user(&pool,"synthetic_outsider").await;
    let conversation=Uuid::new_v4();
    let (low,high)=if sender<recipient {(sender,recipient)}else{(recipient,sender)};
    sqlx::query("INSERT INTO friendships(user_low,user_high,requested_by,status) VALUES($1,$2,$3,'accepted')").bind(low).bind(high).bind(sender).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO conversations(id,type) VALUES($1,'direct')").bind(conversation).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)").bind(conversation).bind(sender).bind(recipient).execute(&pool).await.unwrap();

    let state=AppState::new(pool.clone());
    let mut events=state.message_events.subscribe();
    let router=app(state.clone());
    let cipher=format!("ocp061:{}",STANDARD.encode([17u8;64]));
    let targets=[recipient_token.key,sibling.key,revoked.key,rotated.key];
    let wrong_target=json!({"conversation_id":conversation,"client_id":Uuid::new_v4(),"kind":"view_once","media_kind":"photo","recipient_device_keys":[outsider_token.key],"device_bindings":[binding(outsider_token.user_id,outsider_token.key)],"payload":cipher});
    assert_eq!(call(&router,"POST","/messages/lifecycle",&sender_token,Some(wrong_target)).await.0,StatusCode::BAD_REQUEST);
    // Client encrypts to the old roster, then a legitimate prekey identity
    // reset occurs before protected send is committed. Reject stale binding.
    let before_rotate=additional_session(&pool,recipient).await;
    let stale_client=Uuid::new_v4();
    let stale=json!({"conversation_id":conversation,"client_id":stale_client,"kind":"view_once","media_kind":"photo","recipient_device_keys":[before_rotate.key],"device_bindings":[binding(recipient,before_rotate.key)],"payload":cipher});
    sqlx::query("UPDATE devices SET x25519_identity_public=$2 WHERE id=$1").bind(before_rotate.device_id).bind(STANDARD.encode([9u8;32])).execute(&pool).await.unwrap();
    assert_eq!(call(&router,"POST","/messages/lifecycle",&sender_token,Some(stale)).await.0,StatusCode::CONFLICT);
    let stale_exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM messages WHERE sender_id=$1 AND client_id=$2)").bind(sender).bind(stale_client).fetch_one(&pool).await.unwrap();
    assert!(!stale_exists);
    let (once,retry_body)=create(&router,&sender_token,conversation,"view_once",&cipher,recipient,&targets).await;
    let (status,retried,_)=call(&router,"POST","/messages/lifecycle",&sender_token,Some(retry_body)).await;
    assert_eq!(status,StatusCode::OK); assert_eq!(retried["id"],once.to_string());
    let get_path=format!("/messages/{once}/lifecycle");
    let claim_path=format!("/messages/{once}/claim");
    for token in [&sender_token,&recipient_token,&sibling] {
        let (s,m,no_store)=call(&router,"GET",&get_path,token,None).await;
        assert_eq!(s,StatusCode::OK); assert!(m["payload"].is_null()); assert!(no_store);
        assert_eq!(m["availableOnDevice"],token.key!=sender_token.key);
    }
    assert_eq!(call(&router,"GET",&get_path,&outsider_token,None).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST",&claim_path,&outsider_token,None).await.0,StatusCode::NOT_FOUND);
    let newly_linked=additional_session(&pool,recipient).await;
    let (_,unavailable,_)=call(&router,"GET",&get_path,&newly_linked,None).await;
    assert_eq!(unavailable["availableOnDevice"],false); assert!(unavailable["payload"].is_null());
    assert_eq!(call(&router,"POST",&claim_path,&newly_linked,None).await.0,StatusCode::NOT_FOUND);
    let mut mismatched=recipient_token.clone(); mismatched.key=newly_linked.key;
    assert_eq!(call(&router,"POST",&claim_path,&mismatched,None).await.0,StatusCode::UNAUTHORIZED);
    assert_eq!(call(&router,"DELETE",&format!("/devices/{}",revoked.device_id),&recipient_token,None).await.0,StatusCode::NO_CONTENT);
    assert_eq!(call(&router,"POST",&claim_path,&revoked,None).await.0,StatusCode::UNAUTHORIZED);
    // A legitimate same-UUID key reset cannot consume an older container.
    sqlx::query("UPDATE devices SET x25519_identity_public=$2,public_key=$3 WHERE id=$1")
        .bind(rotated.device_id).bind(STANDARD.encode([9u8;32])).bind(STANDARD.encode([8u8;32])).execute(&pool).await.unwrap();
    let (_,rotated_metadata,_)=call(&router,"GET",&get_path,&rotated,None).await;
    assert_eq!(rotated_metadata["availableOnDevice"],false);
    assert_eq!(call(&router,"POST",&claim_path,&rotated,None).await.0,StatusCode::NOT_FOUND);
    let (_,unlisted_state,_)=call(&router,"POST","/messages/lifecycle/state",&newly_linked,Some(json!({"message_ids":[once]}))).await;
    assert_eq!(unlisted_state[0]["availableOnDevice"],false); assert!(unlisted_state[0]["deletedAt"].is_null());
    // Actual legacy history/preview/list/attachment endpoints cannot reveal.
    for path in [
        format!("/messages?conversation_id={conversation}"),
        format!("/messages/conversations/{conversation}"),
        "/messages/conversations".to_owned(),
        format!("/messages/conversations/{conversation}/messages/{once}"),
        format!("/attachments?message_id={once}"),
        format!("/messages/conversations/{conversation}/attachments"),
    ] {
        let (s,body,_)=call(&router,"GET",&path,&recipient_token,None).await;
        assert_eq!(s,StatusCode::OK,"{path}"); assert!(!body.to_string().contains(&cipher),"{path}");
    }
    assert_eq!(call(&router,"PUT",&format!("/messages/{once}"),&sender_token,Some(json!({"content":"ordinary-edit"}))).await.0,StatusCode::BAD_REQUEST);
    assert_eq!(call(&router,"PUT",&format!("/messages/{once}/pin"),&recipient_token,Some(json!({"pinned":true}))).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST","/messages",&recipient_token,Some(json!({"conversation_id":conversation,"content":"ordinary reply","reply_to_message_id":once}))).await.0,StatusCode::BAD_REQUEST);

    let replica_a_state=AppState::new(pool.clone());
    let replica_b_state=AppState::new(pool.clone());
    let mut replica_a_events=replica_a_state.message_events.subscribe();
    let mut replica_b_events=replica_b_state.message_events.subscribe();
    let replica_a=app(replica_a_state);
    let replica_b=app(replica_b_state);
    let (a,b,c)=tokio::join!(
        call(&replica_a,"POST",&claim_path,&sender_token,None),
        call(&router,"POST",&claim_path,&recipient_token,None),
        call(&replica_b,"POST",&claim_path,&sibling,None)
    );
    assert_eq!(a.0,StatusCode::NOT_FOUND);
    assert_eq!([b.0,c.0].iter().filter(|&&s|s==StatusCode::OK).count(),1);
    assert_eq!([b.0,c.0].iter().filter(|&&s|s==StatusCode::CONFLICT).count(),1);
    let winner=if b.0==StatusCode::OK {b}else{c};
    assert_eq!(winner.1["payload"],cipher); assert!(winner.2); assert!(winner.1["messageLifecycle"]["consumedAt"].is_string());
    assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::CONFLICT);
    assert_erased(&pool,once).await;
    // The exact broadcast broker used by WebSocket receives both tombstones,
    // with lifecycle metadata and without secret payload.
    let mut tombstone_recipients=Vec::new();
    for receiver in [&mut events,&mut replica_a_events,&mut replica_b_events] {
      while let Ok(event)=receiver.try_recv() {
        let serialized=serde_json::to_string(&event.message).unwrap();
        assert!(!serialized.contains(&cipher));
        if event.event=="message.deleted" && event.message.id==once { tombstone_recipients.push(event.recipient_id); assert!(event.message.deleted_at.is_some()); }
    }
    }
    assert_eq!(tombstone_recipients.len(),2);
    assert_eq!(winner.1["messageId"],once.to_string());
    assert_eq!(winner.1["senderId"],sender.to_string());
    assert_eq!(winner.1["conversationId"],conversation.to_string());
    assert!(winner.1["clientId"].is_string());
    // Gate stays reserved while a response is still owned by the HTTP layer.
    let pending=router.clone().oneshot(Request::builder().method("POST").uri(&claim_path).header(header::AUTHORIZATION,format!("Bearer {}",sender_token.token)).header("x-opencord-device-id",sender_token.key.to_string()).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(pending.status(),StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::TOO_MANY_REQUESTS);
    drop(pending);
    assert_eq!(call(&router,"POST",&claim_path,&recipient_token,None).await.0,StatusCode::CONFLICT);
    let (s,known,_)=call(&router,"POST","/messages/lifecycle/state",&sibling,Some(json!({"message_ids":[once]}))).await;
    assert_eq!(s,StatusCode::OK); assert!(known[0]["deletedAt"].is_string()); assert!(known[0]["messageLifecycle"]["consumedAt"].is_string());
    let (_,unseen,_)=call(&router,"POST","/messages/lifecycle/state",&outsider_token,Some(json!({"message_ids":[once]}))).await;
    assert_eq!(unseen,json!([]));

    let (ttl,_)=create(&router,&sender_token,conversation,"ttl",&cipher,recipient,&[recipient_token.key]).await;
    let ttl_path=format!("/messages/{ttl}/lifecycle");
    let (s,live,no_store)=call(&router,"GET",&ttl_path,&recipient_token,None).await;
    assert_eq!(s,StatusCode::OK); assert_eq!(live["payload"],cipher); assert!(no_store); assert_eq!(live["availableOnDevice"],true);
    let (_,new_ttl,_)=call(&router,"GET",&ttl_path,&newly_linked,None).await;
    assert_eq!(new_ttl["availableOnDevice"],false); assert!(new_ttl["payload"].is_null());
    assert_eq!(call(&router,"POST",&format!("/messages/{ttl}/claim"),&recipient_token,None).await.0,StatusCode::NOT_FOUND);
    // Move only synthetic expiry to observed server time, while keeping it
    // >= created_at (DB timestamp constraint). No sleeps or actual clock edit.
    sqlx::query("UPDATE message_lifecycle SET expires_at=clock_timestamp() WHERE message_id=$1").bind(ttl).execute(&pool).await.unwrap();
    let (_,expired,_)=call(&router,"GET",&ttl_path,&recipient_token,None).await;
    assert!(expired["payload"].is_null());
    let (_,reconnect,_)=call(&router,"POST","/messages/lifecycle/state",&recipient_token,Some(json!({"message_ids":[ttl]}))).await;
    assert!(reconnect[0]["deletedAt"].is_string());
    assert_eq!(expire_batch(&state).await.unwrap(),1); assert_erased(&pool,ttl).await;
    assert_eq!(expire_batch(&state).await.unwrap(),0);

    let (deleted,_)=create(&router,&sender_token,conversation,"view_once",&cipher,recipient,&[recipient_token.key]).await;
    assert_eq!(call(&router,"DELETE",&format!("/messages/{deleted}"),&sender_token,None).await.0,StatusCode::OK);
    assert_erased(&pool,deleted).await;
    let (cleared,_)=create(&router,&sender_token,conversation,"view_once",&cipher,recipient,&[recipient_token.key]).await;
    assert_eq!(call(&router,"POST",&format!("/messages/conversations/{conversation}/clear"),&recipient_token,Some(json!({}))).await.0,StatusCode::OK);
    assert_eq!(call(&router,"POST",&format!("/messages/{cleared}/claim"),&recipient_token,None).await.0,StatusCode::NOT_FOUND);
    assert_eq!(call(&router,"POST",&format!("/messages/conversations/{conversation}/clear-both"),&sender_token,Some(json!({"confirmBoth":true}))).await.0,StatusCode::OK);
    assert_erased(&pool,cleared).await;
    for member in [&sender_token,&recipient_token] {
        assert_eq!(call(&router,"GET",&format!("/messages/{cleared}/lifecycle"),member,None).await.0,StatusCode::NOT_FOUND);
        let (_,terminal,_)=call(&router,"POST","/messages/lifecycle/state",member,Some(json!({"message_ids":[cleared]}))).await;
        assert_eq!(terminal,json!([]));
    }
    let (_,known,_)=call(&router,"POST","/messages/lifecycle/state",&sender_token,Some(json!({"message_ids":[cleared]}))).await;
    assert_eq!(known,json!([]));
}
