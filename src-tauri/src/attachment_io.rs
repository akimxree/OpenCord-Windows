//! Bounded ordinary attachment reads, preserving the existing OCF1 format.
use futures_util::{Stream,StreamExt};
use ring::aead::{Aad,LessSafeKey,Nonce,UnboundKey,CHACHA20_POLY1305};
use zeroize::Zeroizing;
pub(crate) const MAX_DOWNLOAD_BYTES:usize=100*1024*1024;
static PREVIEWS:tokio::sync::Semaphore=tokio::sync::Semaphore::const_new(2);
static DOWNLOADS:tokio::sync::Semaphore=tokio::sync::Semaphore::const_new(1);
pub(crate) async fn preview_slot()->Result<tokio::sync::SemaphorePermit<'static>,String>{PREVIEWS.acquire().await.map_err(|_|"Attachment preview unavailable.".into())}
pub(crate) fn download_slot()->Result<tokio::sync::SemaphorePermit<'static>,String>{DOWNLOADS.try_acquire().map_err(|_|"Another attachment is downloading.".into())}
const MAGIC:&[u8;4]=b"OCF1";
const AAD:&[u8]=b"opencord-file-v1";

pub(crate) async fn bounded_stream<S,E>(mut stream:S,expected:Option<u64>,limit:usize,mut current:impl FnMut()->Result<(),String>)->Result<Zeroizing<Vec<u8>>,String>
where S:Stream<Item=Result<bytes::Bytes,E>>+Unpin {
    if expected.is_some_and(|n|n>limit as u64){return Err("Attachment exceeds download limit.".into());}
    current()?;
    let mut buffer=Zeroizing::new(Vec::new());
    while let Some(chunk)=tokio::time::timeout(std::time::Duration::from_secs(60),stream.next()).await.map_err(|_|"Attachment download stalled.")? {
        current()?;
        let chunk=chunk.map_err(|_|"Attachment download interrupted.".to_string())?;
        let next=buffer.len().checked_add(chunk.len()).ok_or("Attachment exceeds download limit.")?;
        if next>limit||expected.is_some_and(|n|next as u64>n){return Err("Attachment exceeds download limit.".into());}
        if next>buffer.capacity(){
            let capacity=next.max(buffer.capacity().saturating_mul(2)).min(limit);
            let additional=capacity-buffer.len();
            buffer.try_reserve_exact(additional).map_err(|_|"Attachment download memory unavailable.")?;
        }
        buffer.extend_from_slice(&chunk);
    }
    current()?;
    if expected.is_some_and(|n|n!=buffer.len() as u64){return Err("Attachment download length mismatch.".into());}
    Ok(buffer)
}

pub(crate) async fn bounded_response(response:reqwest::Response,limit:usize,current:impl FnMut()->Result<(),String>)->Result<Zeroizing<Vec<u8>>,String>{
    let expected=response.content_length();
    bounded_stream(response.bytes_stream(),expected,limit,current).await
}

/// Validate the complete prefix before any output is opened. Decrypt in place
/// to avoid allocating two additional file-sized copies of the ciphertext/plaintext.
pub(crate) fn decode_download(mut data:Zeroizing<Vec<u8>>,key:Option<&[u8;32]>,missing_key:&str)->Result<Zeroizing<Vec<u8>>,String>{
    if let Some(key)=key{
        if data.len()<32||!data.starts_with(MAGIC){return Err("Invalid encrypted attachment.".into());}
        let nonce:[u8;12]=data[4..16].try_into().map_err(|_|"Invalid encrypted attachment.")?;
        let aead=LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305,key).map_err(|_|"Invalid attachment key.")?);
        let len=aead.open_within(Nonce::assume_unique_for_key(nonce),Aad::from(AAD),data.as_mut_slice(),16..)
            .map_err(|_|"Attachment authentication failed.")?.len();
        use zeroize::Zeroize;data[len..].zeroize();data.truncate(len);
    }else if data.starts_with(MAGIC){return Err(missing_key.to_string());}
    Ok(data)
}

