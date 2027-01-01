// Real loopback DataChannels with synthetic host ledger adapter. Native Rust
// tests exercise the encrypted host ledger and persisted tombstone separately.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns']});
let count=0;const pass=(ok,label)=>{assert.ok(ok,label);count++;console.log('PASS '+label);};
async function client(id){
 const context=await browser.newContext(),page=await context.newPage();
 await page.route('**/p2p-ttl-fixture.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>TTL fixture</title>'}));
 await page.goto(new URL('/p2p-ttl-fixture.html',url).href);
 await page.evaluate(async(id)=>{
  const protocol=await import('/src/features/p2p/protocol.ts');const {P2PSession}=await import('/src/features/p2p/session.ts');
  const {bytesToB64,b64ToBytes,utf8}=await import('/src/features/p2p/crypto.ts');
  P2PSession.prototype.newPc=()=>new RTCPeerConnection({iceServers:[]});
  const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
  const identity={pub:bytesToB64(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))),backend:'webcrypto',
   sign:async p=>bytesToB64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,utf8(p)))),
   verify:async(pub,p,sig)=>{try{return await crypto.subtle.verify('Ed25519',await crypto.subtle.importKey('raw',b64ToBytes(pub),{name:'Ed25519'},false,['verify']),b64ToBytes(sig),utf8(p));}catch{return false;}}};
  const q={protocol,P2PSession,identity,account:{id,username:id,displayName:id},records:[],messages:[],rosters:[],session:null,
   ledger:new Map(),gate:null,arrived:0,fail:false,sent:null};
  const purge=()=>{for(const r of q.ledger.values())if(r.expiresAt<=Date.now())r.entry=null;};
  q.media=[];q.removals=[];q.claimGate=null;q.readGate=null;q.failFinishOnce=false;q.rows=new Map();q.streams=new Map();q.reads=[];q.commands=[];
  q.events={onRecordedMedia:e=>q.media.push(e),onRecordedMediaExpired:(ids,reason)=>{q.removals.push({ids,reason});q.media=q.media.filter(e=>!ids.includes(e.id));},onRecordedNative:async(cmd,a)=>{
    q.commands.push(cmd);const rows=q.rows,streams=q.streams;const record=q.records.at(-1);
    if(cmd==='p2p_media_list')return [...rows.values()].filter(r=>r.entry?.roomId===a.roomId).map(r=>({entry:r.entry,recipients:r.recipients,claimedAccounts:r.claims}));
    if(cmd==='p2p_media_begin'){const r=a.request; if(!protocol.validRecordedRequest(r)||!(await identity.verify(r.senderPub,protocol.recordedRequestPayload(r),r.signature)))throw Error('signature');const old=rows.get(r.clientId);if(old&&JSON.stringify(old.r)!==JSON.stringify(r))throw Error('id conflict');if(old?.entry)return {uploadId:null,offer:{entry:old.entry,recipients:old.recipients,claimedAccounts:old.claims},chunkBytes:protocol.RECORDED_CHUNK_BYTES};const uploadId=crypto.randomUUID();rows.set(r.clientId,{r,name:a.senderName,uploadId,parts:[],claims:[]});return{uploadId,offer:null,chunkBytes:protocol.RECORDED_CHUNK_BYTES};}
    if(cmd==='p2p_media_append'){const r=rows.get(a.mediaId);if(!r||r.uploadId!==a.uploadId||a.senderPub!==r.r.senderPub||a.index!==r.parts.length)throw Error('bad append');r.parts.push(b64ToBytes(a.data));return;}
    if(cmd==='p2p_media_finish'){const r=rows.get(a.mediaId);if(!r||r.uploadId!==a.uploadId)throw Error('bad finish');const b=new Blob(r.parts);const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');if(b.size!==r.r.size||digest!==r.r.sha256)throw Error('digest');const ts=Date.now(),e={id:r.r.clientId,roomId:r.r.roomId,from:r.r.senderPub,senderAccountId:r.r.senderAccountId,name:r.name,kind:r.r.kind,mime:r.r.mime,size:r.r.size,durationMs:r.r.durationMs,viewOnce:r.r.viewOnce,ts,expiresAt:r.r.viewOnce?ts+86400000:253402300799999,hostProof:'',sha256:r.r.sha256,...(r.r.forwarded?{forwarded:r.r.forwarded}:{})};e.hostProof=await identity.sign(protocol.recordedOfferPayload(e));r.entry=e;r.recipients=record.hostState.memberAccounts.map(([pubKey,accountId])=>({pubKey,accountId}));if(q.failFinishOnce){q.failFinishOnce=false;throw Error('simulated lost acknowledgement after durable commit');}return {entry:e,recipients:r.recipients,claimedAccounts:r.claims};}
    if(cmd==='p2p_media_claim'){const c=a.claim,r=rows.get(c.mediaId);if(!r?.entry||!r.recipients.some(p=>p.pubKey===c.recipientPub&&p.accountId===c.recipientAccountId)||r.claims.includes(c.recipientAccountId)||!await identity.verify(c.recipientPub,protocol.recordedClaimPayload(c),c.signature))throw Error('bad claim');if(r.entry.viewOnce)r.claims.push(c.recipientAccountId);const streamId=crypto.randomUUID();streams.set(streamId,{r,account:c.recipientAccountId,index:0});if(q.claimGate)await q.claimGate.promise;return {streamId,entry:r.entry,consumed:r.entry.viewOnce,chunkBytes:protocol.RECORDED_CHUNK_BYTES};}
    if(cmd==='p2p_media_read'){const st=streams.get(a.streamId);if(!st||st.index!==a.index||st.r.entry.viewOnce&&!st.r.claims.includes(st.account))throw Error('not claimed');q.reads.push({account:st.account,index:a.index,claimed:st.r.claims.includes(st.account)});if(q.readGate)await q.readGate.promise;return bytesToB64(st.r.parts[st.index++]);}
    if(cmd==='p2p_media_cancel_stream'){streams.delete(a.streamId);return;}
    if(cmd==='p2p_media_abort'){rows.delete(a.mediaId);return;}
    throw Error('unsupported');},onStatus:()=>{},onMessage:e=>{if(!q.messages.some(m=>m.id===e.id))q.messages.push(structuredClone(e));},onExpired:ids=>q.messages=q.messages.filter(m=>!ids.includes(m.id)),
   onRoster:m=>q.rosters.push(m),onFile:()=>{},onSignal:()=>{},onKicked:()=>{},onError:()=>{},
   onPersist:async r=>{q.records.push(structuredClone(r));},onScheduledLoad:async()=>[],
   onTtlLoad:async room=>{purge();return [...q.ledger.values()].filter(r=>r.roomId===room&&r.entry).map(r=>structuredClone(r.entry));},
   onTtlAccept:async(r,name)=>{
    q.arrived++;if(q.gate)await q.gate.promise;if(q.fail)throw new Error('fixture storage unavailable');purge();
    if(!protocol.validTtlRequest(r)||!(await identity.verify(r.senderPub,protocol.ttlRequestPayload(r),r.signature)))throw new Error('bad signature');
    const hash=bytesToB64(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8(protocol.ttlRequestPayload(r)))));
    const old=q.ledger.get(r.clientId);
    if(old){if(old.hash!==hash||!old.entry)throw new Error('expired/conflict');return{entry:structuredClone(old.entry),fresh:false};}
    const now=Date.now();const entry={id:'ttl:'+r.clientId,from:r.senderPub,name,ts:now,text:r.text,expiresAt:now+r.ttlSeconds*1000,
      ttlSeconds:r.ttlSeconds,senderAccountId:r.senderAccountId,ttlHostProof:''};
    entry.ttlHostProof=await identity.sign(protocol.ttlEntryPayload(r.roomId,entry));
    q.ledger.set(r.clientId,{roomId:r.roomId,hash,expiresAt:entry.expiresAt,entry:structuredClone(entry)});return{entry,fresh:true};
   }};
  window.qa=q;
 },id);return {context,page,id};
}
const ev=(c,f,a)=>c.page.evaluate(f,a);
const saved=c=>ev(c,()=>window.qa.records.at(-1));
async function join(host,guest,invite,restore){
 const offer=await ev(guest,async({invite,restore})=>{const q=window.qa;const r=restore?await q.P2PSession.restore(q.identity,q.account,restore,q.events):await q.P2PSession.guest(q.identity,q.account,invite,q.events);q.session=r.session;return r.offerCode;},{invite,restore});
 const answer=await ev(host,({offer,id,reconnect})=>window.qa.session.acceptOfferCode(offer,id,reconnect),{offer,id:guest.id,reconnect:!!restore});
 await ev(guest,({answer,host})=>window.qa.session.completeJoin(answer,host),{answer,host:host.id});
 await guest.page.waitForFunction(()=>window.qa.session.isConnected()&&window.qa.records.at(-1)?.hostAccountVerified===true,null,{timeout:20000});
}
try{
 const host=await client('owner'),guest=await client('guest'),observer=await client('observer');
 const invite=await ev(host,async()=>{const q=window.qa;const r=await q.P2PSession.host(q.identity,q.account,'Media test',5,q.events);q.session=r.session;return r.inviteCode;});
 await join(host,guest,invite);await join(host,observer,invite);await new Promise(r=>setTimeout(r,500));
 const size=2*1024*1024+777;
 await ev(guest,async size=>{const q=window.qa,b=new Uint8Array(size);b.set([0x1a,0x45,0xdf,0xa3]);b[b.length-1]=42;q.sent='pending';q.session.sendRecordedMedia(new Blob([b],{type:'audio/webm'}),'audio',600000,true).then(()=>q.sent='confirmed',e=>q.sent=String(e));},size);
 await guest.page.waitForFunction(()=>window.qa.sent!=='pending',null,{timeout:90000});pass(await ev(guest,()=>window.qa.sent)==='confirmed','2MiB+ dedicated voice recording confirmed by host');
 await observer.page.waitForFunction(()=>window.qa.media.length===1,null,{timeout:15000});const id=await ev(observer,()=>window.qa.media[0].id);
 pass(await ev(host,()=>window.qa.reads.length===0),'no media bytes before explicit claim');
 const data=await ev(observer,async id=>{const b=await window.qa.session.openRecordedMedia(id);return [b.size,b.type,new Uint8Array(await b.arrayBuffer()).at(-1)];},id);
 pass(data[0]===size&&data[1]==='audio/webm'&&data[2]===42,'targeted open reconstructs exact media');
 pass(await ev(host,()=>window.qa.reads.every(r=>r.account==='observer'&&r.claimed)),'host consumed account claim before first targeted byte');
 pass(await ev(observer,async id=>{try{await window.qa.session.openRecordedMedia(id);return false;}catch{return true;}},id),'second claim rejected');
 pass(await ev(guest,async ({id,size})=>(await window.qa.session.openRecordedMedia(id)).size===size,{id,size}),'other recipient independent claim');

 await new Promise(r=>setTimeout(r,500));
 await ev(host,async()=>{const q=window.qa,b=new Uint8Array(2*1024*1024+15);b.set([0,0,0,16,102,116,121,112]);await q.session.sendRecordedMedia(new Blob([b],{type:'video/mp4'}),'video',90000,false);});
 await observer.page.waitForFunction(()=>window.qa.media.some(e=>e.kind==='video'),null,{timeout:15000});const normal=await ev(observer,()=>window.qa.media.find(e=>e.kind==='video').id);
 const ordinary=await ev(observer,async id=>{const a=await window.qa.session.openRecordedMedia(id),b=await window.qa.session.openRecordedMedia(id);return a.size===b.size&&a.type==='video/mp4';},normal);
 pass(ordinary,'ordinary video may open twice without consuming account claim');
 pass(await ev(host,()=>window.qa.reads.some(r=>r.account==='observer'&&!r.claimed)),'ordinary video also uses dedicated targeted reads');
 pass(await ev(observer,async()=>{try{await window.qa.session.sendRecordedMedia(new Blob([new Uint8Array(1)],{type:'video/mp4'}),'video',90001,false);return false;}catch{return true;}}),'recorded video duration limit enforced before upload');

 for(const mime of ['image/png','image/jpeg','image/webp']){
   await ev(host,async mime=>{const q=window.qa,c=document.createElement('canvas');c.width=12;c.height=9;const ctx=c.getContext('2d');ctx.fillStyle='#13579b';ctx.fillRect(0,0,12,9);const blob=await new Promise(r=>c.toBlob(r,mime,0.8));if(blob.type!==mime)throw Error('encoder mismatched');await q.session.sendRecordedMedia(blob,'photo',0,true);},mime);
   await observer.page.waitForFunction(mime=>window.qa.media.some(e=>e.kind==='photo'&&e.mime===mime),mime,{timeout:15000});const photo=await ev(observer,mime=>window.qa.media.find(e=>e.kind==='photo'&&e.mime===mime).id,mime);
   const dims=await ev(observer,async id=>{const b=await window.qa.session.openRecordedMedia(id),bitmap=await createImageBitmap(b);try{return [bitmap.width,bitmap.height,b.type];}finally{bitmap.close();}},photo);
   pass(dims[0]===12&&dims[1]===9&&dims[2]===mime,'one-view '+mime+' targeted decode');
   pass(await ev(observer,async id=>{try{await window.qa.session.openRecordedMedia(id);return false;}catch{return true;}},photo),'one-view '+mime+' repeated claim denied');
 }
 pass(await ev(host,async()=>{const q=window.qa,c=document.createElement('canvas');c.width=4097;c.height=1;const b=await new Promise(r=>c.toBlob(r,'image/png'));try{await q.session.sendRecordedMedia(b,'photo',0,true);return false;}catch{return true;}}),'photo decoded dimensions rejected before upload');
 pass(await ev(host,async()=>{const q=window.qa,c=document.createElement('canvas');c.width=2;c.height=2;const b=await new Promise(r=>c.toBlob(r,'image/png'));try{await q.session.sendRecordedMedia(b,'photo',0,false);return false;}catch{return true;}}),'ordinary photo cannot enter protected transport');
 pass(await ev(host,async()=>{const q=window.qa;try{await q.session.sendRecordedMedia(new Blob(['<svg/>'],{type:'image/svg+xml'}),'photo',0,true);return false;}catch{return true;}}),'non-allowlisted photo denied');

 // Cancel after durable one-view claim but before any byte; simulated hide
 // event exercises native UI's cancellation entry point without physical data.
 await ev(host,async()=>{const q=window.qa,b=new Uint8Array(256*1024);b.set([0x1a,0x45,0xdf,0xa3]);await q.session.sendRecordedMedia(new Blob([b],{type:'audio/webm'}),'audio',1000,true);});
 await observer.page.waitForFunction(()=>window.qa.media.some(e=>e.kind==='audio'&&e.durationMs===1000),null,{timeout:15000});const cancelled=await ev(observer,()=>window.qa.media.find(e=>e.kind==='audio'&&e.durationMs===1000).id);
 const countBefore=await ev(host,()=>window.qa.reads.length);
 await ev(host,()=>{const q=window.qa;let resolve;q.claimGate={promise:new Promise(r=>resolve=r),resolve};});
 await ev(observer,id=>{const q=window.qa;q.cancelledResult='pending';q.session.openRecordedMedia(id).then(()=>q.cancelledResult='opened',()=>q.cancelledResult='rejected');},cancelled);
 await host.page.waitForFunction(id=>window.qa.rows.get(id)?.claims.includes('observer'),cancelled,{timeout:10000});
 await ev(observer,()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 await ev(host,()=>{window.qa.claimGate.resolve();window.qa.claimGate=null;});
 await observer.page.waitForFunction(()=>window.qa.cancelledResult!=='pending',null,{timeout:10000});
 pass(await ev(observer,()=>window.qa.cancelledResult)==='rejected'&&await ev(host,()=>window.qa.reads.length)===countBefore,'hide after durable claim prevents first byte and returns no Blob');
 pass(await ev(observer,id=>window.qa.removals.some(r=>r.reason==='consumed'&&r.ids.includes(id)),cancelled),'confirmed inventory consumption distinguished from actual expiry');
 await ev(observer,()=>{delete document.visibilityState;});
 pass(await ev(observer,async id=>{try{await window.qa.session.openRecordedMedia(id);return false;}catch{return true;}},cancelled),'cancelled one-view cannot be restored');
 // Ordinary recording cancel mid-read can be opened again explicitly.
 await ev(host,()=>{const q=window.qa;let resolve;q.readGate={promise:new Promise(r=>resolve=r),resolve};});const readBefore=await ev(host,()=>window.qa.reads.length);
 await ev(observer,id=>{const q=window.qa;q.cancelledResult='pending';q.session.openRecordedMedia(id).then(()=>q.cancelledResult='opened',()=>q.cancelledResult='rejected');},normal);
 await host.page.waitForFunction(n=>window.qa.reads.length>n,readBefore,{timeout:10000});
 await ev(observer,id=>window.qa.session.cancelRecordedMediaOpen(id),normal);
 await ev(host,()=>{window.qa.readGate.resolve();window.qa.readGate=null;});
 await observer.page.waitForFunction(()=>window.qa.cancelledResult!=='pending',null,{timeout:10000});
 pass(await ev(observer,()=>window.qa.cancelledResult)==='rejected'&&await ev(host,()=>window.qa.reads.length)===readBefore+1,'cancel mid-read stops subsequent blocks');
 await new Promise(r=>setTimeout(r,200));pass(await ev(observer,async id=>(await window.qa.session.openRecordedMedia(id)).type==='video/mp4',normal),'ordinary media can explicitly reopen after cancel');

 // A source capability is issued only from verified ordinary media and may
 // travel across rooms under the same account/device identity; no raw URL.
 await ev(host,async()=>{const q=window.qa,b=new Uint8Array(24*1024);b.set([0x1a,0x45,0xdf,0xa3]);await q.session.sendRecordedMedia(new Blob([b],{type:'audio/webm'}),'audio',2000,true);});
 await observer.page.waitForFunction(()=>window.qa.media.some(e=>e.viewOnce&&e.durationMs===2000),null,{timeout:15000});
 const protectedId=await ev(observer,()=>window.qa.media.find(e=>e.viewOnce&&e.durationMs===2000).id);
 pass(await ev(observer,async id=>{try{await window.qa.session.prepareForwardedRecordedMedia(id,true);return false;}catch{return true;}},protectedId),'unconsumed protected source cannot prepare a forward');
 pass(await ev(host,id=>!window.qa.rows.get(id).claims.includes('observer'),protectedId),'forward refusal never claims protected bytes');
 await ev(observer,async id=>{const q=window.qa;q.revokedCap=await q.session.prepareForwardedRecordedMedia(id,true);q.session.invalidatePreparedRecordedForwards();q.forwardOne=await q.session.prepareForwardedRecordedMedia(id,true);q.forwardAnon=await q.session.prepareForwardedRecordedMedia(id,false);q.sourceSession=q.session;},normal);
 pass(await ev(observer,()=>!('blob' in window.qa.forwardOne)&&window.qa.forwardOne.forwarded.senderDisplayName==='owner'&&window.qa.forwardAnon.forwarded.senderDisplayName===null),'opaque forwarding capability carries only chosen informational label');
 pass(await ev(observer,async()=>{const q=window.qa;try{await q.sourceSession.sendForwardedRecordedMedia(q.forwardOne,crypto.randomUUID(),Date.now());return false;}catch{return true;}}),'same-room forwarding capability refused');
 await ev(observer,()=>window.qa.sourceSession.close());
 const dest=await client('destowner'),destObserver=await client('destobserver');
 const destInvite=await ev(dest,async()=>{const q=window.qa;const r=await q.P2PSession.host(q.identity,q.account,'Destination',5,q.events);q.session=r.session;return r.inviteCode;});
 await join(dest,observer,destInvite);await join(dest,destObserver,destInvite);await new Promise(r=>setTimeout(r,300));
 pass(await ev(observer,async()=>{const q=window.qa;try{await q.session.sendForwardedRecordedMedia(q.revokedCap,crypto.randomUUID(),Date.now());return false;}catch{return true;}}),'revoked source capability refused after explicit room switch');

 const fwdId=crypto.randomUUID(),fwdTime=Date.now();await ev(dest,()=>window.qa.failFinishOnce=true);
 pass(await ev(observer,async ({id,ts})=>{const q=window.qa;try{await q.session.sendForwardedRecordedMedia(q.forwardOne,id,ts);return false;}catch{return true;}},{id:fwdId,ts:fwdTime}),'uncertain durable commit never reports success');
 pass(await ev(observer,async ({id,ts})=>{const q=window.qa;try{await q.session.sendForwardedRecordedMedia(q.forwardOne,id,ts+1);return false;}catch{return true;}},{id:fwdId,ts:fwdTime}),'forward retry cannot mutate original occurrence');
 await ev(observer,({id,ts})=>window.qa.session.sendForwardedRecordedMedia(window.qa.forwardOne,id,ts),{id:fwdId,ts:fwdTime});
 await destObserver.page.waitForFunction(id=>window.qa.media.some(e=>e.id===id),fwdId,{timeout:15000});
 pass(await ev(destObserver,id=>{const e=window.qa.media.find(e=>e.id===id);return e.forwarded.senderDisplayName==='owner'&&e.senderAccountId==='observer'&&!e.viewOnce;},fwdId),'signed attributed media receipt preserves original display label but actual forwarder author');
 pass(await ev(dest,id=>[...window.qa.rows.values()].filter(r=>r.entry?.id===id).length===1,fwdId),'stable retry produces one durable occurrence');
 const anonId=crypto.randomUUID(),anonTime=Date.now();await ev(observer,({id,ts})=>window.qa.session.sendForwardedRecordedMedia(window.qa.forwardAnon,id,ts),{id:anonId,ts:anonTime});
 await destObserver.page.waitForFunction(id=>window.qa.media.some(e=>e.id===id),anonId,{timeout:15000});
 pass(await ev(destObserver,id=>{const e=window.qa.media.find(e=>e.id===id);return e.forwarded.senderDisplayName===null&&e.senderAccountId==='observer'&&!e.viewOnce;},anonId),'anonymous forward carries no original display name or source identity');
 pass(await ev(destObserver,async id=>(await window.qa.session.openRecordedMedia(id)).size===2*1024*1024+15,anonId),'forwarded media uses targeted bytes at destination');
 await ev(observer,()=>window.qa.sourceSession.close());await ev(dest,()=>window.qa.session.close());await ev(destObserver,()=>window.qa.session.close());
 await ev(guest,()=>window.qa.session.close());await ev(host,()=>window.qa.session.close());await ev(observer,()=>window.qa.session.close());
 console.log('P2P recorded: '+count+' checks passed');
}finally{await browser.close();}
