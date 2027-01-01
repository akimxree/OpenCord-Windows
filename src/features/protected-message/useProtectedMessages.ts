import { useCallback, useEffect, useRef, useState } from 'react';
import { protectedMediaClaim, protectedMetadata, protectedTextOpen, type ProtectedMetadata, type ProtectedMediaResult, type ProtectedTextResult } from './protectedClient';
import { protectedMessageExpired, type MessageLifecycle } from './types';
import { createProtectedExpiryClock } from './expiryClock';

export type ProtectedChatRef={id:string;mine:boolean;deletedAt?:string|null;messageLifecycle?:MessageLifecycle|null};
export type ProtectedTextState={state:'loading'|'ready'|'unavailable';text?:string;expiresAt?:string};
export type ProtectedView={id:string;media:ProtectedMediaResult};
type Context={ownerId:string|null;conversationId:string|null;scopeKey:string;messages:ProtectedChatRef[];visible:boolean;exposureReady?:boolean;clock?:()=>number};
type State={scope:string;texts:Record<string,ProtectedTextState>;metadata:Record<string,ProtectedMetadata>;viewer:ProtectedView|null;busy:string|null;claimError:boolean};
const empty=(scope:string):State=>({scope,texts:{},metadata:{},viewer:null,busy:null,claimError:false});
const liveRef=(item:ProtectedChatRef,now:number)=>Boolean(item.messageLifecycle&&!item.deletedAt&&!protectedMessageExpired(item.messageLifecycle,now));