#[cfg(not(target_os="android"))]
pub(crate) struct PendingDestination { temporary:std::path::PathBuf, destination:std::path::PathBuf }
#[cfg(not(target_os="android"))]
impl PendingDestination {
    pub(crate) async fn prepare(destination:&std::path::Path,bytes:&[u8])->Result<Self,String>{
        use tokio::io::AsyncWriteExt;
        let parent=destination.parent().ok_or("Attachment destination unavailable.")?;
        let temporary=parent.join(format!(".opencord-download-{}.part",uuid::Uuid::new_v4()));
        let mut file=tokio::fs::OpenOptions::new().create_new(true).write(true).open(&temporary).await.map_err(|_|"Attachment destination unavailable.")?;
        let pending=Self{temporary,destination:destination.to_owned()};
        file.write_all(bytes).await.map_err(|_|"Unable to save attachment.")?;
        file.sync_all().await.map_err(|_|"Unable to save attachment.")?;drop(file);Ok(pending)
    }
    pub(crate) async fn commit(self)->Result<(),String>{
        tokio::fs::rename(&self.temporary,&self.destination).await.map_err(|_|"Unable to save attachment.".into())
    }
}
#[cfg(not(target_os="android"))]
impl Drop for PendingDestination {fn drop(&mut self){let _=std::fs::remove_file(&self.temporary);}}

pub(crate) fn encode_upload(mut data:Zeroizing<Vec<u8>>)->Result<(Vec<u8>,[u8;32]),String>{
    use ring::{aead::{Aad,LessSafeKey,Nonce,UnboundKey,CHACHA20_POLY1305},rand::{SystemRandom,SecureRandom}};
    let mut key=[0u8;32];let mut nonce=[0u8;12];let rng=SystemRandom::new();
    rng.fill(&mut key).map_err(|_|"Unable to create attachment key.")?;rng.fill(&mut nonce).map_err(|_|"Unable to create attachment nonce.")?;
    let original=data.len();data.try_reserve_exact(32).map_err(|_|"Attachment encryption memory unavailable.")?;
    data.resize(original+16,0);data.copy_within(0..original,16);data[..4].copy_from_slice(b"OCF1");data[4..16].copy_from_slice(&nonce);
    let aead=LessSafeKey::new(UnboundKey::new(&CHACHA20_POLY1305,&key).map_err(|_|"Invalid attachment key.")?);
    let tag=aead.seal_in_place_separate_tag(Nonce::assume_unique_for_key(nonce),Aad::from(b"opencord-file-v1"),&mut data[16..]).map_err(|_|"Unable to encrypt attachment.")?;
    data.extend_from_slice(tag.as_ref());Ok((std::mem::take(&mut *data),key))
}

