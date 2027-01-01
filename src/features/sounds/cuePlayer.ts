import { clampSoundVolume, renderCue, type CueName } from './cueSynth';

type Playing={source:AudioBufferSourceNode;gain:GainNode;stopping:boolean};
const RELEASE_SECONDS=.008;
// Separate instances for UI and calling remain routed to their own existing
// AudioContext destinations. No microphone, capture or call audio routing.
export class CuePlayer {
  private context:AudioContext|null=null;
  private buffers=new Map<CueName,AudioBuffer>();
  private playing=new Set<Playing>();
  private generation=0;
  private resumePending:Promise<void>|null=null;
  private deferredResume:Promise<void>|null=null;
  private deferred:{ctx:AudioContext;cue:CueName;level:number;started:number;generation:number}|null=null;
  constructor(private readonly maxActive:number){}
  private getContext():AudioContext|null{
    if(typeof window==='undefined'||!window.AudioContext)return null;
    if(!this.context||this.context.state==='closed'){this.context=new window.AudioContext();this.buffers.clear();this.resumePending=null;this.deferredResume=null;this.deferred=null;}
    return this.context;
  }
  private resume(ctx:AudioContext):Promise<void>{
    if(ctx.state==='running')return Promise.resolve();
    if(this.resumePending)return this.resumePending;
    let pending:Promise<void>;
    try{pending=ctx.resume();}catch{return Promise.resolve();}
    const guarded=pending.catch(()=>undefined).finally(()=>{if(this.resumePending===guarded)this.resumePending=null;});
    this.resumePending=guarded;return guarded;
  }
  unlock():void{try{const ctx=this.getContext();if(ctx&&ctx.state!=='running')void this.resume(ctx);}catch{/* Sound must never break UI. */}}
  play(cue:CueName,volume:number):void{
    try{
      const level=clampSoundVolume(volume);if(!level)return;
      const ctx=this.getContext();if(!ctx)return;
      if(ctx.state==='running'){this.start(ctx,cue,level);return;}
      // A blocked autoplay resume may resolve after a later user gesture.
      // Do not queue old notification or ringing audio for that gesture.
      const pending=this.resume(ctx);this.deferred={ctx,cue,level,started:Date.now(),generation:this.generation};
      if(this.deferredResume===pending)return; // only one bounded deferred cue while autoplay is blocked.
      this.deferredResume=pending;
      void pending.then(()=>{if(this.deferredResume!==pending)return;this.deferredResume=null;const d=this.deferred;this.deferred=null;if(d&&this.context===d.ctx&&this.generation===d.generation&&d.ctx.state==='running'&&Date.now()-d.started<120){try{this.start(d.ctx,d.cue,d.level);}catch{/* audio is optional */}}});
    }catch{/* Sound must never break UI. */}
  }
  private start(ctx:AudioContext,cue:CueName,volume:number):void{
    if(ctx!==this.context||ctx.state!=='running')return;
    if([...this.playing].filter(p=>!p.stopping).length>=this.maxActive)return; // avoid stacking/cracking on floods.
    while(this.playing.size>=this.maxActive){const old=[...this.playing].find(p=>p.stopping);if(!old)return;try{old.source.stop();}catch{/* ended */}this.cleanup(old);}
    let buffer=this.buffers.get(cue);
    if(!buffer){const samples=renderCue(cue,ctx.sampleRate);buffer=ctx.createBuffer(1,samples.length,ctx.sampleRate);buffer.getChannelData(0).set(samples);this.buffers.set(cue,buffer);}
    const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=buffer;gain.gain.setValueAtTime(volume,ctx.currentTime);source.connect(gain);gain.connect(ctx.destination);
    const active:Playing={source,gain,stopping:false};this.playing.add(active);
    source.onended=()=>this.cleanup(active);
    try{source.start(ctx.currentTime);}catch(e){this.cleanup(active);throw e;}
  }
  private cleanup(p:Playing):void{this.playing.delete(p);p.source.onended=null;try{p.source.disconnect();}catch{/* disconnected */}try{p.gain.disconnect();}catch{/* disconnected */}}
  stop():void{
    this.generation++;this.deferred=null;
    const ctx=this.context;
    for(const p of this.playing){if(p.stopping)continue;p.stopping=true;try{
      if(ctx?.state==='running'){const now=ctx.currentTime;p.gain.gain.cancelScheduledValues(now);p.gain.gain.setValueAtTime(p.gain.gain.value,now);p.gain.gain.linearRampToValueAtTime(0,now+RELEASE_SECONDS);p.source.stop(now+RELEASE_SECONDS+.002);}
      else{p.source.stop();this.cleanup(p);}
    }catch{this.cleanup(p);}}
  }
  dispose():void{
    this.generation++;this.deferred=null;this.deferredResume=null;
    for(const p of [...this.playing]){try{p.source.stop();}catch{/* ended */}this.cleanup(p);}
    const ctx=this.context;this.context=null;this.buffers.clear();this.resumePending=null;
    if(ctx&&ctx.state!=='closed')try{void ctx.close().catch(()=>undefined);}catch{/* unavailable */}
  }
}
