/** Original OpenCord interface cues. Small, deterministic, procedural mono
 * buffers; no media assets, network, random noise or long background music.
 * Frequencies are intentionally not a musical theme. Quiet partials and
 * raised-cosine edges give the UI a soft glass/graphite acoustic character. */
export type CueName='messageIncoming'|'messageOutgoing'|'notification'|'fileSuccess'|'sendError'|'callIncoming'|'callOutgoing'|'callAccepted'|'callEnded'|'callRejected'|'callError'|'callWaiting';
type Timbre='glass'|'soft'|'ring'|'muted';
type Pulse={offset:number;duration:number;frequency:number;level:number;timbre:Timbre;attack:number;release:number;decay:number;settle?:number};
type Cue={peak:number;pulses:readonly Pulse[]};
const pulse=(offset:number,duration:number,frequency:number,level:number,timbre:Timbre,attack:number,release:number,decay:number,settle=0):Pulse=>({offset,duration,frequency,level,timbre,attack,release,decay,settle});
// Retain the timing footprint of each existing action. Ring cadence remains
// controlled outside this module (incoming 2.4 s, outgoing 4 s).
export const CUES:Readonly<Record<CueName,Cue>>={
  messageIncoming:{peak:.115,pulses:[pulse(0,.19,620,.86,'glass',.012,.067,3.4,.009),pulse(.105,.235,790,.74,'glass',.013,.09,3.1,.007)]},
  messageOutgoing:{peak:.054,pulses:[pulse(0,.078,510,1,'soft',.009,.028,2.8,-.012)]},
  notification:{peak:.12,pulses:[pulse(0,.17,735,.81,'soft',.016,.054,2.2,.006),pulse(.12,.205,930,1,'glass',.016,.075,2.9,.008)]},
  fileSuccess:{peak:.095,pulses:[pulse(0,.13,465,.8,'soft',.01,.04,2.2),pulse(.105,.18,702,1,'glass',.015,.065,2.6,.005)]},
  sendError:{peak:.10,pulses:[pulse(0,.17,340,1,'muted',.015,.065,1.9,-.009),pulse(.145,.215,245,.76,'muted',.02,.08,2.3,-.008)]},
  callIncoming:{peak:.22,pulses:[pulse(0,.32,590,1,'glass',.018,.09,1.25,.006),pulse(.48,.32,720,.90,'glass',.018,.105,1.4,.006)]},
  callOutgoing:{peak:.18,pulses:[pulse(0,.97,420,1,'ring',.045,.16,.28,.003)]},
  callAccepted:{peak:.16,pulses:[pulse(0,.115,615,.77,'soft',.012,.036,1.8),pulse(.14,.155,865,1,'glass',.016,.052,2.4,.006)]},
  callEnded:{peak:.142,pulses:[pulse(0,.17,535,1,'soft',.014,.055,2.0,-.015),pulse(.2,.205,365,.72,'muted',.02,.074,2.3,-.008)]},
  callRejected:{peak:.15,pulses:[pulse(0,.22,390,1,'muted',.014,.085,1.9,-.013)]},
  callError:{peak:.146,pulses:[pulse(0,.155,275,1,'muted',.015,.05,1.8,-.008),pulse(.2,.195,215,.72,'muted',.017,.06,2.3,-.008)]},
  callWaiting:{peak:.09,pulses:[pulse(0,.12,745,1,'soft',.013,.044,2.5,.008)]},
};
const PARTIALS:Readonly<Record<Timbre,readonly [number,number,number][]>>={
  // ratio, relative amplitude, additional damping at high partials.
  glass:[[1,1,0],[2.012,.18,2.8],[2.81,.062,5.5],[3.67,.022,8]],
  soft:[[1,1,0],[1.998,.13,3.4],[2.995,.025,5]],
  ring:[[1,1,0],[1.12,.15,.6],[2,.085,2.6]],
  muted:[[1,1,0],[2,.14,3.5],[3,.035,5.5]],
};
const TAU=Math.PI*2;
const smooth=(x:number)=>.5-.5*Math.cos(Math.PI*Math.max(0,Math.min(1,x)));
export function renderCue(name:CueName,sampleRate:number):Float32Array {
  if(!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>192000)throw Error('Unsupported sound sample rate');
  const cue=CUES[name],duration=Math.max(...cue.pulses.map(p=>p.offset+p.duration));
  const result=new Float32Array(Math.ceil(sampleRate*duration)+1);
  for(const p of cue.pulses){
    const start=Math.round(p.offset*sampleRate),count=Math.round(p.duration*sampleRate),partials=PARTIALS[p.timbre];
    for(let i=0;i<count&&start+i<result.length;i++){
      const t=i/sampleRate,progress=t/p.duration;
      const envelope=smooth(t/p.attack)*smooth((p.duration-t)/p.release)*Math.exp(-p.decay*progress);
      // Small pitch settling softens the transient without a dramatic sweep.
      const phase=TAU*p.frequency*(t+(p.settle??0)*t*(1-progress));
      let value=0;for(const [ratio,amplitude,damping] of partials){if(p.frequency*ratio<sampleRate*.43)value+=amplitude*Math.exp(-damping*progress)*Math.sin(phase*ratio);}
      if(p.timbre==='ring')value*=.95+.05*Math.cos(TAU*3.1*t);
      result[start+i]+=p.level*envelope*value;
    }
  }
  // One normalization per cue, not per partial: documented worst-case peak.
  let peak=0;for(const value of result)peak=Math.max(peak,Math.abs(value));
  if(peak>0){const scale=cue.peak/peak;for(let i=0;i<result.length;i++)result[i]*=scale;}
  result[0]=0;result[result.length-1]=0;return result;
}
export function clampSoundVolume(volume:number):number{return Number.isFinite(volume)?Math.min(1,Math.max(0,volume)):0;}
