// Account/room persistence using real WebCrypto Ed25519 + WebRTC DataChannels
// in isolated browser contexts. Opaque native vault encryption is covered by
// Rust tests; this scenario deliberately transfers test-only record snapshots
// in memory to exercise session restart and signature validation.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns']});
let count=0;
function pass(condition,label){assert.ok(condition,label);count++;console.log('PASS '+label);}
async function client(id){
 const context=await browser.newContext();
 const page=await context.newPage();
 await page.route('**/p2p-persistence-fixture.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>P2P persistence fixture</title>'}));
 await page.goto(new URL('/p2p-persistence-fixture.html',url).href);
 await init(page,id);
 return {context,page,id};
}
async function init(page,id){
 await page.evaluate(async(id)=>{
  const protocol=await import('/src/features/p2p/protocol.ts');
  const {P2PSession}=await import('/src/features/p2p/session.ts');
  const {bytesToB64,b64ToBytes,utf8}=await import('/src/features/p2p/crypto.ts');
  // Test-only private key held in this isolated browser session to model the
  // same native device identity across document reload; no real user keys.
  let privateKey,publicKey;
  const stored=sessionStorage.getItem('fixture-device-key');
  if(stored){
   privateKey=await crypto.subtle.importKey('pkcs8',b64ToBytes(stored),{name:'Ed25519'},true,['sign']);
   const jwk=await crypto.subtle.exportKey('jwk',privateKey);
   delete jwk.d; publicKey=await crypto.subtle.importKey('jwk',{...jwk,key_ops:['verify']},{name:'Ed25519'},true,['verify']);
  }else{
   const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
   privateKey=pair.privateKey;publicKey=pair.publicKey;
   sessionStorage.setItem('fixture-device-key',bytesToB64(new Uint8Array(await crypto.subtle.exportKey('pkcs8',privateKey))));
  }
  const identity={
   pub:bytesToB64(new Uint8Array(await crypto.subtle.exportKey('raw',publicKey))),backend:'webcrypto',
   sign:async payload=>bytesToB64(new Uint8Array(await crypto.subtle.sign('Ed25519',privateKey,utf8(payload)))),
   verify:async(pub,payload,sig)=>{try{
    const key=await crypto.subtle.importKey('raw',b64ToBytes(pub),{name:'Ed25519'},false,['verify']);
    return await crypto.subtle.verify('Ed25519',key,b64ToBytes(sig),utf8(payload));
   }catch{return false;}}
  };
  const qa={protocol,P2PSession,identity,account:{id,username:id,displayName:id},records:[],messages:[],files:[],rosters:[],removed:[],errors:[],session:null};
  qa.events={onStatus:()=>{},onMessage:m=>qa.messages.push(m),onRoster:(members,roles)=>qa.rosters.push({members,roles}),
   onFile:f=>qa.files.push(f),onSignal:()=>{},onKicked:()=>{},onError:e=>qa.errors.push(e),
   onPersist:async record=>{qa.records.push(structuredClone(record));},onRemoved:roomId=>qa.removed.push(roomId)};
  window.qa=qa;
 },id);
}
const evaluate=(c,fn,arg)=>c.page.evaluate(fn,arg);
const saved=c=>evaluate(c,()=>window.qa.records.at(-1));
async function startGuest(c,code){
 return evaluate(c,async code=>{const q=window.qa;const result=await q.P2PSession.guest(q.identity,q.account,code,q.events);q.session=result.session;return result.offerCode;},code);
}
async function accept(host,offer,expected,requireReconnect=false){
 return evaluate(host,({offer,expected,requireReconnect})=>window.qa.session.acceptOfferCode(offer,expected,requireReconnect),{offer,expected,requireReconnect});
}
async function complete(guest,answer,expected){
 return evaluate(guest,({answer,expected})=>window.qa.session.completeJoin(answer,expected),{answer,expected});
}
async function waitSaved(c){
 await c.page.waitForFunction(()=>window.qa.records.at(-1)?.guestRosterProof && window.qa.session.isConnected(),null,{timeout:25000});
}
try{
 const host=await client('owner'), guest=await client('guest'), expelled=await client('expelled'), stranger=await client('stranger');
 const initial=await evaluate(host,async()=>{const q=window.qa;const result=await q.P2PSession.host(q.identity,q.account,'Persistent test community',5,q.events);q.session=result.session;return result.inviteCode;});
 let h=await saved(host);pass(h.role==='host'&&h.roomId===h.invite.roomId&&h.hostAccountId==='owner'&&h.hostState.rosterEpoch===1,'new owned community records room identity');
 const offer=await startGuest(guest,initial);pass(await saved(guest)===undefined,'unadmitted guest does not become saved community');
 await assert.rejects(accept(host,offer,'stranger'),/account mismatch/);pass(true,'E2EE sender account mismatch rejects signed offer');
 const answer=await accept(host,offer,'guest');
 await assert.rejects(complete(guest,answer,'stranger'),/owner account mismatch/);pass(true,'E2EE owner account mismatch rejects signed answer');
 await complete(guest,answer,'owner');await waitSaved(guest);
 let g=await saved(guest);pass(JSON.parse(g.guestRosterProof).members.some(m=>m.pub===g.devicePub&&m.accountId==='guest')&&g.hostAccountId==='owner'&&g.hostAccountVerified===true,'guest persists only after host-signed roster admits device/account');
 const expOffer=await startGuest(expelled,initial);const expAnswer=await accept(host,expOffer,'expelled');await complete(expelled,expAnswer,'owner');await waitSaved(expelled);
 const expelledRecord=await saved(expelled);
 pass(await evaluate(host,()=>window.qa.session.hasKnownMemberAccount('guest')&&window.qa.session.hasKnownMemberAccount('expelled')),'accepted E2EE accounts bound to admitted device keys');
 await evaluate(guest,()=>window.qa.session.sendSignal({t:'rtc',kind:'room-deleted',roomId:window.qa.session.invite.roomId}));
 await new Promise(resolve=>setTimeout(resolve,300));
 pass(await evaluate(expelled,()=>window.qa.session.isConnected()&&window.qa.removed.length===0),'guest cannot forge owner deletion notification');
 await evaluate(guest,()=>window.qa.session.sendText('saved guest history'));await host.page.waitForFunction(()=>window.qa.messages.some(m=>m.text==='saved guest history'));
 await evaluate(host,()=>window.qa.session.sendText('saved owner history'));await guest.page.waitForFunction(()=>window.qa.messages.some(m=>m.text==='saved owner history'));
 // A signed guest can bypass its own UI, but cannot bypass the owner's relay policy.
 await evaluate(host,()=>window.qa.session.createRole('Screen only',['screen']));
 const screenRole=(await saved(host)).hostState.roleDefs.find(r=>r.name==='Screen only');
 await evaluate(host,({pub,role})=>window.qa.session.setMemberRoles(pub,[role]),{pub:g.devicePub,role:screenRole.id});
 await guest.page.waitForFunction(()=>window.qa.session.hasPermission(window.qa.identity.pub,'screen')&&!window.qa.session.hasPermission(window.qa.identity.pub,'chat'));
 await expelled.page.waitForFunction(pub=>!window.qa.session.hasPermission(pub,'chat'),g.devicePub);
 await assert.rejects(evaluate(guest,()=>window.qa.session.sendText('denied local text')),/not permit chat/);
 await assert.rejects(evaluate(guest,()=>window.qa.session.sendFile(new File(['x'],'denied.txt'))),/not permit files/);
 await assert.rejects(evaluate(guest,()=>window.qa.session.setVoiceState(true,false)),/media permission/);pass(true,'screen-only role blocks local chat/files/voice');
 await evaluate(guest,async()=>{const q=window.qa;await q.session.sendSignal({t:'chat',id:'denied-signed-chat',text:'denied signed chat'});await q.session.sendSignal({t:'file',id:'denied-file',fileName:'denied.txt',size:1});await q.session.sendSignal({t:'chunk',id:'denied-file',seq:0,total:1,data:'eA=='});await q.session.sendSignal({t:'rtc',kind:'state',inVoice:true,sharing:true});});
 await host.page.waitForFunction(pub=>window.qa.rosters.at(-1)?.members.some(m=>m.pub===pub&&m.sharing===true&&!m.inVoice),g.devicePub);
 await expelled.page.waitForFunction(pub=>window.qa.rosters.at(-1)?.members.some(m=>m.pub===pub&&m.sharing===true&&!m.inVoice),g.devicePub);
 pass(await evaluate(host,()=>!window.qa.messages.some(m=>m.text==='denied signed chat')&&window.qa.files.length===0)&&await evaluate(expelled,()=>!window.qa.messages.some(m=>m.text==='denied signed chat')&&window.qa.files.length===0),'host drops signed unauthorized chat and file before other peer relay');
 pass(true,'owner roster permits screen-only state but rejects unauthorized voice claim');
 await evaluate(guest,()=>window.qa.session.setVoiceState(false,true));
 await evaluate(host,()=>window.qa.session.createRole('Archivist',['chat','speak']));
 const role=(await saved(host)).hostState.roleDefs.find(r=>r.name==='Archivist');
 await evaluate(host,({pub,role})=>window.qa.session.setMemberRoles(pub,[role]),{pub:g.devicePub,role:role.id});
 await host.page.waitForFunction(pub=>window.qa.rosters.at(-1)?.members.some(m=>m.pub===pub&&!m.sharing),g.devicePub);
 await guest.page.waitForFunction(()=>!window.qa.session.hasPermission(window.qa.identity.pub,'screen'));
 await assert.rejects(evaluate(guest,()=>window.qa.session.setVoiceState(false,true)),/media permission/);
 pass(true,'revoked screen permission immediately clears signed sharing state');
 await evaluate(host,pub=>window.qa.session.setMuted(pub,true),g.devicePub);
 await evaluate(host,pub=>window.qa.session.kickMember(pub),expelledRecord.devicePub);
 await expelled.page.waitForFunction(()=>window.qa.removed.length===1,null,{timeout:10000});
 pass(await evaluate(expelled,()=>window.qa.removed.length===1&&!window.qa.session.isConnected()),'signed owner kick removes guest membership');
 h=await saved(host);g=await saved(guest);
 pass(h.hostState.banned.includes(expelledRecord.devicePub)&&h.hostState.muted.includes(g.devicePub)&&h.hostState.memberRoles.find(([pub])=>pub===g.devicePub)[1].includes(role.id),'host state stores ban, mute and assigned role');
 pass(h.history.some(m=>m.text==='saved guest history')&&g.history.some(m=>m.text==='saved owner history'),'signed messages persisted in room snapshot, not global chat');
 // Construct a correctly signed old invitation for the same room and verify
 // that it expires for public joins even after the host renews/restores.
 const expired=await evaluate(host,async()=>{
  const q=window.qa;const {sig,...body}=q.session.invite;
  body.createdAt=Date.now()-7200000;body.expiresAt=Date.now()-3600000;
  return {...body,sig:await q.identity.sign(q.protocol.invitePayload(body))};
 });
 const expiredCode=await evaluate(host,invite=>window.qa.protocol.encodeInvite(invite),expired);
 await assert.rejects(startGuest(stranger,expiredCode));pass(true,'expired signed bearer invitation cannot join');
 await assert.rejects(evaluate(guest,record=>window.qa.protocol.validateSavedCommunity({...record,accountId:'other'},window.qa.identity,'guest'),g));pass(true,'cross-account record rejected');
 await assert.rejects(evaluate(guest,record=>window.qa.protocol.validateSavedCommunity({...record,guestRosterProof:JSON.stringify({...JSON.parse(record.guestRosterProof),sig:'tampered'})},window.qa.identity,'guest'),g));pass(true,'guest admission proof tampering rejected');
 await assert.rejects(evaluate(host,record=>window.qa.protocol.validateSavedCommunity({...record,roomId:'0'.repeat(24)},window.qa.identity,'owner'),h));pass(true,'room ID mismatch rejected');
 await evaluate(host,()=>window.qa.session.close());await evaluate(guest,()=>window.qa.session.close());
 await host.page.reload();await guest.page.reload();await init(host.page,'owner');await init(guest.page,'guest');
 const restored=await evaluate(host,async record=>{const q=window.qa;const result=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=result.session;return result.inviteCode;},{...h,invite:expired});
 const h2=await saved(host);
 pass(h2.roomId===h.roomId&&h2.invite.secret===h.invite.secret&&h2.devicePub===h.devicePub&&h2.invite.expiresAt>Date.now()&&h2.hostState.rosterEpoch>h.hostState.rosterEpoch,'restart renews invitation without rotating room, key, secret or decreasing roster epoch');
 pass(await evaluate(host,()=>window.qa.session.hasKnownMemberAccount('guest')&&!window.qa.session.hasKnownMemberAccount('expelled')),'account binding survives restore and banned members cannot auto reconnect');
 pass(h2.hostState.banned.includes(expelledRecord.devicePub)&&h2.hostState.muted.includes(g.devicePub)&&h2.hostState.memberRoles.find(([pub])=>pub===g.devicePub)[1].includes(role.id),'host permissions and bans survive reload');
 pass(await evaluate(host,()=>window.qa.messages.some(m=>m.text==='saved guest history')),'host historical messages restored');
 const nativeRoundTrip=value=>JSON.parse(JSON.stringify(value,(_,v)=>v && typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
 const reOffer=await evaluate(guest,async record=>{const q=window.qa;const result=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=result.session;return result.offerCode;},nativeRoundTrip({...g,invite:expired}));
 pass(await evaluate(guest,()=>window.qa.messages.some(m=>m.text==='saved owner history')),'guest history restored before owner reachable');
 const reAnswer=await accept(host,reOffer,'guest',true);await complete(guest,reAnswer,'owner');await waitSaved(guest);
 pass(JSON.parse((await saved(guest)).guestRosterProof).epoch>JSON.parse(g.guestRosterProof).epoch,'restored guest reconnects with fresh signed offer to owner');
 await assert.rejects(evaluate(guest,()=>window.qa.session.sendText('still muted')));pass(true,'restored mute is enforced');
 await evaluate(host,pub=>window.qa.session.setMuted(pub,false),g.devicePub);
 await guest.page.waitForFunction(()=>!JSON.parse(window.qa.records.at(-1)?.guestRosterProof??'{}').members?.find(m=>m.accountId==='guest')?.muted);
 await evaluate(guest,()=>window.qa.session.sendText('after restored connection'));
 await host.page.waitForFunction(()=>window.qa.messages.some(m=>m.text==='after restored connection'));
 pass(true,'restored owner and guest exchange real DataChannel messages');
 // Reproduce a pending host PC failing before any DataChannel opens, then
 // replace it by an explicitly newer authenticated same-device generation.
 const verifiedBeforeRetry=await saved(guest);
 const freshFromSaved=()=>evaluate(guest,async record=>{const q=window.qa;q.session.close();const result=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=result.session;return result.offerCode;},verifiedBeforeRetry);
 const failedOffer=await freshFromSaved();
 await accept(host,failedOffer,'guest',true);
 await evaluate(host,()=>{const q=window.qa;const link=[...q.session.pending.values()][0];if(!link)throw new Error('Pending peer missing');link.pc.close();link.pc.dispatchEvent(new Event('connectionstatechange'));});
 pass(await evaluate(host,()=>window.qa.session.pending.size===0),'failed pending ICE generation releases host slot before DataChannel');
 const retryOffer=await freshFromSaved();const retryAnswer=await accept(host,retryOffer,'guest',true);
 await assert.rejects(accept(host,failedOffer,'guest',true),/Stale community reconnect generation/);
 pass(true,'old signed generation cannot displace newer verified reconnect');
 await complete(guest,retryAnswer,'owner');await waitSaved(guest);
 pass(await evaluate(guest,()=>window.qa.session.isConnected()&&window.qa.messages.some(m=>m.text==='saved owner history')),'fresh retry establishes real DataChannel and preserves verified history');
 await evaluate(expelled,async record=>{const q=window.qa;const result=await q.P2PSession.restore(q.identity,q.account,record,q.events);q.session=result.session;window.qa.reoffer=result.offerCode;},expelledRecord);
 await assert.rejects(accept(host,await evaluate(expelled,()=>window.qa.reoffer),'expelled',true));pass(true,'banned former guest cannot reconnect after host restart');
 const renewed=await evaluate(host,()=>window.qa.session.renewInvite());
 pass(typeof renewed==='string'&&renewed.startsWith('ocp2p1:'),'explicit invitation renewal returns new signed code');
 const freshOffer=await startGuest(stranger,renewed);
 await assert.rejects(accept(host,freshOffer,'stranger',true),/verified reconnect offer/);
 pass(true,'automatic reconnect-only gate rejects fresh join offer');
 // A different room identity's freshly signed offer is not interchangeable.
 const secondRoom=await evaluate(stranger,async()=>{const q=window.qa;const result=await q.P2PSession.host(q.identity,q.account,'Other room',3,q.events);result.session.close();return result.inviteCode;});
 await assert.rejects(accept(host,secondRoom));pass(true,'unrelated room code is rejected');
 // Existing invite now expired: a new non-member can't construct a valid
 // offer even knowing that old room secret and the host has renewed.
 const rawExpiredOffer=await evaluate(stranger,async invite=>{const q=window.qa;return q.protocol.createOfferCode(q.identity,invite,'stranger','fake valid SDP',{id:'stranger'},false);},expired);
 await assert.rejects(accept(host,rawExpiredOffer,'stranger'));pass(true,'new offer tied to expired original authorization is rejected after renewal');
 const falseAccountOffer=await evaluate(guest,async invite=>{const q=window.qa;return q.protocol.createOfferCode(q.identity,invite,'guest','fake valid SDP',{id:'stranger'},true);},h2.invite);
 await assert.rejects(accept(host,falseAccountOffer,'stranger',true),/Known member account mismatch/);
 pass(true,'signed old device cannot claim another E2EE account on reconnect');
 const lateWrites=await evaluate(stranger,async()=>{
  const q=window.qa;const temporary=await q.P2PSession.host(q.identity,q.account,'Late save test',3,q.events);
  const count=q.records.length;const pending=temporary.session.createRole('Late write',['chat']);temporary.session.close();await pending.catch(()=>{});
  return {before:count,after:q.records.length};
 });
 pass(lateWrites.before===lateWrites.after,'closed session cannot publish delayed persistence snapshot');
 await evaluate(host,()=>window.qa.session.deleteOwnedCommunity());
 await guest.page.waitForFunction(()=>window.qa.removed.length===1,null,{timeout:10000});
 pass(await evaluate(guest,()=>!window.qa.session.isConnected()&&window.qa.removed.length===1),'authenticated owner deletion closes and removes connected guest room');
 pass(await evaluate(host,()=>!window.qa.session.isConnected()&&window.qa.removed.length===1),'explicit owner deletion closes and removes owned room'); pass(await evaluate(host,()=>!Object.keys(localStorage).some(k=>k.startsWith('opencord-p2p-history:'))),'legacy unscoped localStorage history is not used');
 console.log('P2P persistence protocol/session checks passed: '+count);
}finally{await browser.close();}