/** Keeps decrypted TTL text and view-once Blob deliberately separate from ordinary history/outbox. */
export function useProtectedMessages(ctx:Context){
 const [documentShown,setDocumentShown]=useState(()=>document.visibilityState==='visible');
 useEffect(()=>{const update=()=>setDocumentShown(document.visibilityState==='visible');document.addEventListener('visibilitychange',update);window.addEventListener('focus',update);return()=>{document.removeEventListener('visibilitychange',update);window.removeEventListener('focus',update);};},[]);
 const visible=ctx.visible&&documentShown,exposureReady=visible&&(ctx.exposureReady??visible);
 const localClock=useRef<(()=>number)|null>(null);if(!localClock.current)localClock.current=createProtectedExpiryClock();
 const activeClock=useRef(ctx.clock??localClock.current);activeClock.current=ctx.clock??localClock.current;const effectiveNow=()=>activeClock.current();
 const active=useRef({...ctx,visible,exposureReady});active.current={...ctx,visible,exposureReady};
 const [state,setState]=useState<State>(()=>empty(ctx.scopeKey)); const stateRef=useRef(state);stateRef.current=state;
 const [now,setNow]=useState(effectiveNow),nowRef=useRef(now);nowRef.current=now;
 const consumed=useRef(new Set<string>()),consumedScope=useRef(ctx.scopeKey);if(consumedScope.current!==ctx.scopeKey){consumedScope.current=ctx.scopeKey;consumed.current.clear();}
 const epoch=useRef(0),exposureEpoch=useRef(0),working=useRef(new Set<string>()),queue=useRef(new Map<string,'text'|'meta'>());
 const oldExposure=useRef({scope:ctx.scopeKey,ready:exposureReady});if(oldExposure.current.scope!==ctx.scopeKey||oldExposure.current.ready!==exposureReady){++exposureEpoch.current;oldExposure.current={scope:ctx.scopeKey,ready:exposureReady};}
 const pendingRequests=useRef(new Map<string,Promise<ProtectedTextResult|ProtectedMetadata>>());
 const change=(scope:string,fn:(current:State)=>State)=>setState(current=>current.scope===scope?fn(current):current);
 const same=(scope:string,gen:number)=>active.current.scopeKey===scope&&epoch.current===gen;
 const sameExposure=(scope:string,gen:number,lease:number)=>same(scope,gen)&&exposureEpoch.current===lease&&active.current.exposureReady===true;
 const currentRef=(id:string)=>active.current.messages.find(message=>message.id===id);
 const operationContext=(id:string)=>{const a=active.current;if(!a.ownerId||!a.conversationId)throw Error('Protected context unavailable');return {ownerId:a.ownerId,conversationId:a.conversationId,messageId:id};};
 useEffect(()=>{++epoch.current;queue.current.clear();working.current.clear();setState(empty(ctx.scopeKey));setNow(effectiveNow());return()=>{++epoch.current;queue.current.clear();working.current.clear();};},[ctx.scopeKey,visible]);
 useEffect(()=>{if(!exposureReady){for(const [id,kind] of queue.current)if(kind==='text')queue.current.delete(id);change(ctx.scopeKey,s=>({...s,texts:{},viewer:null,busy:null,claimError:false}));}},[ctx.scopeKey,exposureReady]);
 const drain=useCallback(async()=>{
   const context=active.current;if(!context.visible||!context.ownerId||!context.conversationId)return;
   const scope=context.scopeKey,gen=epoch.current;
   while(same(scope,gen)&&working.current.size<2&&queue.current.size){
     const next=queue.current.entries().next().value as [string,'text'|'meta']|undefined;if(!next)break;
     const [id,kind]=next;queue.current.delete(id);const item=currentRef(id);if(!item||!liveRef(item,effectiveNow())||kind==='text'&&!active.current.exposureReady)continue;const lease=exposureEpoch.current;
     working.current.add(id);if(kind==='text')change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'loading'}}}));
     void (async()=>{
       try{
         const requestKey=`${scope}:${kind}:${id}${kind==='text'?':'+lease:''}`;
         let pending=pendingRequests.current.get(requestKey);
         if(!pending){
           pending=kind==='text'?protectedTextOpen(operationContext(id)):protectedMetadata(operationContext(id));
           pendingRequests.current.set(requestKey,pending);
           const remove=()=>{if(pendingRequests.current.get(requestKey)===pending)pendingRequests.current.delete(requestKey);};
           void pending.then(remove,remove);
         }
         if(kind==='text'){
           const result=await pending as ProtectedTextResult;
           if(sameExposure(scope,gen,lease)&&currentRef(id)&&liveRef(currentRef(id)!,effectiveNow())&&typeof result.content==='string'&&Number.isFinite(Date.parse(result.expiresAt))&&Date.parse(result.expiresAt)>effectiveNow())change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'ready',text:result.content,expiresAt:result.expiresAt}}}));
         }else{
           const metadata=await pending as ProtectedMetadata;
           if(same(scope,gen)&&currentRef(id)&&!consumed.current.has(id)&&metadata.messageId===id&&metadata.conversationId===context.conversationId&&metadata.messageLifecycle?.kind==='view_once'&&metadata.messageLifecycle.mediaKind===currentRef(id)?.messageLifecycle?.mediaKind)change(scope,s=>({...s,metadata:{...s.metadata,[id]:metadata}}));
         }
       }catch{/* Do not copy raw native errors, encrypted envelope data or account secrets into the UI. */if(sameExposure(scope,gen,lease)&&kind==='text')change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'unavailable'}}}));}
       finally{if(same(scope,gen)){working.current.delete(id);if(kind==='text'&&active.current.exposureReady&&lease!==exposureEpoch.current&&currentRef(id)&&liveRef(currentRef(id)!,effectiveNow()))queue.current.set(id,'text');void drain();}}
     })();
   }
 },[]);
 const key=ctx.messages.filter(m=>m.messageLifecycle).map(m=>`${m.id}:${m.deletedAt??''}:${m.messageLifecycle?.kind??''}:${m.messageLifecycle?.expiresAt??''}:${m.messageLifecycle?.consumedAt??''}`).join('|');
 useEffect(()=>{
   if(!visible||!ctx.ownerId||!ctx.conversationId)return;const s=stateRef.current.scope===ctx.scopeKey?stateRef.current:empty(ctx.scopeKey);
   for(const item of ctx.messages.slice(-100)){
     if(!liveRef(item,effectiveNow())||working.current.has(item.id))continue;
     if(item.messageLifecycle?.kind==='ttl'&&exposureReady&&!s.texts[item.id])queue.current.set(item.id,'text');
     if(item.messageLifecycle?.kind==='view_once'&&!item.mine&&!s.metadata[item.id])queue.current.set(item.id,'meta');
   }
   void drain();
 },[ctx.scopeKey,visible,exposureReady,key,drain]);
 useEffect(()=>{
   if(!visible)return;let timer:number|undefined;
   // Only live TTL countdowns need a 1s cadence. One-view metadata and viewers
   // schedule their exact next expiry; permanent, deleted and hidden rows are idle.
   const expiry=(value:string|null|undefined)=>value==null?Infinity:(Number.isFinite(Date.parse(value))?Date.parse(value):-Infinity);
   let firstTick=true;const protectedExpiryTick=()=>{const n=effectiveNow(),items=new Map(active.current.messages.filter(m=>m.messageLifecycle).map(item=>[item.id,item])),current=stateRef.current;let next=Infinity,countdown=false,hasTimed=false,crossed=false;
     const consider=(at:number)=>{if(at!==Infinity)hasTimed=true;if(at>n&&Number.isFinite(at))next=Math.min(next,at);else if(Number.isFinite(at)&&at>nowRef.current)crossed=true;};
     for(const item of items.values()){const life=item.messageLifecycle!;const at=expiry(life.expiresAt);if(at!==Infinity)hasTimed=true;if(!liveRef(item,n)){if(Number.isFinite(at)&&at<=n&&at>nowRef.current)crossed=true;continue;}consider(at);if(life.kind==='ttl'&&at>n&&Number.isFinite(at))countdown=true;}
     for(const [id,value] of Object.entries(current.texts))if(items.has(id)&&liveRef(items.get(id)!,n))consider(expiry(value.expiresAt));
     for(const [id,meta] of Object.entries(current.metadata))if(items.has(id)&&liveRef(items.get(id)!,n)&&!meta.deletedAt&&!meta.messageLifecycle.consumedAt)consider(expiry(meta.messageLifecycle.expiresAt));
     const viewerItem=current.viewer?items.get(current.viewer.id):undefined;
     if(viewerItem){consider(expiry(viewerItem.messageLifecycle?.expiresAt));consider(expiry(current.metadata[viewerItem.id]?.messageLifecycle.expiresAt));}
     if(hasTimed&&(firstTick||countdown||crossed))setNow(n);firstTick=false;
     change(active.current.scopeKey,s=>{
       let textChanged=false,metaChanged=false;const texts={...s.texts},metadata={...s.metadata};
       for(const id of Object.keys(texts)){const item=items.get(id);if(!item||!liveRef(item,n)||expiry(texts[id].expiresAt)<=n){delete texts[id];textChanged=true;}}
       for(const [id,meta] of Object.entries(metadata)){const item=items.get(id);if((meta.readyToOpen||meta.availableOnDevice)&&(!item||!liveRef(item,n)||meta.deletedAt||protectedMessageExpired(meta.messageLifecycle,n))){metadata[id]={...meta,readyToOpen:false,availableOnDevice:false};metaChanged=true;}}
       const viewer=s.viewer;const item=viewer?items.get(viewer.id):undefined;const shouldClose=Boolean(viewer&&(!item||item.deletedAt&&!item.messageLifecycle?.consumedAt||expiry(item.messageLifecycle?.expiresAt)<=n||expiry(s.metadata[viewer.id]?.messageLifecycle.expiresAt)<=n));
       return textChanged||metaChanged||shouldClose?{...s,texts,metadata,viewer:shouldClose?null:viewer}:s;
     });
     if(Number.isFinite(next))timer=window.setTimeout(protectedExpiryTick,Math.max(1,Math.min(next-n,countdown||viewerItem?1000:60_000)));
   };
   protectedExpiryTick();return()=>{if(timer!==undefined)window.clearTimeout(timer);};
 },[ctx.scopeKey,visible,key,state.viewer?.id,state.metadata,state.texts]);
 const refresh=async(id:string)=>{const item=currentRef(id);if(!item||!liveRef(item,effectiveNow()))return;const scope=active.current.scopeKey;change(scope,s=>{const texts={...s.texts},metadata={...s.metadata};delete texts[id];delete metadata[id];return {...s,texts,metadata};});if(!working.current.has(id))queue.current.set(id,item.messageLifecycle?.kind==='ttl'?'text':'meta');void drain();};
 const claim=async(id:string)=>{
   const a=active.current,item=currentRef(id),s=stateRef.current;const scope=a.scopeKey,gen=epoch.current,lease=exposureEpoch.current,kind=item?.messageLifecycle?.mediaKind;
   if(!a.visible||!a.exposureReady||consumed.current.has(id)||!item||!liveRef(item,effectiveNow())||item.mine||item.messageLifecycle?.kind!=='view_once'||!kind||s.scope!==scope||s.busy||!s.metadata[id]?.availableOnDevice||s.metadata[id]?.readyToOpen!==true||protectedMessageExpired(s.metadata[id]?.messageLifecycle,effectiveNow()))throw Error('Protected view unavailable');
   // Synchronous ref gate prevents a second click before React commits state.
   stateRef.current={...s,busy:id,claimError:false};change(scope,value=>({...value,busy:id,claimError:false}));
   try{
     const result=await protectedMediaClaim(operationContext(id),kind);
     if(active.current.scopeKey===scope)consumed.current.add(id);
     const current=currentRef(id),metadataExpiry=stateRef.current.metadata[id]?.messageLifecycle.expiresAt;if(!sameExposure(scope,gen,lease)||!active.current.visible||!current||current.deletedAt&&!current.messageLifecycle?.consumedAt||current.messageLifecycle?.kind!=='view_once'||current.messageLifecycle.mediaKind!==kind||current.messageLifecycle.expiresAt&&Date.parse(current.messageLifecycle.expiresAt)<=effectiveNow()||metadataExpiry&&(!Number.isFinite(Date.parse(metadataExpiry))||Date.parse(metadataExpiry)<=effectiveNow()))throw Error('Protected context changed');
     change(scope,value=>({...value,metadata:{...value.metadata,[id]:{...value.metadata[id],readyToOpen:false,availableOnDevice:false,messageLifecycle:{...value.metadata[id].messageLifecycle,consumedAt:new Date().toISOString()}}},viewer:{id,media:result},busy:null}));
   }catch(error){if(same(scope,gen)){change(scope,value=>({...value,busy:null,claimError:true}));void refresh(id);}throw error;}
 };
 const displayed=state.scope===ctx.scopeKey&&visible?exposureReady?state:{...state,texts:{},viewer:null,busy:null,claimError:false}:empty(ctx.scopeKey);
 return {...displayed,now,refresh,claim,closeViewer:()=>change(ctx.scopeKey,value=>({...value,viewer:null})),clearClaimError:()=>change(ctx.scopeKey,value=>({...value,claimError:false}))};
}