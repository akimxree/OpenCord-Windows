// No realtime audio destination is played. Render actual OfflineAudioContext,
// then replace AudioContext with deterministic lifecycle/permission mocks.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const base=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--mute-audio']});
let count=0;const pass=(ok,label)=>{assert.ok(ok,label);count++;console.log('PASS '+label);};
try{
 const page=await browser.newPage();await page.route('**/sound061-fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Offline sound fixture</title>'}));await page.goto(new URL('/sound061-fixture.html',base).href);
 const analysis=await page.evaluate(async()=>{
  const {CUES,renderCue}=await import('/src/features/sounds/cueSynth.ts');const report=[];
  for(const name of Object.keys(CUES)){
    const rate=48000,samples=renderCue(name,rate);const offline=new OfflineAudioContext(1,samples.length,rate);const buffer=offline.createBuffer(1,samples.length,rate);buffer.getChannelData(0).set(samples);const source=offline.createBufferSource();source.buffer=buffer;source.connect(offline.destination);source.start();const rendered=(await offline.startRendering()).getChannelData(0);
    let peak=0,sum=0,maxJump=0;for(let i=0;i<rendered.length;i++){const value=rendered[i];if(!Number.isFinite(value))throw Error('Nonfinite sample');peak=Math.max(peak,Math.abs(value));sum+=value*value;if(i)maxJump=Math.max(maxJump,Math.abs(value-rendered[i-1]));}
    const edges=rendered[0]===0&&rendered.at(-1)===0;const first=rendered.subarray(0,Math.floor(rate*.001));const last=rendered.subarray(rendered.length-Math.floor(rate*.004));const edgePeak=Math.max(...first.map(Math.abs),...last.map(Math.abs));
    report.push({name,peak,rms:Math.sqrt(sum/rendered.length),duration:rendered.length/rate,maxJump,edges,edgePeak,expected:CUES[name].peak,stable:renderCue(name,rate).every((v,i)=>v===samples[i])});
  }return report;
 });
 for(const a of analysis){pass(a.edges&&a.edgePeak<.003&&a.peak<=a.expected+.000001&&a.peak>0&&a.rms>0&&a.maxJump<.03&&a.stable,`${a.name}: ${Math.round(a.duration*1000)} ms, peak ${a.peak.toFixed(3)}, RMS ${a.rms.toFixed(3)}, smooth edges`);}
 const by=Object.fromEntries(analysis.map(a=>[a.name,a]));
 pass(by.callIncoming.duration<.85&&by.callOutgoing.duration<=1.001&&by.callAccepted.duration<.31&&by.callEnded.duration<.43&&by.messageOutgoing.duration<.081,'all cues retain or shorten existing timing');
 pass(4*Math.max(...analysis.filter(x=>!x.name.startsWith('call')).map(x=>x.peak))+2*Math.max(...analysis.filter(x=>x.name.startsWith('call')).map(x=>x.peak))<1,'worst nominal simultaneous UI/call mix remains below clipping');
 const result=await page.evaluate(async isAndroid=>{window.__androidSoundFixture=isAndroid;
  const contexts=[],intervals=new Map();let next=1,mode='running',now=0;const OriginalDateNow=Date.now;Date.now=()=>now;
  const originalInterval=window.setInterval,originalClear=window.clearInterval;
  window.setInterval=(cb,ms)=>{const id=next++;intervals.set(id,{cb,ms});return id;};window.clearInterval=id=>intervals.delete(id);
  class FakeParam{value=1;sets=[];ramps=[];setValueAtTime(v,t){this.value=v;this.sets.push([v,t]);}cancelScheduledValues(){}linearRampToValueAtTime(v,t){this.ramps.push([v,t]);}}
  class FakeSource{buffer=null;onended=null;started=false;stops=[];disconnected=false;connect(node){this.gain=node;}start(){this.started=true;}stop(t){this.stops.push(t);}disconnect(){this.disconnected=true;}end(){this.onended?.();}}
  class FakeGain{gain=new FakeParam();disconnected=false;connect(){}disconnect(){this.disconnected=true;}}
  class FakeContext{state=mode;currentTime=1;sampleRate=48000;destination={};sources=[];gains=[];buffers=[];resumes=0;resumeResolver=null;constructor(){contexts.push(this);}createBuffer(c,n,r){const b={data:new Float32Array(n),sampleRate:r,getChannelData(){return this.data;}};this.buffers.push(b);return b;}createBufferSource(){const s=new FakeSource();this.sources.push(s);return s;}createGain(){const g=new FakeGain();this.gains.push(g);return g;}resume(){this.resumes++;return new Promise(resolve=>{this.resumeResolver=()=>{this.state='running';resolve();};});}close(){this.state='closed';return Promise.resolve();}}
  Object.defineProperty(window,'AudioContext',{value:FakeContext,configurable:true});
  const ui=await import('/src/features/sounds/uiSounds.ts');const call=await import('/src/hooks/callSounds.ts');const yes={volume:.5,categories:{messages:true,notifications:true,files:true,errors:true}};const checks=[];const check=(condition,label)=>{if(!condition)throw Error(label);checks.push(label);};
  ui.playUiSound('notification',yes,false);ui.playUiSound('notification',{...yes,categories:{...yes.categories,notifications:false}},true);ui.playUiSound('messageOutgoing',{...yes,volume:0},true);check(contexts.length===0,'mute/category/zero volume do not open audio context');
  ui.playUiSound('messageIncoming',yes,true);const u=contexts.at(-1);check(u.sources.length===1&&u.gains[0].gain.sets[0][0]===.5,'UI configured volume scales exact playback gain');u.sources[0].end();check(u.sources[0].disconnected&&u.gains[0].disconnected,'natural end disconnects both nodes');
  ui.playUiSound('messageIncoming',yes,true);check(u.buffers.length===1,'cue buffer cached instead of re-synthesizing');
  for(let i=0;i<20;i++)ui.playUiSound('notification',yes,true);check(u.sources.filter(s=>s.started&&!s.disconnected).length===4,'message flood bounded to four active UI voices');
  ui.disposeUiSounds();check(u.state==='closed'&&u.sources.every(s=>s.disconnected)&&u.gains.every(g=>g.disconnected),'UI disposal closes context and clears every active node');
  call.startCallLoop('incoming',.75);let c=contexts.at(-1);check(c!==u&&intervals.size===1&&[...intervals.values()][0].ms===2400&&c.sources.length===1,'incoming cadence and separate audio context preserved');
  c.sources[0].end();[...intervals.values()][0].cb();check(c.sources.length===2,'next incoming loop tick schedules one fresh buffer source');
  call.startCallLoop('outgoing',.6);check(intervals.size===1&&[...intervals.values()][0].ms===4000&&c.sources.length===3&&c.sources[1].stops.length===1&&c.gains[1].gain.ramps[0][0]===0,'switching ringback fades prior loop, preserves 4 second cadence');
  call.playCallTone('accepted',.5);check(intervals.size===0&&c.sources.length===4&&c.sources[2].stops.length===1,'accepted tone stops ringback before cue');
  call.stopCallLoop();check(c.sources[3].stops.length===1,'call stop cancels active confirmation cue');for(let i=0;i<20;i++)call.playCallTone('ended',.5);check(c.sources.filter(s=>!s.disconnected).length<=2,'rapidly superseded call tones cannot stack fading nodes');call.disposeCallAudio();check(c.state==='closed'&&c.sources.every(s=>s.disconnected),'call disposal releases all nodes');
  call.startCallLoop('incoming',0);check(intervals.size===0,'muted ringtone creates no timer or context');
  // Android waiting cue must never stop the ongoing incoming loop. Windows
  // has no waiting event in the caller API; the implementation is shared.
  if(window.__androidSoundFixture===true){mode='running';call.startCallLoop('incoming',.75);const waitingContext=contexts.at(-1),before=waitingContext.sources.length;call.playCallTone('waiting',.5);check(intervals.size===1&&waitingContext.sources.length===before+1,'Android waiting cue does not interrupt incoming loop');call.disposeCallAudio();}
  mode='suspended';now=1000;ui.playUiSound('notification',yes,true);const blocked=contexts.at(-1);for(let i=0;i<100;i++)ui.playUiSound('notification',yes,true);check(blocked.resumes===1&&blocked.sources.length===0,'autoplay block attempts one resume even during 100-notification flood');now=1500;blocked.resumeResolver();await Promise.resolve();await Promise.resolve();await Promise.resolve();check(blocked.sources.length===0,'late unlock never replays stale alert');
  ui.playUiSound('messageOutgoing',yes,true);check(blocked.sources.length===1,'notification works after explicit unlock');ui.disposeUiSounds();
  mode='suspended';now=2000;call.startCallLoop('incoming',.7);c=contexts.at(-1);call.stopCallLoop();c.resumeResolver();await Promise.resolve();await Promise.resolve();await Promise.resolve();check(c.sources.length===0&&intervals.size===0,'stopped suspended ringtone never starts after permission resumes');call.disposeCallAudio();
  mode='running';Date.now=OriginalDateNow;window.setInterval=originalInterval;window.clearInterval=originalClear;return checks;
 },process.env.OPENCORD_SOUND_ANDROID==='1');
 for(const label of result)pass(true,label);
 console.log('Offline sound polish: '+count+' checks passed');
}finally{await browser.close();}
