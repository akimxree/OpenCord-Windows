// Three local signed WebRTC peers, actual ordinary file sends and benign boundary checks.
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
 const host=await client('owner'),guest=await client('guest'),other=await client('other');
 const initial=await evaluate(host,async()=>{const q=window.qa;const result=await q.P2PSession.host(q.identity,q.account,'Local bounded file test',5,q.events);q.session=result.session;return result.inviteCode;});
 for(const c of [guest,other]){const offer=await startGuest(c,initial);const answer=await accept(host,offer,c.id);await complete(c,answer,'owner');await waitSaved(c);}
 await guest.page.waitForFunction(()=>window.qa.rosters.at(-1)?.members.length===3);
 const received=async(c,name,expected)=>{
   await c.page.waitForFunction(name=>window.qa.files.some(f=>f.name===name),name,{timeout:15000});
   const value=await evaluate(c,async name=>{const f=window.qa.files.find(f=>f.name===name);const blob=await fetch(f.url).then(r=>r.blob());return {size:f.size,bytes:blob.size,text:await blob.text()};},name);
   return value.size===expected.length&&value.bytes===expected.length&&value.text===expected;
 };
 // A normal empty file remains a valid transfer, and a second file spans two chunks.
 await evaluate(host,()=>window.qa.session.sendFile(new File([''],'empty.txt',{type:'text/plain'})));
 pass(await received(guest,'empty.txt','')&&await received(other,'empty.txt',''),'ordinary empty host file reaches both guests');
 const multi='a'.repeat(12*1024)+'xyz';await evaluate(guest,text=>window.qa.session.sendFile(new File([text],'multi.txt',{type:'text/plain'})),multi);
 pass(await received(host,'multi.txt',multi)&&await received(other,'multi.txt',multi),'ordinary multi-chunk guest file reaches owner and relayed guest, exact bytes');
 const hostMulti='b'.repeat(12*1024)+'uvw';await evaluate(host,text=>window.qa.session.sendFile(new File([text],'host-multi.txt',{type:'text/plain'})),hostMulti);
 pass(await received(guest,'host-multi.txt',hostMulti)&&await received(other,'host-multi.txt',hostMulti),'ordinary multi-chunk owner file reaches both guests, exact bytes');
 const send=(c,inner)=>evaluate(c,inner=>window.qa.session.sendSignal(inner),inner);
 const meta=(id,size=1)=>({t:'file',id,fileName:id+'.txt',size,mime:'text/plain'});
 const chunk=(id,seq,total,data)=>({t:'chunk',id,seq,total,data});
 await send(guest,meta('tiny'));await host.page.waitForFunction(()=>[...window.qa.session.files.values()].some(f=>f.name==='tiny.txt'));
 await other.page.waitForFunction(()=>[...window.qa.session.files.values()].some(f=>f.name==='tiny.txt'));
 await send(guest,chunk('tiny',0,1,'eHg=')); // declared one byte, actual two
 await send(guest,chunk('tiny',1,1,'eA==')); // index outside declared count
 await send(guest,chunk('tiny',0,2,'eA==')); // inconsistent total
 await send(guest,chunk('tiny',0,1,'!!!!')); // malformed encoding, same small length
 await send(guest,meta('tiny',2)); // duplicate metadata may not replace active file
 await guest.page.waitForTimeout(500);
 for(const c of [host,other])pass(await evaluate(c,()=>!window.qa.files.some(f=>f.name==='tiny.txt')&&[...window.qa.session.files.values()].some(f=>f.name==='tiny.txt'&&f.size===1&&f.received===0)),'small malformed chunks and duplicate metadata rejected at '+c.id);
 await send(guest,chunk('tiny',0,1,'eA=='));
 pass(await received(host,'tiny.txt','x')&&await received(other,'tiny.txt','x'),'valid correction completes the original transfer, no partial/incorrect file');
 await send(guest,chunk('tiny',0,1,'eA=='));await guest.page.waitForTimeout(300);
 pass(await evaluate(host,()=>window.qa.files.filter(f=>f.name==='tiny.txt').length===1)&&await evaluate(other,()=>window.qa.files.filter(f=>f.name==='tiny.txt').length===1),'duplicate completion ignored');
 // Only metadata for tiny local files, no large allocations or stress.
 for(let i=0;i<5;i++)await send(guest,meta('pending-'+i));
 await host.page.waitForFunction(()=>[...window.qa.session.files.values()].filter(f=>f.name.startsWith('pending-')).length===4);
 await guest.page.waitForTimeout(300);
 for(const c of [host,other])pass(await evaluate(c,()=>[...window.qa.session.files.values()].filter(f=>f.name.startsWith('pending-')).length===4),'incomplete per-member cap at '+c.id);
 for(const c of [host,other])await evaluate(c,()=>{for(const f of window.qa.session.files.values())f.expiresAt=0;});
 await send(guest,meta('after-expiry'));await host.page.waitForFunction(()=>[...window.qa.session.files.values()].some(f=>f.name==='after-expiry.txt'));
 await other.page.waitForFunction(()=>[...window.qa.session.files.values()].some(f=>f.name==='after-expiry.txt'));
 for(const c of [host,other])pass(await evaluate(c,()=>window.qa.session.files.size===1),'expired incomplete records pruned at '+c.id);
 for(const c of [host,other])pass(await evaluate(c,()=>{window.qa.session.close();for(const f of window.qa.files)URL.revokeObjectURL(f.url);return window.qa.session.files.size===0;}),'session close clears pending bytes at '+c.id);
 console.log('P2P file boundary checks passed:',count);
}finally{await browser.close();}
