import { CuePlayer } from '../features/sounds/cuePlayer';
import { clampSoundVolume,type CueName } from '../features/sounds/cueSynth';
export type CallTone='accepted'|'ended'|'rejected'|'error';
export type CallLoopTone='incoming'|'outgoing';
const player=new CuePlayer(2);
let loopTimer:number|null=null;
const LOOP_CUE:Record<CallLoopTone,CueName>={incoming:'callIncoming',outgoing:'callOutgoing'};
const CALL_CUE:Record<CallTone,CueName>={accepted:'callAccepted',ended:'callEnded',rejected:'callRejected',error:'callError'};
export function unlockCallAudio():void{player.unlock();}
export function stopCallLoop():void{if(loopTimer!==null&&typeof window!=='undefined')window.clearInterval(loopTimer);loopTimer=null;player.stop();}
export function startCallLoop(kind:CallLoopTone,volume:number):void{
  stopCallLoop();const level=clampSoundVolume(volume);if(!level||typeof window==='undefined')return;
  const play=()=>player.play(LOOP_CUE[kind],level);play();loopTimer=window.setInterval(play,kind==='incoming'?2400:4000);
}
export function playCallTone(tone:CallTone,volume:number):void{stopCallLoop();player.play(CALL_CUE[tone],volume);}
export function disposeCallAudio():void{stopCallLoop();player.dispose();}
