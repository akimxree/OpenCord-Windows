import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { type ScheduledDraft, type ScheduledMessage, type ScheduledState } from './types';

export type ScheduleDispatch = (row: ScheduledMessage) => Promise<void>;
type ScheduleContext = { accountId:string|null; scopeKey:string; directOnline:boolean; communityRoomId:string|null; dispatchDirect:ScheduleDispatch; dispatchCommunity?:ScheduleDispatch };
const targetAvailable=(row:ScheduledMessage,directOnline:boolean,roomId:string|null):boolean=>row.state==='active'&&row.nextDueAt!==null&&(row.target.kind==='direct'?directOnline:row.target.roomId===roomId);
export const scheduleEligible=(row:ScheduledMessage,now:number,directOnline:boolean,roomId:string|null):boolean=>{
  if(!targetAvailable(row,directOnline,roomId)||row.nextDueAt===null||row.nextDueAt>now)return false;
  const o=row.occurrence;
  return !o||o.retryAt<=now&&(o.leaseUntil===null||o.leaseUntil<=now);
};

/** Dispatch from this installation only; native owns durable claims and revisions. */
export function useScheduledMessages(context:ScheduleContext) {
  const latest=useRef(context);latest.current=context;
  const [items,setItems]=useState<ScheduledMessage[]>([]);
  const [loading,setLoading]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const rows=useRef<ScheduledMessage[]>([]);
  const ready=useRef(false), busy=useRef<object|null>(null), epoch=useRef(0), refreshSequence=useRef(0);
  const scopeRef=useRef(context.scopeKey);scopeRef.current=context.scopeKey;
  const current=(key:string,id:string,gen:number)=>scopeRef.current===key&&latest.current.accountId===id&&epoch.current===gen;
  const hasActiveTarget=items.some(row=>targetAvailable(row,context.directOnline,context.dispatchCommunity?context.communityRoomId:null));
  const wakeKey=JSON.stringify(items.filter(row=>targetAvailable(row,context.directOnline,context.dispatchCommunity?context.communityRoomId:null)).map(row=>[row.id,row.revision,row.nextDueAt,row.occurrence?.retryAt,row.occurrence?.leaseUntil]));
  const assign=(next:ScheduledMessage[])=>{rows.current=next;setItems(next);};
  const merge=(row:ScheduledMessage)=>{
    const existing=rows.current.find(value=>value.id===row.id);
    if(existing&&existing.revision>row.revision)return;
    assign([...rows.current.filter(value=>value.id!==row.id),row]);
  };
  const refresh=useCallback(async()=>{
    const {accountId,scopeKey}=latest.current;if(!accountId)return;
    const gen=epoch.current,seq=++refreshSequence.current;
    try{const values=await invoke<ScheduledMessage[]>('scheduled_list',{accountId});if(!Array.isArray(values))throw Error('Invalid local schedule list');if(!current(scopeKey,accountId,gen)||seq!==refreshSequence.current)return;assign(values);ready.current=true;setLoadError(false);}
    catch{if(current(scopeKey,accountId,gen)&&seq===refreshSequence.current){ready.current=false;setLoadError(true);}}
    finally{if(current(scopeKey,accountId,gen)&&seq===refreshSequence.current)setLoading(false);}
  },[]);
  useEffect(()=>{
    ++epoch.current;++refreshSequence.current;ready.current=false;busy.current=null;assign([]);setLoadError(false);setLoading(Boolean(latest.current.accountId));
    if(latest.current.accountId)void refresh();
    return()=>{++epoch.current;++refreshSequence.current;ready.current=false;};
  },[context.scopeKey,context.accountId,refresh]);
  useEffect(()=>{
    if(!context.accountId)return;
    const onWake=()=>{if(document.visibilityState==='visible'&&!busy.current)void refresh();};
    window.addEventListener('focus',onWake);document.addEventListener('visibilitychange',onWake);
    const poll=hasActiveTarget?window.setInterval(()=>{if(!busy.current)void refresh();},30_000):null;
    return()=>{window.removeEventListener('focus',onWake);document.removeEventListener('visibilitychange',onWake);if(poll!==null)window.clearInterval(poll);};
  },[context.accountId,context.scopeKey,hasActiveTarget,refresh]);

  const mutate=async(command:string,args:Record<string,unknown>,removeId?:string)=>{
    const {accountId,scopeKey}=latest.current;if(!accountId||!ready.current)throw Error('Schedule unavailable');
    const gen=epoch.current;++refreshSequence.current;
    try{
      const result=await invoke<ScheduledMessage|void>(command,{...args,accountId});
      if(!current(scopeKey,accountId,gen))throw Error('Account changed');
      if(removeId)assign(rows.current.filter(row=>row.id!==removeId));else if(result)merge(result);
      void refresh();
    }catch(error){if(current(scopeKey,accountId,gen))void refresh();throw error;}
  };
  const tick=useCallback(async()=>{
    const ctx=latest.current;if(!ctx.accountId||!ready.current||busy.current)return;
    const room=ctx.dispatchCommunity?ctx.communityRoomId:null;
    if(!rows.current.some(row=>scheduleEligible(row,Date.now(),ctx.directOnline,room)))return;
    const id=ctx.accountId,key=ctx.scopeKey,gen=epoch.current;const token={};busy.current=token;
    try{
      const row=await invoke<ScheduledMessage|null>('scheduled_claim_due',{accountId:id,directOnline:ctx.directOnline,communityRoomId:room});
      if(!current(key,id,gen)||!row?.occurrence?.claimId)return;
      ++refreshSequence.current;merge(row);
      const claim={accountId:id,id:row.id,expectedRevision:row.revision,clientId:row.occurrence.clientId,claimId:row.occurrence.claimId};
      let confirmed=false;
      try{
        const live=latest.current;
        if(row.target.kind==='direct'){if(!live.directOnline)throw Error('Offline');await live.dispatchDirect(row);}
        else{if(!live.dispatchCommunity||live.communityRoomId!==row.target.roomId)throw Error('Community unavailable');await live.dispatchCommunity(row);}
        confirmed=true;
      }catch{/* Native queue uses a bounded, generic failure marker; never store user data or raw errors. */}
      if(!current(key,id,gen))return;
      const updated=await invoke<ScheduledMessage>(confirmed?'scheduled_mark_sent':'scheduled_mark_failed',confirmed?claim:{...claim,error:'Delivery was not confirmed.'});
      if(current(key,id,gen)){++refreshSequence.current;merge(updated);}
    }catch{/* A successfully sent but unacknowledged claim will be retried with the identical client ID after the lease. */}
    finally{if(busy.current===token)busy.current=null;if(current(key,id,gen))void refresh();}
  },[refresh]);
  useEffect(()=>{if(!context.accountId||!hasActiveTarget)return;const timer=window.setInterval(()=>void tick(),1250);void tick();return()=>window.clearInterval(timer);},[context.accountId,context.scopeKey,context.directOnline,context.communityRoomId,hasActiveTarget,wakeKey,tick]);
  return {items,loading,loadError,refresh,create:(draft:ScheduledDraft)=>mutate('scheduled_create',{draft}),edit:(row:ScheduledMessage,draft:ScheduledDraft)=>mutate('scheduled_update',{id:row.id,expectedRevision:row.revision,draft}),setState:(row:ScheduledMessage,state:Exclude<ScheduledState,'completed'>)=>mutate('scheduled_set_state',{id:row.id,expectedRevision:row.revision,state}),remove:(row:ScheduledMessage)=>mutate('scheduled_delete',{id:row.id,expectedRevision:row.revision},row.id)};
}