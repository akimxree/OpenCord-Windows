// Actual Chromium RemoteDescription/ICE operations, not a mock state machine.
// Local loopback only; fake capture device and no external STUN/TURN.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.OPENCORD_URL||'http://127.0.0.1:15642/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-features=WebRtcHideLocalIpsWithMdns']});
try {
  const context=await browser.newContext({permissions:['microphone']});const page=await context.newPage();
  await page.goto(base,{waitUntil:'domcontentloaded'});
  const result=await page.evaluate(async()=>{
    const {DirectCallNegotiation}=await import('/src/hooks/callNegotiation.ts');
    const checks=[];const check=(name,value)=>{if(!value)throw new Error(name);checks.push(name);};
    const {directCallIceConfiguration}=await import('/src/hooks/callIceConfig.ts');
    const stun=[{urls:['stun:127.0.0.1:9','stuns:127.0.0.1:9']}];
    const turn=[{urls:'stun:127.0.0.1:9'},{urls:['turn:127.0.0.1:9?transport=tcp'],username:'synthetic-fixture',credential:'synthetic-fixture'}];
    check('STUN-only keeps existing candidate pool',directCallIceConfiguration(stun).iceCandidatePoolSize===4&&directCallIceConfiguration(stun).iceServers===stun);
    check('TURN and TURNS in either URL shape disable eager candidate pool',directCallIceConfiguration(turn).iceCandidatePoolSize===0&&directCallIceConfiguration([{urls:'turns:127.0.0.1:9',username:'fixture',credential:'fixture'}]).iceCandidatePoolSize===0&&directCallIceConfiguration([{urls:['STUN:127.0.0.1:9','TURN:127.0.0.1:9'],username:'fixture',credential:'fixture'}]).iceCandidatePoolSize===0);
    // Real Chromium config inspection, no remote server: a loopback-only
    // dummy relay is never contacted because no offer is created at pool0.
    const relayPc=new RTCPeerConnection(directCallIceConfiguration(turn));const directPc=new RTCPeerConnection(directCallIceConfiguration([]));
    check('actual RTC configuration confirms TURN pool zero, STUN path four',relayPc.getConfiguration().iceCandidatePoolSize===0&&directPc.getConfiguration().iceCandidatePoolSize===4);
    relayPc.close();directPc.close();check('both actual configuration-test peer connections close',relayPc.connectionState==='closed'&&directPc.connectionState==='closed');
    const read=async predicate=>{const end=performance.now()+15000;while(!predicate()){if(performance.now()>end)throw new Error('Timed out waiting for real WebRTC state');await new Promise(r=>setTimeout(r,25));}};
    const errors=[];const live=()=>{};const bind=()=>{};
    const create=async()=>{
      const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});
      const ag=new DirectCallNegotiation(false),bg=new DirectCallNegotiation(true);
      const micA=await navigator.mediaDevices.getUserMedia({audio:true}),micB=await navigator.mediaDevices.getUserMedia({audio:true});
      micA.getTracks().forEach(t=>a.addTrack(t,micA));micB.getTracks().forEach(t=>b.addTrack(t,micB));
      a.addTransceiver('video',{direction:'sendrecv'});b.addTransceiver('video',{direction:'sendrecv'});
      const channel=a.createDataChannel('synthetic-call');let other;const received=[];
      b.ondatachannel=e=>{other=e.channel;other.onmessage=m=>received.push(m.data);};
      const route=(from,to,gate)=>{from.onicecandidate=e=>{if(e.candidate)void gate.enqueue(()=>gate.receiveCandidate(to,e.candidate.toJSON(),live)).catch(e=>errors.push(String(e)));};};
      route(a,b,bg);route(b,a,ag);
      return {a,b,ag,bg,channel,get other(){return other;},received,close(){a.close();b.close();micA.getTracks().forEach(t=>t.stop());micB.getTracks().forEach(t=>t.stop());}};
    };
    const p=await create();
    try {
      let firstOffer;let firstAnswers=[];
      await p.ag.enqueue(()=>p.ag.makeOffer(p.a,false,live,async x=>{firstOffer=x;}));
      check('initial offer carries generation',firstOffer.offerId&&firstOffer.offerSequence===1);
      await p.bg.enqueue(()=>p.bg.receiveOffer(p.b,firstOffer,live,bind,async x=>{firstAnswers.push(x);}));
      check('duplicate offer resends exact answer, no SDP reapplication',await p.bg.enqueue(()=>p.bg.receiveOffer(p.b,firstOffer,live,bind,async x=>{firstAnswers.push(x);}))===false&&JSON.stringify(firstAnswers[0])===JSON.stringify(firstAnswers[1]));
      const accepted=await Promise.all(firstAnswers.map(x=>p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,x,live,bind))));
      check('duplicate answer stable: one application only',accepted.filter(Boolean).length===1&&p.a.signalingState==='stable');
      check('different sibling answer for settled offer cannot mutate PC',await p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,{...firstAnswers[0],sdp:firstAnswers[0].sdp+'\r\n'},live,bind))===false);
      await read(()=>p.a.connectionState==='connected'&&p.b.connectionState==='connected'&&p.channel.readyState==='open'&&p.other?.readyState==='open');
      p.channel.send('before-restart');await read(()=>p.received.includes('before-restart'));
      check('both real peers connect and transfer data',p.a.connectionState==='connected'&&p.b.connectionState==='connected');
      let glareA,glareB;let answers=[];
      await Promise.all([p.ag.enqueue(()=>p.ag.makeOffer(p.a,true,live,async x=>{glareA=x;})),p.bg.enqueue(()=>p.bg.makeOffer(p.b,true,live,async x=>{glareB=x;}))]);
      check('simultaneous real ICE restart offers',p.a.signalingState==='have-local-offer'&&p.b.signalingState==='have-local-offer'&&glareA.offerSequence===2&&glareB.offerSequence===1);
      check('late old answer cannot apply to current restart',await p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,firstAnswers[0],live,bind))===false&&p.a.signalingState==='have-local-offer');
      const ignored=await p.ag.enqueue(()=>p.ag.receiveOffer(p.a,glareB,live,bind,async()=>{throw new Error('Impolite peer answered collision');}));
      check('caller keeps offer on glare',ignored===false&&p.a.signalingState==='have-local-offer');
      const rolled=await p.bg.enqueue(()=>p.bg.receiveOffer(p.b,glareA,live,bind,async x=>{answers.push(x);}));
      check('callee rolls back and answers caller generation',rolled&&answers[0].offerId===glareA.offerId&&p.b.signalingState==='stable');
      check('late answer for rolled-back offer ignored',await p.bg.enqueue(()=>p.bg.receiveAnswer(p.b,{...firstAnswers[0],offerId:glareB.offerId,offerSequence:glareB.offerSequence},live,bind))===false);
      await p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,answers[0],live,bind));
      check('restart answer applied only once',await p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,answers[0],live,bind))===false&&p.a.signalingState==='stable');
      check('late old offer does not restart the callee',await p.bg.enqueue(()=>p.bg.receiveOffer(p.b,firstOffer,live,bind,async()=>{throw new Error('Unexpected stale answer');}))===false);
      check('late duplicate ignored collision offer cannot reopen negotiation',await p.ag.enqueue(()=>p.ag.receiveOffer(p.a,glareB,live,bind,async()=>{throw new Error('Unexpected collision answer');}))===false);
      await read(()=>p.a.connectionState==='connected'&&p.b.connectionState==='connected'&&p.channel.readyState==='open');
      p.channel.send('after-glare');await read(()=>p.received.includes('after-glare'));
      check('real connection remains usable after glare',p.a.signalingState==='stable'&&p.b.signalingState==='stable');
      let realError=false;try{await p.ag.enqueue(()=>p.ag.receiveAnswer(p.a,{type:'offer',sdp:answers[0].sdp},live,bind));}catch{realError=true;}
      check('invalid answer type still errors',realError);
      await new Promise(r=>setTimeout(r,300));check('no ICE operation errors',errors.length===0);
    }finally{p.close();}
    const legacy=await create();
    try {
      let offer,answers=[];
      await legacy.ag.enqueue(()=>legacy.ag.makeOffer(legacy.a,false,live,async x=>{offer={type:x.type,sdp:x.sdp};}));
      await legacy.bg.enqueue(()=>legacy.bg.receiveOffer(legacy.b,offer,live,bind,async x=>{answers.push(x);}));
      await legacy.bg.enqueue(()=>legacy.bg.receiveOffer(legacy.b,offer,live,bind,async x=>{answers.push(x);}));
      await legacy.ag.enqueue(()=>legacy.ag.receiveAnswer(legacy.a,answers[0],live,bind));
      check('legacy no-ID duplicate answer is idempotent',await legacy.ag.enqueue(()=>legacy.ag.receiveAnswer(legacy.a,answers[1],live,bind))===false&&legacy.a.signalingState==='stable');
      await read(()=>legacy.a.connectionState==='connected'&&legacy.b.connectionState==='connected');
      check('legacy uncorrelated handshake remains compatible',legacy.a.connectionState==='connected'&&legacy.b.connectionState==='connected');
      // Actual old implementation has no offer ID, calls setRemoteDescription
      // even with a local offer, and Chromium auto-rolls back. The new
      // callee must not also roll back and produce crossed legacy answers.
      let newOffer;const oldOffer=await legacy.a.createOffer({iceRestart:true});await legacy.a.setLocalDescription(oldOffer);
      await legacy.bg.enqueue(()=>legacy.bg.makeOffer(legacy.b,true,live,async x=>{newOffer=x;}));
      check('mixed old/new glare retains new callee offer',await legacy.bg.enqueue(()=>legacy.bg.receiveOffer(legacy.b,{type:oldOffer.type,sdp:oldOffer.sdp},live,bind,async()=>{throw new Error('New callee incorrectly rolled back for legacy offer');}))===false&&legacy.b.signalingState==='have-local-offer');
      const oldBuffered=[];let oldReady=false;
      legacy.b.onicecandidate=e=>{if(e.candidate){if(oldReady)void legacy.a.addIceCandidate(e.candidate).catch(e=>errors.push(String(e)));else oldBuffered.push(e.candidate);}};
      await legacy.a.setRemoteDescription({type:'offer',sdp:newOffer.sdp});
      oldReady=true;for(const candidate of oldBuffered)await legacy.a.addIceCandidate(candidate);
      const oldAnswer=await legacy.a.createAnswer();await legacy.a.setLocalDescription(oldAnswer);
      check('legacy auto-rollback and answer settle mixed glare',await legacy.bg.enqueue(()=>legacy.bg.receiveAnswer(legacy.b,{type:oldAnswer.type,sdp:oldAnswer.sdp},live,bind))===true&&legacy.a.signalingState==='stable'&&legacy.b.signalingState==='stable');
      await read(()=>legacy.a.connectionState==='connected'&&legacy.b.connectionState==='connected');
      legacy.channel.send('mixed-glare');await read(()=>legacy.received.includes('mixed-glare'));
      check('mixed-generation restarted connection transfers data',legacy.a.connectionState==='connected'&&legacy.b.connectionState==='connected');
    }finally{legacy.close();}
    return checks;
  });
  assert.ok(result.length>=16);for(const item of result)console.log('PASS '+item);console.log(`${result.length} actual WebRTC negotiation checks passed`);
}finally{await browser.close();}
