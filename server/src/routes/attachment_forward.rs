//! Atomic ordinary encrypted attachment forwarding. The server verifies source and destination
//! authorization, but never sees plaintext or the optional author display name.
use axum::{body::Body,extract::State,http::{HeaderMap,StatusCode},Json};
use futures_util::StreamExt;
use serde::Deserialize;
use sha2::{Digest,Sha256};
use sqlx::Row;
use tokio::{fs,io::AsyncWriteExt};
use uuid::Uuid;
use crate::{error::AppError,routes::{attachments::{AttachmentDto,UploadResponse},messages::{authenticated_session,lock_live_session,fetch_message}},state::{AppState,MessageEvent}};
const MAX_METADATA:usize=256*1024;
const MAX_CIPHERTEXT:usize=100*1024*1024;
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct ForwardMetadata { conversation_id:Uuid,client_id:Uuid,attachment_id:Uuid,source_conversation_id:Uuid,source_message_id:Uuid,source_attachment_id:Uuid,source_revision:String,content:String }
fn valid_metadata(m:&ForwardMetadata)->bool {m.conversation_id!=m.source_conversation_id&&m.attachment_id!=m.source_attachment_id&&m.source_revision.len()==64&&m.source_revision.bytes().all(|b|b.is_ascii_hexdigit())&&m.content.chars().count()<=10_000&&["OCE2E1:","OCMDE1:","OCMDE2:"].iter().any(|prefix|m.content.starts_with(prefix))}
// Unique private storage key, independent of the client-supplied attachment UUID. Never overwrite
// a committed file. Drop cleans incomplete/noncommitted uploads; after an ambiguous commit error
// preserve the file rather than risk deleting data that PostgreSQL actually committed.
struct PendingFile { path:std::path::PathBuf, keep:bool }
impl Drop for PendingFile {fn drop(&mut self){if !self.keep{let _=std::fs::remove_file(&self.path);}}}
async fn response(state:&AppState,message_id:Uuid,attachment_id:Uuid,client_id:Uuid)->Result<UploadResponse,AppError>{
 let mut message=fetch_message(&state.db,message_id).await?;message.client_id=Some(client_id);
 let row=sqlx::query("SELECT id,message_id,original_filename,mime_type,size_bytes,created_at FROM attachments WHERE id=$1 AND message_id=$2").bind(attachment_id).bind(message_id).fetch_optional(&state.db).await.map_err(|_|AppError::Internal)?.ok_or(AppError::Conflict)?;
 Ok(UploadResponse{message,attachment:AttachmentDto{id:row.get("id"),message_id:row.get("message_id"),original_filename:row.get("original_filename"),mime_type:row.get("mime_type"),size_bytes:row.get("size_bytes"),created_at:row.get("created_at")}})
}
// Reject an unauthorized source or destination after the bounded metadata,
// before allocating a disk file or reading its payload. Exact committed retries
// can remain available after source clear/delete, so admit only an existing
// binding for this sender/client ID as an alternative to a currently visible source.
// This is an optimization only: the transaction below repeats full authorization,
// exact revision and request digest checks after the stream is complete.
async fn preflight(state:&AppState,user:Uuid,m:&ForwardMetadata)->Result<(),AppError>{
 let allowed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM conversations c JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$1 WHERE c.id=$2 AND c.type='direct') AND (EXISTS(SELECT 1 FROM messages src JOIN conversations c ON c.id=src.conversation_id AND c.type='direct' JOIN conversation_members cm ON cm.conversation_id=src.conversation_id AND cm.user_id=$1 JOIN attachments a ON a.message_id=src.id WHERE src.id=$3 AND src.conversation_id=$4 AND a.id=$5 AND src.deleted_at IS NULL AND (cm.cleared_at IS NULL OR src.created_at>cm.cleared_at) AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=src.id) AND a.original_filename='encrypted-file' AND a.mime_type='application/octet-stream') OR EXISTS(SELECT 1 FROM messages committed JOIN attachment_forward_bindings b ON b.message_id=committed.id WHERE committed.sender_id=$1 AND committed.client_id=$6))")
    .bind(user).bind(m.conversation_id).bind(m.source_message_id).bind(m.source_conversation_id).bind(m.source_attachment_id).bind(m.client_id).fetch_one(&state.db).await.map_err(|_|AppError::Internal)?;
 if allowed{Ok(())}else{Err(AppError::NotFound)}
}
pub async fn forward(State(state):State<AppState>,headers:HeaderMap,body:Body)->Result<(StatusCode,Json<UploadResponse>),AppError>{
 let (user,session)=authenticated_session(&state,&headers).await?;
 if !state.upload_limiter.try_acquire(&user.to_string()){return Err(AppError::TooManyRequests);}
 let _permit=state.forward_io.clone().try_acquire_owned().map_err(|_|AppError::TooManyRequests)?;
 if headers.get(axum::http::header::CONTENT_LENGTH).and_then(|v|v.to_str().ok()).and_then(|v|v.parse::<usize>().ok()).is_some_and(|len|len>4+MAX_METADATA+MAX_CIPHERTEXT){return Err(AppError::PayloadTooLarge);}
 let storage_key=Uuid::new_v4().to_string();let path=state.storage_dir.join(&storage_key);
 let mut pending=PendingFile{path,keep:true};let mut file=None;
 let mut stream=body.into_data_stream();let mut metadata_bytes=Vec::new();let mut metadata_len=None;let mut metadata=None;let mut total=0usize;let mut head=Vec::with_capacity(4);let mut digest=Sha256::new();
 let start=tokio::time::Instant::now();let metadata_deadline=start+std::time::Duration::from_secs(15);let deadline=start+std::time::Duration::from_secs(180);
 loop {let read_deadline=if metadata.is_none(){metadata_deadline}else{deadline};let Some(chunk)=tokio::time::timeout_at(read_deadline,stream.next()).await.map_err(|_|AppError::BadRequest)? else{break;};let chunk=chunk.map_err(|_|AppError::BadRequest)?;digest.update(&chunk);let mut pos=0;
  if metadata_len.is_none(){let take=(4-metadata_bytes.len()).min(chunk.len());metadata_bytes.extend_from_slice(&chunk[..take]);pos+=take;if metadata_bytes.len()==4{let n=u32::from_be_bytes(metadata_bytes[..4].try_into().unwrap())as usize;if n==0||n>MAX_METADATA{return Err(AppError::BadRequest);}metadata_len=Some(n+4);}else{continue;}}
  let len=metadata_len.unwrap();if metadata_bytes.len()<len{let take=(len-metadata_bytes.len()).min(chunk.len()-pos);metadata_bytes.extend_from_slice(&chunk[pos..pos+take]);pos+=take;}
  if metadata.is_none()&&metadata_bytes.len()==len{let m:ForwardMetadata=serde_json::from_slice(&metadata_bytes[4..]).map_err(|_|AppError::BadRequest)?;if !valid_metadata(&m){return Err(AppError::BadRequest);}tokio::time::timeout_at(metadata_deadline,preflight(&state,user,&m)).await.map_err(|_|AppError::BadRequest)??;
   fs::create_dir_all(&state.storage_dir).await.map_err(|_|AppError::Internal)?;file=Some(fs::OpenOptions::new().create_new(true).write(true).open(&pending.path).await.map_err(|_|AppError::Internal)?);pending.keep=false;metadata=Some(m);}
  if pos<chunk.len(){let bytes=&chunk[pos..];total=total.checked_add(bytes.len()).ok_or(AppError::PayloadTooLarge)?;if total>MAX_CIPHERTEXT{return Err(AppError::PayloadTooLarge);}let n=(4-head.len()).min(bytes.len());head.extend_from_slice(&bytes[..n]);file.as_mut().ok_or(AppError::BadRequest)?.write_all(bytes).await.map_err(|_|AppError::Internal)?;}
 }
 if metadata_len!=Some(metadata_bytes.len())||total<32||head!=b"OCF1"{return Err(AppError::BadRequest);}
 let m=metadata.ok_or(AppError::BadRequest)?;let mut file=file.ok_or(AppError::BadRequest)?;
 let request_hash=hex::encode(digest.finalize());file.sync_all().await.map_err(|_|AppError::Internal)?;drop(file);
 let mut tx=state.db.begin().await.map_err(|_|AppError::Internal)?;
 // Same deterministic order as any other transaction touching both conversations.
 let rows=sqlx::query_scalar::<_,Uuid>("SELECT id FROM conversations WHERE id=ANY($1) AND type='direct' ORDER BY id FOR UPDATE").bind(vec![m.source_conversation_id,m.conversation_id]).fetch_all(&mut *tx).await.map_err(|_|AppError::Internal)?;if !rows.contains(&m.conversation_id){return Err(AppError::NotFound);}
 let member:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2)").bind(m.conversation_id).bind(user).fetch_one(&mut *tx).await.map_err(|_|AppError::Internal)?;if !member{return Err(AppError::NotFound);}
 lock_live_session(&mut tx,user,session).await?;
 let lock_key=format!("message-send:{user}:{}",m.client_id);sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(lock_key).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 if let Some(row)=sqlx::query("SELECT m.id,m.conversation_id,m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) AS visible,b.request_sha256,a.id AS attachment_id FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 LEFT JOIN attachment_forward_bindings b ON b.message_id=m.id LEFT JOIN attachments a ON a.message_id=m.id WHERE m.sender_id=$1 AND m.client_id=$2").bind(user).bind(m.client_id).fetch_optional(&mut *tx).await.map_err(|_|AppError::Internal)?{
  let bound:Option<String>=row.get("request_sha256");let attachment:Option<Uuid>=row.get("attachment_id");let id:Uuid=row.get("id");
  if row.get::<Uuid,_>("conversation_id")!=m.conversation_id||!row.get::<bool,_>("visible")||bound.as_deref()!=Some(request_hash.as_str())||attachment!=Some(m.attachment_id){return Err(AppError::Conflict);}
  tx.rollback().await.map_err(|_|AppError::Internal)?;return Ok((StatusCode::OK,Json(response(&state,id,m.attachment_id,m.client_id).await?)));
 }
 if rows.len()!=2{return Err(AppError::NotFound);}
 let source=sqlx::query("SELECT m.content FROM messages m JOIN attachments a ON a.message_id=m.id JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1 WHERE m.id=$2 AND m.conversation_id=$3 AND a.id=$4 AND m.deleted_at IS NULL AND (cm.cleared_at IS NULL OR m.created_at>cm.cleared_at) AND NOT EXISTS(SELECT 1 FROM message_lifecycle l WHERE l.message_id=m.id) AND a.original_filename='encrypted-file' AND a.mime_type='application/octet-stream' FOR UPDATE OF m,a,cm").bind(user).bind(m.source_message_id).bind(m.source_conversation_id).bind(m.source_attachment_id).fetch_optional(&mut *tx).await.map_err(|_|AppError::Internal)?.ok_or(AppError::NotFound)?;
 let source_wire:String=source.get("content");if !["OCE2E1:","OCMDE1:","OCMDE2:"].iter().any(|p|source_wire.starts_with(p))||hex::encode(Sha256::digest(source_wire.as_bytes()))!=m.source_revision{return Err(AppError::Conflict);}
 let accepted:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM conversation_members self_member JOIN conversation_members other ON other.conversation_id=self_member.conversation_id AND other.user_id<>$1 JOIN friendships f ON f.user_low=LEAST($1,other.user_id) AND f.user_high=GREATEST($1,other.user_id) WHERE self_member.user_id=$1 AND self_member.conversation_id=$2 AND f.status='accepted')").bind(user).bind(m.conversation_id).fetch_one(&mut *tx).await.map_err(|_|AppError::Internal)?;if !accepted{return Err(AppError::Forbidden);}
 let duplicate:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM attachments WHERE id=$1)").bind(m.attachment_id).fetch_one(&mut *tx).await.map_err(|_|AppError::Internal)?;if duplicate{return Err(AppError::Conflict);}
 let id=Uuid::new_v4();sqlx::query("INSERT INTO messages(id,conversation_id,sender_id,content,client_id,created_at) VALUES($1,$2,$3,$4,$5,clock_timestamp())").bind(id).bind(m.conversation_id).bind(user).bind(&m.content).bind(m.client_id).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 sqlx::query("INSERT INTO attachments(id,message_id,original_filename,storage_key,mime_type,size_bytes) VALUES($1,$2,'encrypted-file',$3,'application/octet-stream',$4)").bind(m.attachment_id).bind(id).bind(storage_key).bind(total as i64).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 sqlx::query("INSERT INTO attachment_forward_bindings(message_id,request_sha256) VALUES($1,$2)").bind(id).bind(request_hash).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 sqlx::query("UPDATE conversation_members SET hidden_at=NULL WHERE conversation_id=$1 AND hidden_at IS NOT NULL").bind(m.conversation_id).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 sqlx::query("UPDATE conversations SET updated_at=now() WHERE id=$1").bind(m.conversation_id).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;
 let members=sqlx::query_scalar::<_,Uuid>("SELECT user_id FROM conversation_members WHERE conversation_id=$1").bind(m.conversation_id).fetch_all(&mut *tx).await.map_err(|_|AppError::Internal)?;
 for recipient in members.iter().filter(|&&id|id!=user){sqlx::query("INSERT INTO message_receipts(message_id,recipient_id) VALUES($1,$2) ON CONFLICT DO NOTHING").bind(id).bind(recipient).execute(&mut *tx).await.map_err(|_|AppError::Internal)?;}
 pending.keep=true;tx.commit().await.map_err(|_|AppError::Internal)?;
 let result=response(&state,id,m.attachment_id,m.client_id).await?;
 for recipient in members {let active=state.has_active_dialog(recipient,m.conversation_id).await;let _=state.message_events.send(MessageEvent{recipient_id:recipient,conversation_id:m.conversation_id,message:result.message.clone(),event:"message.created",notify:!active&&recipient!=user});}
 Ok((StatusCode::CREATED,Json(result)))
}
