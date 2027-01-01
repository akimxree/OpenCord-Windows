// Remote input remains a single ordered, signed HTTP request at a time.
// This helper controls only local timing/coalescing. It never advances a
// sequence number, authorizes an action or sends anything itself.
export type RemoteInputAction = Record<string, unknown>;
const MIN_SEND_INTERVAL_MS=16;
type Flight={epoch:number;action:RemoteInputAction;startedAt:number};
type Result={ok:boolean;rateLimited:boolean};
export type RemoteInputOutcome='sent'|'retry'|'stop'|'stale';

export class RemoteInputPacing {
  private epoch=-1;
  private nextSendAt=0;
  private consecutiveFailures=0;
  private pinned:RemoteInputAction|null=null;
  // Called at the same instant the owning session revokes/clears its queue.
  // No old action remains pinned while awaiting a late transport ACK.
  reset(epoch:number):void{
    this.epoch=epoch;this.nextSendAt=0;this.consecutiveFailures=0;this.pinned=null;
  }
  private enter(epoch:number):void{
    if(this.epoch!==epoch)this.reset(epoch);
  }
  enqueue(queue:RemoteInputAction[],action:RemoteInputAction,epoch:number):void{
    this.enter(epoch);
    const last=queue.length-1;
    // Never replace an action that has been attempted, even after an
    // ambiguous failed acknowledgement. The retry keeps exact action/seq.
    const firstUnsent=this.pinned!==null&&queue[0]===this.pinned?1:0;
    if(action.kind==='mouseMove'&&last>=firstUnsent&&queue[last].kind==='mouseMove')queue[last]=action;
    else queue.push(action);
  }
  wait(epoch:number,now:number):number{
    this.enter(epoch);return Math.max(0,this.nextSendAt-now);
  }
  begin(epoch:number,action:RemoteInputAction,now:number):Flight{
    this.enter(epoch);
    // The owning queue never removes its front until a successful ACK.
    // Retain the same object on a retry, independent of newer input.
    if(this.pinned===null)this.pinned=action;
    return {epoch,action:this.pinned,startedAt:now};
  }
  finish(flight:Flight,result:Result,now:number):RemoteInputOutcome{
    if(flight.epoch!==this.epoch||flight.action!==this.pinned)return 'stale';
    if(result.ok){
      this.consecutiveFailures=0;this.pinned=null;
      // Space request starts, not ACK + interval. A slow HTTP round trip
      // already consumed this interval; still never have >1 request in flight.
      this.nextSendAt=flight.startedAt+MIN_SEND_INTERVAL_MS;
      return 'sent';
    }
    this.consecutiveFailures++;
    if(result.rateLimited){
      this.nextSendAt=now+Math.min(2000,250*2**Math.min(3,this.consecutiveFailures-1));
      return 'retry';
    }
    if(this.consecutiveFailures>=6)return 'stop';
    this.nextSendAt=now+Math.min(2000,250*this.consecutiveFailures);
    return 'retry';
  }
}
