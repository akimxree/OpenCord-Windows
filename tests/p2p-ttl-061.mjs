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
  q.events={onStatus:()=>{},onMessage:e=>{if(!q.messages.some(m=>m.id===e.id))q.messages.push(structuredClone(e));},onExpired:ids=>q.messages=q.messages.filter(m=>!ids.includes(m.id)),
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
const send=(c,id,requestedAt,text,ttl=5)=>ev(c,({id,requestedAt,text,ttl})=>{const q=window.qa;q.sent='pending';q.session.sendDisappearingText(text,ttl,id,requestedAt).then(()=>q.sent='confirmed',()=>q.sent='rejected');},{id,requestedAt,text,ttl});
const entries=(c,id)=>ev(c,id=>window.qa.messages.filter(m=>m.id==='ttl:'+id),id);
try{
 const host=await client('owner'),guest=await client('guest'),observer=await client('observer');
 const invite=await ev(host,async()=>{const q=window.qa;const r=await q.P2PSession.host(q.identity,q.account,'TTL test',5,q.events);q.session=r.session;return r.inviteCode;});
 await join(host,guest,invite);await join(host,observer,invite);
 const id=crypto.randomUUID(),requestedAt=Date.now();
 await ev(host,()=>{const q=window.qa;let resolve;q.gate={promise:new Promise(r=>resolve=r),resolve};});
 await send(guest,id,requestedAt,'ttl synthetic secret',5);
 await host.page.waitForFunction(()=>window.qa.arrived===1,null,{timeout:10000});
 pass(await ev(guest,()=>window.qa.sent)==='pending'&&(await entries(guest,id)).length===0&&(await entries(host,id)).length===0,'no echo or confirmation before host durable acceptance');
 // Delay host acceptance: TTL is measured from actual host send, not client time.
 await new Promise(resolve=>setTimeout(resolve,300));
 await ev(host,()=>{window.qa.gate.resolve();window.qa.gate=null;});
 await guest.page.waitForFunction(()=>window.qa.sent==='confirmed',null,{timeout:10000});
 await observer.page.waitForFunction(id=>window.qa.messages.some(e=>e.id==='ttl:'+id),id,{timeout:10000});
 const first=(await entries(guest,id))[0];
 pass(first.ts>requestedAt&&first.expiresAt-first.ts===5000&&first.ttlSeconds===5,'actual host acceptance starts exact five-second TTL');
 pass((await entries(host,id)).length===1&&(await entries(observer,id)).length===1,'distinct host-authorized TTL entry reaches compatible room members');
 await send(guest,id,requestedAt,'ttl synthetic secret',5);await guest.page.waitForFunction(()=>window.qa.sent==='confirmed');
 pass((await entries(host,id)).length===1&&(await entries(guest,id)).length===1&&(await entries(observer,id)).length===1,'stable retry does not duplicate or extend receipt');
 const staleGuest=await saved(guest),staleHost=await saved(host);
 // A normal chat remains in history after the TTL message expires.
 await ev(guest,()=>window.qa.session.sendText('ordinary survives'));
 await host.page.waitForFunction(()=>window.qa.messages.some(e=>e.text==='ordinary survives'),null,{timeout:10000});
 for(const c of [host,guest,observer])await c.page.waitForFunction(id=>!window.qa.messages.some(e=>e.id==='ttl:'+id),id,{timeout:12000});
 pass((await entries(host,id)).length===0&&(await entries(guest,id)).length===0&&(await entries(observer,id)).length===0,'all live compatible clients remove expired plaintext');
 pass(await ev(host,()=>window.qa.records.at(-1).history.every(e=>!e.id.startsWith('ttl:'))&&[...window.qa.ledger.values()].every(r=>!r.entry)),'host persisted history and ledger no longer retain expired plaintext');
 await ev(host,async record=>{const q=window.qa;q.session.close();q.messages=[];const r=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=r.session;},staleHost);
 await ev(guest,()=>{window.qa.session.close();window.qa.messages=[];});
 await join(host,guest,invite,staleGuest);
 pass((await entries(host,id)).length===0&&(await entries(guest,id)).length===0,'restoring an intentionally stale encrypted snapshot cannot resurrect expired plaintext');
 await send(guest,id,requestedAt,'ttl synthetic secret',5);
 await host.page.waitForFunction(()=>window.qa.arrived>=3,null,{timeout:10000});
 pass(await ev(guest,()=>window.qa.sent)==='pending'&&(await entries(host,id)).length===0,'expired replay never obtains new acceptance or extends TTL');
 await ev(guest,()=>window.qa.session.close());await guest.page.waitForFunction(()=>window.qa.sent==='rejected');
 pass(true,'closing account/session rejects unconfirmed expiry attempt');
 console.log('P2P disappearing: '+count+' checks passed');
}finally{await browser.close();}
