// Actual isolated WebCrypto signed admission and loopback WebRTC DataChannels.
// Force only test PCs to use local candidates; production configuration is
// inspected but never contacts external STUN during this regression.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.OPENCORD_URL||'http://127.0.0.1:15644/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns']});
try{
 const page=await browser.newPage();await page.route('**/p2p-ice-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Local P2P fixture</title>'}));await page.goto(new URL('/p2p-ice-fixture.html',base).href);
 const checks=await page.evaluate(async()=>{
  const {P2PSession}=await import('/src/features/p2p/session.ts');const protocol=await import('/src/features/p2p/protocol.ts');const {iceDiagnostic,enrichIceDiagnostic}=await import('/src/features/p2p/iceDiagnostics.ts');const {bytesToB64,b64ToBytes,utf8}=await import('/src/features/p2p/crypto.ts');
  const NativePC=window.RTCPeerConnection,pcs=[],configs=[];
  window.RTCPeerConnection=class extends NativePC{
   constructor(config){super({...config,iceServers:[]});configs.push(config);pcs.push(this);this.answerCalls=0;}
   async setRemoteDescription(description){if(description.type==='answer'){this.answerCalls++;await new Promise(r=>setTimeout(r,85));}return super.setRemoteDescription(description);}
  };
  const checks=[];const check=(label,value)=>{if(!value)throw Error(label);checks.push(label);};
  const wait=async(f)=>{const end=performance.now()+15000;while(!f()){if(performance.now()>end)throw Error('Local P2P connection timeout');await new Promise(r=>setTimeout(r,20));}};
  const reject=async(work,pattern)=>{try{await work();return false;}catch(e){return pattern.test(String(e));}};
  async function actor(id){
   const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
   const identity={pub:bytesToB64(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))),backend:'webcrypto',sign:async payload=>bytesToB64(new Uint8Array(await crypto.subtle.sign('Ed25519',pair.privateKey,utf8(payload)))),verify:async(pub,payload,sig)=>{try{const key=await crypto.subtle.importKey('raw',b64ToBytes(pub),{name:'Ed25519'},false,['verify']);return await crypto.subtle.verify('Ed25519',key,b64ToBytes(sig),utf8(payload));}catch{return false;}}};
   const q={identity,account:{id,displayName:id,username:id},records:[],messages:[],errors:[],diagnostics:[],session:null};
   q.events={onStatus:()=>{},onMessage:m=>q.messages.push(m),onRoster:()=>{},onFile:()=>{},onSignal:()=>{},onKicked:()=>{},onError:e=>q.errors.push(e),onPersist:r=>q.records.push(structuredClone(r)),onIceDiagnostic:d=>q.diagnostics.push(d)};return q;
  }
  const host=await actor('owner'),guest=await actor('guest'),legacy=await actor('legacy');let stale;
  try{
   const h=await P2PSession.host(host.identity,host.account,'ICE fixture',5,host.events);host.session=h.session;
   const g=await P2PSession.guest(guest.identity,guest.account,h.inviteCode,guest.events);guest.session=g.session;
   const offer=await protocol.verifyOfferCode(host.identity,host.session.invite,g.offerCode);
   const code=await host.session.acceptOfferCode(g.offerCode,guest.account.id);
   const answer=await protocol.verifyAnswerCode(guest.identity,guest.session.invite,code);
   check('signed new answer binds exact current offer nonce',answer.offerNonce===offer.nonce);
   await Promise.all([guest.session.completeJoin(code,'owner'),guest.session.completeJoin(code,'owner'),guest.session.completeJoin(code,'owner')]);
   await wait(()=>guest.session.isConnected()&&guest.records.at(-1)?.hostAccountVerified===true);
   const gpc=guest.session.hostLink.pc;
   check('concurrent identical authenticated answers apply SDP once',gpc.answerCalls===1);
   await guest.session.completeJoin(code,'owner');
   check('late identical answer preserves verified signed roster and ICE link',gpc.answerCalls===1&&guest.records.at(-1).hostAccountVerified===true&&guest.session.isConnected());
   const conflicting=await protocol.createAnswerCode(host.identity,host.session.invite,'owner',guest.identity.pub,answer.sdp,host.account,offer.nonce);
   check('different signed answer for same generation rejected',await reject(()=>guest.session.completeJoin(conflicting,'owner'),/Conflicting community answer/));
   const wrongOwner=await protocol.createAnswerCode(host.identity,host.session.invite,'owner',guest.identity.pub,answer.sdp,{id:'wrong-owner'},offer.nonce);
   check('incoming expected account cannot replace existing verified owner',await reject(()=>guest.session.completeJoin(wrongOwner,'wrong-owner'),/owner account mismatch/)&&guest.session.getSavedCommunity().hostAccountId==='owner');
   check('rejected duplicates never modify underlying RTC or signed proof',gpc.answerCalls===1&&guest.session.getSavedCommunity().hostAccountVerified===true);
   await guest.session.sendText('synthetic guest chat');await wait(()=>host.messages.some(m=>m.text==='synthetic guest chat'));
   await host.session.sendText('synthetic owner chat');await wait(()=>guest.messages.some(m=>m.text==='synthetic owner chat'));
   check('actual encrypted community data channel remains usable',true);
   stale=(await P2PSession.guest(guest.identity,guest.account,h.inviteCode,guest.events)).session;
   check('old signed answer rejected on fresh guest offer before WebRTC',await reject(()=>stale.completeJoin(code,'owner'),/Stale community answer generation/)&&stale.hostLink.pc.answerCalls===0);
   stale.close();stale=null;
   const lg=await P2PSession.guest(legacy.identity,legacy.account,h.inviteCode,legacy.events);legacy.session=lg.session;
   const lc=await host.session.acceptOfferCode(lg.offerCode,legacy.account.id);const la=await protocol.verifyAnswerCode(legacy.identity,legacy.session.invite,lc);
   // Simulate prior v1 host implementation: valid signed response with no
   // offer nonce. A manually pasted answer alone is NOT verified DM proof.
   const legacyCode=await protocol.createAnswerCode(host.identity,host.session.invite,'owner',legacy.identity.pub,la.sdp,host.account);
   await legacy.session.completeJoin(legacyCode);await wait(()=>legacy.session.isConnected()&&legacy.records.at(-1)?.guestRosterProof);
   check('legacy signed manual answer connects without claiming DM verification',legacy.session.getSavedCommunity().hostAccountVerified!==true);
   await legacy.session.completeJoin(legacyCode,'owner');
   check('identical authenticated receipt upgrades current signed roster only',legacy.session.getSavedCommunity().hostAccountVerified===true&&legacy.session.hostLink.pc.answerCalls===1);
   check('only existing Google STUN fallback configured, no TURN relay',configs.every(c=>c.iceServers?.length===2&&c.iceServers.every(s=>typeof s.urls==='string'&&/^stun:stun1?\.l\.google\.com:19302$/.test(s.urls))));
   // Simulated failure event on real PC. Statistics remain actual gathered
   // candidate records. Never display raw candidate/endpoint identifiers.
   Object.defineProperty(gpc,'iceConnectionState',{get:()=> 'failed',configurable:true});
   gpc.dispatchEvent(new Event('iceconnectionstatechange'));await wait(()=>guest.diagnostics.length>0&&guest.errors.length>0);
   const diagnostic=guest.diagnostics[0];check('ICE failure reports only standardized states and type counts',diagnostic.ice==='failed'&&diagnostic.local.host>=1&&Object.keys(diagnostic).sort().join(',')==='connection,gathering,ice,local,remote'&&Object.keys(diagnostic.local).sort().join(',')==='host,prflx,relay,srflx');
   check('failure summary leaks no raw SDP, address, credential or candidate ID',!JSON.stringify(diagnostic).includes('candidate:')&&!/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(JSON.stringify(diagnostic)));
   const fake={connectionState:'failed',iceConnectionState:'failed',iceGatheringState:'complete',localDescription:{sdp:'a=candidate:fixture 1 udp 100 192.0.2.5 5000 typ host\r\na=candidate:fixture2 1 udp 100 198.51.100.5 5001 typ srflx\r\na=ice-pwd:secret-test-only\r\n'},remoteDescription:{sdp:'a=candidate:fixture3 1 udp 100 203.0.113.5 5002 typ relay\r\n'},getStats:async()=>new Map([['secret-candidate-id',{type:'remote-candidate',candidateType:'prflx',address:'203.0.113.99',port:5003,usernameFragment:'secret-ufrag',url:'turn:secret.test'}]])};
   const d=await enrichIceDiagnostic(fake,iceDiagnostic(fake));const encoded=JSON.stringify(d);
   check('sanitized stats include observed peer-reflexive count, no raw candidate data',d.local.host===1&&d.local.srflx===1&&d.remote.relay===1&&d.remote.prflx===1&&!/secret|192\.0|198\.51|203\.0|500[0-9]/.test(encoded));
  }finally{stale?.close();guest.session?.close();legacy.session?.close();host.session?.close();for(const pc of pcs)try{pc.close();}catch{}}
  return checks;
 });
 assert.ok(checks.length>=14);for(const label of checks)console.log('PASS '+label);console.log(`${checks.length} P2P signed admission / private ICE diagnostic checks passed`);
}finally{await browser.close();}
