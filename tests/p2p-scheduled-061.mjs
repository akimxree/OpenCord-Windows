// Real loopback WebRTC DataChannels with synthetic, deliberately injected host
// ledger fixture. The native ledger's signature, scope, retention and encrypted
// persistence are covered by Rust tests; no actual user credentials/network.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns']});
let count=0;
const pass=(ok,label)=>{assert.ok(ok,label);count++;console.log('PASS '+label);};
async function client(id){
 const context=await browser.newContext(),page=await context.newPage();
 await page.route('**/p2p-scheduled-fixture.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>scheduled P2P fixture</title>'}));
 await page.goto(new URL('/p2p-scheduled-fixture.html',url).href);
 await page.evaluate(async(id)=>{
  const protocol=await import('/src/features/p2p/protocol.ts');
  const {P2PSession}=await import('/src/features/p2p/session.ts');
  const {bytesToB64,b64ToBytes,utf8}=await import('/src/features/p2p/crypto.ts');
  // No STUN/production connectivity: local host candidates only.
  P2PSession.prototype.newPc=()=>new RTCPeerConnection({iceServers:[]});
  const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
  const identity={pub:bytesToB64(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))),backend:'webcrypto',
   sign:async p=>bytesToB64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,utf8(p)))),
   verify:async(pub,p,sig)=>{try{return await crypto.subtle.verify('Ed25519',await crypto.subtle.importKey('raw',b64ToBytes(pub),{name:'Ed25519'},false,['verify']),b64ToBytes(sig),utf8(p));}catch{return false;}}};
  const q={protocol,P2PSession,identity,account:{id,username:id,displayName:id},records:[],messages:[],rosters:[],session:null,
   ledger:new Map(),gate:null,arrived:0,fail:false,sent:null};
  q.events={onStatus:()=>{},onMessage:e=>q.messages.push(structuredClone(e)),onRoster:m=>q.rosters.push(m),onFile:()=>{},onSignal:()=>{},onKicked:()=>{},onError:()=>{},
   onPersist:async r=>{q.records.push(structuredClone(r));},
   onScheduledLoad:async room=>[...q.ledger.values()].filter(r=>r.request.roomId===room).map(r=>structuredClone(r.entry)),
   onScheduledAccept:async(r,name)=>{
    q.arrived++;if(q.gate)await q.gate.promise;if(q.fail)throw new Error('fixture storage unavailable');
    if(!protocol.validScheduledRequest(r)||!(await identity.verify(r.senderPub,protocol.scheduledPayload(r),r.signature)))throw new Error('bad signature');
    const old=q.ledger.get(r.clientId);
    if(old){if(JSON.stringify(old.request)!==JSON.stringify(r))throw new Error('conflict');return{entry:structuredClone(old.entry),fresh:false};}
    const entry={id:'scheduled:'+r.clientId,from:r.senderPub,name,ts:Date.now(),text:r.text};
    q.ledger.set(r.clientId,{request:structuredClone(r),entry:structuredClone(entry)});return{entry,fresh:true};
   }};
  window.qa=q;
 },id);
 return {context,page,id};
}
const ev=(c,f,a)=>c.page.evaluate(f,a);
const saved=c=>ev(c,()=>window.qa.records.at(-1));
async function join(host,guest,invite,restore){
 const offer=await ev(guest,async({invite,restore})=>{
  const q=window.qa;const r=restore?await q.P2PSession.restore(q.identity,q.account,restore,q.events):await q.P2PSession.guest(q.identity,q.account,invite,q.events);
  q.session=r.session;return r.offerCode;
 },{invite,restore});
 const answer=await ev(host,({offer,id,reconnect})=>window.qa.session.acceptOfferCode(offer,id,reconnect),{offer,id:guest.id,reconnect:!!restore});
 await ev(guest,({answer,host})=>window.qa.session.completeJoin(answer,host),{answer,host:host.id});
 await guest.page.waitForFunction(()=>window.qa.session.isConnected()&&window.qa.records.at(-1)?.hostAccountVerified===true,null,{timeout:20000});
}
const send=(c,id,due,text)=>ev(c,({id,due,text})=>{const q=window.qa;q.sent='pending';q.session.sendScheduledText(text,id,due).then(()=>q.sent='confirmed',()=>q.sent='rejected');},{id,due,text});
const status=c=>ev(c,()=>window.qa.sent);
const entries=(c,id)=>ev(c,id=>window.qa.messages.filter(m=>m.id==='scheduled:'+id),id);
try{
 const host=await client('owner'),guest=await client('guest'),other=await client('observer');
 const invite=await ev(host,async()=>{const q=window.qa;const r=await q.P2PSession.host(q.identity,q.account,'Scheduled test',5,q.events);q.session=r.session;return r.inviteCode;});
 await join(host,guest,invite);await join(host,other,invite);
 const id=crypto.randomUUID(),due=Date.now();
 await ev(host,()=>{const q=window.qa;let resolve;q.gate={promise:new Promise(r=>resolve=r),resolve};});
 await send(guest,id,due,'scheduled synthetic');
 await host.page.waitForFunction(()=>window.qa.arrived===1,null,{timeout:10000});
 pass(await status(guest)==='pending'&&(await entries(guest,id)).length===0&&(await entries(host,id)).length===0,'no confirmation or local echo before durable host acceptance');
 await ev(host,()=>{window.qa.gate.resolve();window.qa.gate=null;});
 await guest.page.waitForFunction(()=>window.qa.sent==='confirmed',null,{timeout:10000});
 await other.page.waitForFunction(id=>window.qa.messages.some(e=>e.id==='scheduled:'+id),id,{timeout:10000});
 pass((await entries(guest,id)).length===1&&(await entries(host,id)).length===1&&(await entries(other,id)).length===1,'host-signed acceptance delivers one entry to host, guest and observer');
 await send(guest,id,due,'scheduled synthetic');await guest.page.waitForFunction(()=>window.qa.sent==='confirmed');
 pass((await entries(guest,id)).length===1&&(await entries(host,id)).length===1&&(await entries(other,id)).length===1,'retry uses same occurrence and never appends duplicate');
 // Host restart, restore from saved room + retained ledger, reconnect same device.
 const hostRecord=await saved(host),guestRecord=await saved(guest);
 await ev(host,async record=>{const q=window.qa;q.session.close();q.messages=[];const r=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=r.session;},hostRecord);
 await ev(guest,()=>{window.qa.session.close();window.qa.messages=[];});
 await join(host,guest,invite,guestRecord);
 await send(guest,id,due,'scheduled synthetic');await guest.page.waitForFunction(()=>window.qa.sent==='confirmed');
 pass((await entries(host,id)).length===1&&(await entries(guest,id)).length===1,'restored host durable receipt and guest retry do not add another entry');
 // Host storage failure cannot produce ack; account/session close rejects pending.
 const failed=crypto.randomUUID();
 await ev(host,()=>window.qa.fail=true);
 await send(guest,failed,Date.now(),'synthetic rejected');
 await host.page.waitForFunction(()=>window.qa.arrived>=4);
 pass(await status(guest)==='pending'&&(await entries(guest,failed)).length===0,'failed host storage leaves guest unconfirmed without echo');
 await ev(guest,()=>window.qa.session.close());await guest.page.waitForFunction(()=>window.qa.sent==='rejected');
 pass((await entries(guest,failed)).length===0,'closing/switching session cancels pending confirmation without false sent');
 await ev(host,()=>window.qa.fail=false);
 // Owner direct schedule also uses exact durable ledger, no ordinary fallback.
 const own=crypto.randomUUID(),ownDue=Date.now();
 await send(host,own,ownDue,'owner scheduled');await host.page.waitForFunction(()=>window.qa.sent==='confirmed');
 await send(host,own,ownDue,'owner scheduled');await host.page.waitForFunction(()=>window.qa.sent==='confirmed');
 pass((await entries(host,own)).length===1,'owner local acceptance is also durable and idempotent');
 console.log('P2P scheduled: '+count+' checks passed');
}finally{await browser.close();}
