import { useCallback,useRef,useState,type SetStateAction } from 'react';
/** UI revision tracks explicit actions even if a dialog is closed/reopened on
 * the same message and React batches the visible state back to the same value. */
export function useVersionedState<T>(initial:T){
  const [value,setValue]=useState(initial),revision=useRef(0);
  const set=useCallback((next:SetStateAction<T>)=>{revision.current++;setValue(next);},[]);
  return [value,set,revision] as const;
}
export type MutationScope={owner:string;authEpoch:number;authOperation:number;conversation:string;navigation:number;surface:number};
type Kind='edit'|'delete';
type Ticket={key:string;token:symbol;scope:MutationScope};
/** One in-flight operation per message, account session and mutation kind.
 * Navigation does not permit duplicate writes; it does invalidate UI effects. */
export class MessageMutationGate {
  private pending=new Map<string,symbol>();
  begin(kind:Kind,id:string,scope:MutationScope):Ticket|null{
    const key=JSON.stringify([scope.owner,scope.authEpoch,scope.authOperation,scope.conversation,kind,id]);
    if(this.pending.has(key)||this.pending.size>=64)return null;
    const token=Symbol();this.pending.set(key,token);return {key,token,scope:{...scope}};
  }
  current(ticket:Ticket,live:MutationScope|null):boolean{
    const before=ticket.scope;return !!live&&this.pending.get(ticket.key)===ticket.token&&before.owner===live.owner&&before.authEpoch===live.authEpoch&&before.authOperation===live.authOperation&&before.conversation===live.conversation&&before.navigation===live.navigation&&before.surface===live.surface;
  }
  finish(ticket:Ticket):void{if(this.pending.get(ticket.key)===ticket.token)this.pending.delete(ticket.key);}
}
