/** Recorded media expiry is finite only for one-view entries. Ordinary media
 * uses the signed NEVER sentinel and must not schedule an idle UI timer. */
const NEVER=253_402_300_799_999;
export const RECORDED_EXPIRY_RECHECK_MS=60_000;
type Entry={viewOnce:boolean;expiresAt:number};
function deadline(entry:Entry):number|null{
  if(!entry.viewOnce)return null;
  return Number.isSafeInteger(entry.expiresAt)&&entry.expiresAt>=0&&entry.expiresAt<NEVER?entry.expiresAt:0;
}
export function recordedExpiryDeadlines(entries:readonly Entry[],dialog?:Entry|null,viewer?:Entry|null):number[]{
  return [...new Set([...entries,...(dialog?[dialog]:[]),...(viewer?[viewer]:[])].map(deadline).filter((value):value is number=>value!==null))].sort((a,b)=>a-b);
}
export function pruneExpiredRecorded<T extends Entry>(entries:T[],now:number):T[]{
  const expired=(entry:T)=>{const end=deadline(entry);return end!==null&&end<=now;};
  return entries.some(expired)?entries.filter(entry=>!expired(entry)):entries;
}
/** Local monotonic floor: a wall-clock rollback must not extend an already
 * granted view. Wall time still wins after sleep or a forward clock change. */
export function createRecordedExpiryClock(wall:()=>number=Date.now,mono:()=>number=()=>performance.now()):()=>number{
  let floor=wall(),last=mono();return()=>{const next=mono();floor=Math.max(floor+Math.max(0,next-last),wall());last=next;return Math.floor(floor);};
}
type Clock={now:()=>number;visible:()=>boolean;set:(fn:()=>void,delay:number)=>number;clear:(id:number)=>void};
/** Only finite deadlines schedule a timeout. Wakeups before the actual expiry
 * (e.g. bounded clock-change checks) never call React state setters. On hide,
 * cancel the timeout; the caller rechecks synchronously on becoming visible. */
export function scheduleRecordedExpiry(deadlines:readonly number[],onExpired:(now:number)=>void,clock:Clock){
  let pending=[...new Set(deadlines)].filter(Number.isSafeInteger).sort((a,b)=>a-b),timer:number|null=null,disposed=false;
  const cancel=()=>{if(timer!==null)clock.clear(timer);timer=null;};
  const recheck=()=>{
    cancel();if(disposed||!clock.visible()||!pending.length)return;
    const now=clock.now();const previous=pending.length;pending=pending.filter(end=>end>now);
    if(pending.length!==previous)onExpired(now);
    if(pending.length&&!disposed&&clock.visible())timer=clock.set(recheck,Math.max(1,Math.min(RECORDED_EXPIRY_RECHECK_MS,pending[0]-now)));
  };
  recheck();return {recheck,dispose:()=>{disposed=true;pending=[];cancel();}};
}