// One progress update per integer percent, rather than one event per chunk.
pub(crate) fn upload_step(total:usize,offset:usize,previous:u8)->Option<(usize,Option<u8>)>{
    if offset>=total{return None;}
    let end=offset.saturating_add(64*1024).min(total);
    let next=(((end as u64*100)/(total as u64)) as u8).min(99);
    Some((end,if next!=previous{Some(next)}else{None}))
}
#[cfg(test)]
mod tests{
    use super::*;
    fn stream(parts:&[&[u8]])->impl Stream<Item=Result<bytes::Bytes,()>>+Unpin+'static{
        futures_util::stream::iter(parts.iter().map(|p|Ok(bytes::Bytes::copy_from_slice(p))).collect::<Vec<_>>())
    }
    #[test]
    fn concurrent_ordinary_download_buffers_have_fixed_slots(){let a=PREVIEWS.try_acquire().unwrap();let b=PREVIEWS.try_acquire().unwrap();assert!(PREVIEWS.try_acquire().is_err());drop(a);drop(b);let d=download_slot().unwrap();assert!(download_slot().is_err());drop(d);assert!(download_slot().is_ok());}
    #[test]
    fn upload_progress_is_bounded_and_exact(){
        let mut offset=0;let mut previous=0;let mut events=0;
        while let Some((end,progress))=upload_step(MAX_DOWNLOAD_BYTES,offset,previous){offset=end;if let Some(p)=progress{assert!(p>previous);previous=p;events+=1;}}
        assert_eq!(offset,MAX_DOWNLOAD_BYTES);assert_eq!(previous,99);assert!(events<=99); // server acknowledgement emits 100 once
    }
    #[tokio::test]
    async fn split_prefix_is_rejected_before_output_and_legacy_short_bytes_preserved(){
        for cut in 1..4{
            let data=bounded_stream(stream(&[&MAGIC[..cut],&MAGIC[cut..],b"opaque"]),None,32,||Ok(())).await.unwrap();
            assert!(decode_download(data,None,"missing").is_err());
        }
        let plain=bounded_stream(stream(&[b"OC",b"normal"]),Some(8),32,||Ok(())).await.unwrap();
        assert_eq!(&*decode_download(plain,None,"missing").unwrap(),b"OCnormal");
    }
    #[tokio::test]
    async fn actual_loopback_http_chunked_response_classifies_complete_prefix(){
        use tokio::io::{AsyncReadExt,AsyncWriteExt};
        let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr=listener.local_addr().unwrap();
        let peer=tokio::spawn(async move{
            let (mut socket,_)=listener.accept().await.unwrap();
            let mut request=[0u8;1024];let _=socket.read(&mut request).await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n2\r\nOC\r\n").await.unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            socket.write_all(b"2\r\nF1\r\n6\r\nopaque\r\n0\r\n\r\n").await.unwrap();
        });
        let response=reqwest::Client::builder().no_proxy().build().unwrap().get(format!("http://{addr}/fixture")).send().await.unwrap();
        let bytes=bounded_response(response,32,||Ok(())).await.unwrap();
        assert_eq!(&*bytes,b"OCF1opaque");assert!(decode_download(bytes,None,"missing").is_err());peer.await.unwrap();
    }
    #[tokio::test]
    async fn unknown_length_capped_and_account_checked_during_stream(){
        assert!(bounded_stream(stream(&[b"1234"]),Some(5),4,||Ok(())).await.is_err());
        assert!(bounded_stream(stream(&[b"123",b"45"]),None,4,||Ok(())).await.is_err());
        assert!(bounded_stream(stream(&[b"123"]),Some(4),4,||Ok(())).await.is_err());
        let mut checks=0;assert!(bounded_stream(stream(&[b"a",b"b"]),None,4,||{checks+=1;if checks==3{Err("account changed".into())}else{Ok(())}}).await.is_err());
    }
    #[test]
    fn in_place_upload_matches_existing_decoder(){let plain=b"synthetic upload";let (wire,key)=encode_upload(Zeroizing::new(plain.to_vec())).unwrap();assert_eq!(super::super::decrypt_attachment_bytes(&key,&wire).unwrap(),plain);}
    #[test]
    fn in_place_decode_matches_existing_ciphertext_and_refuses_tampering(){
        let plain=b"ordinary synthetic attachment";
        let (wire,key)=super::super::encrypt_attachment_bytes(plain).unwrap();
        let data=decode_download(Zeroizing::new(wire.clone()),Some(&key),"missing").unwrap();assert_eq!(&*data,plain);
        let mut bad=wire;*bad.last_mut().unwrap()^=1;assert!(decode_download(Zeroizing::new(bad),Some(&key),"missing").is_err());
    }
    #[cfg(not(target_os="android"))]
    #[tokio::test]
    async fn uncommitted_destination_preserves_existing_file_and_commit_replaces_only_after_validation(){
        let dir=std::env::temp_dir().join(format!("oc-download-test-{}",uuid::Uuid::new_v4()));tokio::fs::create_dir(&dir).await.unwrap();
        let path=dir.join("fixture.txt");tokio::fs::write(&path,b"old").await.unwrap();
        let stage=PendingDestination::prepare(&path,b"new").await.unwrap();assert_eq!(tokio::fs::read(&path).await.unwrap(),b"old");drop(stage);
        assert_eq!(tokio::fs::read(&path).await.unwrap(),b"old");
        PendingDestination::prepare(&path,b"new").await.unwrap().commit().await.unwrap();assert_eq!(tokio::fs::read(&path).await.unwrap(),b"new");
        std::fs::remove_file(path).unwrap();std::fs::remove_dir(dir).unwrap();
    }
}
