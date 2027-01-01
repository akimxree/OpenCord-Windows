// Actual Chromium microphone/RTP media mesh. Deliberately deliver ICE
// before SDP to exercise a reordered sealed signaling transport; no real user,
// hardware microphone, credentials or production endpoint is used.
import {chromium} from 'playwright-core';import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
const page=await browser.newPage({permissions:['microphone']});let n=0;
function check(name,ok){assert.ok(ok,name);console.log('PASS '+name);n++;}
try{
 await page.route('**/p2p-voice-order-qa',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
 await page.goto(new URL('/p2p-voice-order-qa',url).href);
 await page.evaluate(async()=>{
  const {P2PMedia}=await import('/src/features/p2p/media.ts');window.qa={P2PMedia,run:null};
  // Hold the initial real offer until its first real ICE candidate has been
  // processed by the other peer before that peer has a media PC. A fixed
  // wall-clock delay cannot guarantee that ordering on a loaded CI runner.
  window.qa.start=async(reverse)=>{
   const q=window.qa,aPub=reverse?'z-host':'a-host',bPub=reverse?'a-guest':'z-guest';
   const identity=pub=>({pub,backend:'webcrypto',sign:async()=>'',verify:async()=>true});
   const member=pub=>({pub,inVoice:true,sharing:false,canSpeak:true,canScreen:true,muted:false});
   const data={offers:[],answers:[],early:0,errors:[],heldOffer:null,offerReleased:false,joined:false,earlyWitness:null,a:null,b:null,audio:[]};
   const playback=()=>{const el=document.createElement('audio');el.autoplay=true;document.body.append(el);data.audio.push(el);return snap=>{const stream=snap.peers.flatMap(p=>p.streams).find(s=>s.getAudioTracks().some(t=>t.readyState==='live'));if(stream&&el.srcObject!==stream){el.srcObject=stream;el.play().catch(()=>{});}};};
   const deliver=(receiver,inner)=>receiver.handleSignal(inner).catch(e=>data.errors.push(String(e)));
   const releaseOffer=()=>{
    if(data.offerReleased||!data.joined||!data.heldOffer||data.early===0)return;
    // The witness is recorded only after the actual remote handleSignal has
    // buffered a real candidate, with no peer PC and no delivered offer.
    data.offerReleased=true;const {receiver,inner}=data.heldOffer;data.heldOffer=null;
    void deliver(receiver,inner);
   };
   const wire=(from,to,inner)=>{
    const receiver=to();
    if(inner.kind==='description'){
      if(inner.description.type==='offer'){
       data.offers.push(from);
       if(!data.offerReleased&&!data.heldOffer){data.heldOffer={receiver,inner};releaseOffer();}
       else if(data.offerReleased)void deliver(receiver,inner);
      }else if(inner.description.type==='answer'){data.answers.push(from);void deliver(receiver,inner);}
    }else if(inner.kind==='candidate'){
      const beforeOffer=from===data.lower&&!data.offerReleased&&!receiver.peers.has(from);
      void deliver(receiver,inner).then(()=>{
       const buffered=(receiver.earlyCandidates.get(from)||[]).some(candidate=>candidate.candidate===inner.candidate.candidate&&candidate.sdpMid===inner.candidate.sdpMid&&candidate.sdpMLineIndex===inner.candidate.sdpMLineIndex);
       if(beforeOffer&&!data.offerReleased&&!receiver.peers.has(from)&&buffered){
        data.early++;data.earlyWitness={from,noRemotePeer:true,offerNotDelivered:true,queued:true};
       }
       releaseOffer();
      });
    }
   };
   data.a=new P2PMedia({identity:identity(aPub),send:i=>wire(aPub,()=>data.b,i),onChange:playback(),onError:e=>data.errors.push(e)});
   data.b=new P2PMedia({identity:identity(bPub),send:i=>wire(bPub,()=>data.a,i),onChange:playback(),onError:e=>data.errors.push(e)});
   data.aPub=aPub;data.bPub=bPub;data.lower=aPub<bPub?aPub:bPub;q.run=data;
   data.a.syncMembers([member(aPub),member(bPub)]);data.b.syncMembers([member(aPub),member(bPub)]);
   await Promise.all([data.a.joinVoice(),data.b.joinVoice()]);
   data.joined=true;releaseOffer();
  };
  window.qa.stats=async()=>{
   const q=window.qa.run;const read=async m=>{let samples=0,bytes=0,energy=0,state='none';for(const peer of m.peers.values()){state=peer.pc.connectionState;(await peer.pc.getStats()).forEach(s=>{if(s.type==='inbound-rtp'&&(s.kind==='audio'||s.mediaType==='audio')){samples+=s.totalSamplesReceived||0;bytes+=s.bytesReceived||0;energy+=s.totalAudioEnergy||0;}});}return {samples,bytes,energy,state};};
   return {a:await read(q.a),b:await read(q.b),early:q.early,earlyWitness:q.earlyWitness,offerReleased:q.offerReleased,heldOffer:!!q.heldOffer,offers:[...q.offers],answers:[...q.answers],lower:q.lower,errors:[...q.errors]};
  };
  window.qa.stop=()=>{const q=window.qa.run;const tracks=[...q.a.micStream.getTracks(),...q.b.micStream.getTracks()];q.a.dispose();q.b.dispose();q.audio.forEach(a=>a.remove());return tracks.every(t=>t.readyState==='ended');};
 });
 for(let trial=1;trial<=3;trial++){
  await page.evaluate(reverse=>window.qa.start(reverse),trial%2===0);
  let ready=false;const deadline=Date.now()+25000;while(Date.now()<deadline){const s=await page.evaluate(()=>window.qa.stats());if(s.a.state==='connected'&&s.b.state==='connected'&&s.a.samples>10000&&s.b.samples>10000){ready=true;break;}await page.waitForTimeout(250);}if(!ready)throw new Error('Voice connection did not reach actual audio RTP '+JSON.stringify(await page.evaluate(()=>window.qa.stats())));
  const first=await page.evaluate(()=>window.qa.stats());
  // Fake-microphone audio may begin in a DTX/silence interval. Keep the same
  // strict RTP growth and nonzero energy checks, but wait for an actual sample
  // rather than assuming every loaded Chromium runner advances within 500ms.
  const grew=s=>s.a.state==='connected'&&s.b.state==='connected'&&s.a.bytes>first.a.bytes&&s.b.bytes>first.b.bytes&&s.a.samples>first.a.samples&&s.b.samples>first.b.samples&&s.a.energy>0&&s.b.energy>0;
  const growthDeadline=Date.now()+10000;let second=first;
  do{await page.waitForTimeout(500);second=await page.evaluate(()=>window.qa.stats());}while(!grew(second)&&Date.now()<growthDeadline);
  console.log('VOICE ORDER DIAGNOSTIC',trial,JSON.stringify({first,second}));
  check('trial '+trial+' deterministic single initial voice offer, no glare',second.offers.length===1&&second.offers[0]===second.lower&&second.answers.length===1);
  check('trial '+trial+' candidate before remote peer buffered and actual RTP audio both ways',second.early>0&&second.earlyWitness?.from===second.lower&&second.earlyWitness.noRemotePeer&&second.earlyWitness.offerNotDelivered&&second.earlyWitness.queued&&second.offerReleased&&grew(second)&&second.errors.length===0);
  check('trial '+trial+' dispose ends both actual mic tracks',await page.evaluate(()=>window.qa.stop()));
 }
 // Candidate storage is deliberately bounded and only current signed roster
 // members may contribute to it. This is a simple local behavior check.
 check('early ICE queue bounded and removed on member removal',await page.evaluate(async()=>{
  const q=window.qa;const m=new q.P2PMedia({identity:{pub:'self',backend:'webcrypto',sign:async()=>'',verify:async()=>true},send:()=>{},onChange:()=>{},onError:()=>{}});
  const member=pub=>({pub,inVoice:false,sharing:false,canSpeak:true,canScreen:true,muted:false});m.syncMembers([member('self'),member('known')]);
  for(let i=0;i<80;i++)await m.handleSignal({kind:'candidate',from:'known',to:'self',candidate:{candidate:'candidate:'+i,sdpMLineIndex:0}});
  await m.handleSignal({kind:'candidate',from:'not-member',to:'self',candidate:{candidate:'candidate:extra'}});
  const bounded=m.earlyCandidates.get('known')?.length===64&&!m.earlyCandidates.has('not-member');m.syncMembers([member('self')]);const cleared=m.earlyCandidates.size===0;m.dispose();return bounded&&cleared;
 }));
 console.log('P2P simultaneous voice ordering checks passed:',n);
}finally{await browser.close();}
