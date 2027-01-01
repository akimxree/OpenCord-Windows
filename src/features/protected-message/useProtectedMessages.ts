import { useCallback, useEffect, useRef, useState } from 'react';
import { protectedMediaClaim, protectedMetadata, protectedTextOpen, type ProtectedMetadata, type ProtectedMediaResult, type ProtectedTextResult } from './protectedClient';
import { protectedMessageExpired, type MessageLifecycle } from './types';

export type ProtectedChatRef={id:string;mine:boolean;deletedAt?:string|null;messageLifecycle?:MessageLifecycle|null};
export type ProtectedTextState={state:'loading'|'ready'|'unavailable';text?:string;expiresAt?:string};
export type ProtectedView={id:string;media:ProtectedMediaResult};
type Context={ownerId:string|null;conversationId:string|null;scopeKey:string;messages:ProtectedChatRef[];visible:boolean};
type State={scope:string;texts:Record<string,ProtectedTextState>;metadata:Record<string,ProtectedMetadata>;viewer:ProtectedView|null;busy:string|null;claimError:boolean};
const empty=(scope:string):State=>({scope,texts:{},metadata:{},viewer:null,busy:null,claimError:false});
const liveRef=(item:ProtectedChatRef,now=Date.now())=>Boolean(item.messageLifecycle&&!item.deletedAt&&!protectedMessageExpired(item.messageLifecycle,now));

/** Keeps decrypted TTL text and view-once Blob deliberately separate from ordinary history/outbox. */
export function useProtectedMessages(ctx:Context){
 const active=useRef(ctx);active.current=ctx;
 const [state,setState]=useState<State>(()=>empty(ctx.scopeKey)); const stateRef=useRef(state);stateRef.current=state;
 const [now,setNow]=useState(Date.now);
 const consumed=useRef(new Set<string>()),consumedScope=useRef(ctx.scopeKey);if(consumedScope.current!==ctx.scopeKey){consumedScope.current=ctx.scopeKey;consumed.current.clear();}
 const epoch=useRef(0),working=useRef(new Set<string>()),queue=useRef(new Map<string,'text'|'meta'>());
 const pendingRequests=useRef(new Map<string,Promise<ProtectedTextResult|ProtectedMetadata>>());
 const change=(scope:string,fn:(current:State)=>State)=>setState(current=>current.scope===scope?fn(current):current);
 const same=(scope:string,gen:number)=>active.current.scopeKey===scope&&epoch.current===gen;
 const currentRef=(id:string)=>active.current.messages.find(message=>message.id===id);
 const operationContext=(id:string)=>{const a=active.current;if(!a.ownerId||!a.conversationId)throw Error('Protected context unavailable');return {ownerId:a.ownerId,conversationId:a.conversationId,messageId:id};};
 useEffect(()=>{++epoch.current;queue.current.clear();working.current.clear();setState(empty(ctx.scopeKey));setNow(Date.now());return()=>{++epoch.current;queue.current.clear();working.current.clear();};},[ctx.scopeKey,ctx.visible]);
 const drain=useCallback(async()=>{
   const context=active.current;if(!context.visible||!context.ownerId||!context.conversationId)return;
   const scope=context.scopeKey,gen=epoch.current;
   while(same(scope,gen)&&working.current.size<2&&queue.current.size){
     const next=queue.current.entries().next().value as [string,'text'|'meta']|undefined;if(!next)break;
     const [id,kind]=next;queue.current.delete(id);const item=currentRef(id);if(!item||!liveRef(item))continue;
     working.current.add(id);if(kind==='text')change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'loading'}}}));
     void (async()=>{
       try{
         const requestKey=`${scope}:${kind}:${id}`;
         let pending=pendingRequests.current.get(requestKey);
         if(!pending){
           pending=kind==='text'?protectedTextOpen(operationContext(id)):protectedMetadata(operationContext(id));
           pendingRequests.current.set(requestKey,pending);
           const remove=()=>{if(pendingRequests.current.get(requestKey)===pending)pendingRequests.current.delete(requestKey);};
           void pending.then(remove,remove);
         }
         if(kind==='text'){
           const result=await pending as ProtectedTextResult;
           if(same(scope,gen)&&currentRef(id)&&liveRef(currentRef(id)!)&&typeof result.content==='string'&&Number.isFinite(Date.parse(result.expiresAt))&&Date.parse(result.expiresAt)>Date.now())change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'ready',text:result.content,expiresAt:result.expiresAt}}}));
         }else{
           const metadata=await pending as ProtectedMetadata;
           if(same(scope,gen)&&currentRef(id)&&!consumed.current.has(id)&&metadata.messageId===id&&metadata.conversationId===context.conversationId&&metadata.messageLifecycle?.kind==='view_once'&&metadata.messageLifecycle.mediaKind===currentRef(id)?.messageLifecycle?.mediaKind)change(scope,s=>({...s,metadata:{...s.metadata,[id]:metadata}}));
         }
       }catch{/* Do not copy raw native errors, encrypted envelope data or account secrets into the UI. */if(same(scope,gen)&&kind==='text')change(scope,s=>({...s,texts:{...s.texts,[id]:{state:'unavailable'}}}));}
       finally{if(same(scope,gen)){working.current.delete(id);void drain();}}
     })();
   }
 },[]);
 const key=ctx.messages.map(m=>`${m.id}:${m.deletedAt??''}:${m.messageLifecycle?.kind??''}:${m.messageLifecycle?.expiresAt??''}:${m.messageLifecycle?.consumedAt??''}`).join('|');
 useEffect(()=>{
   if(!ctx.visible||!ctx.ownerId||!ctx.conversationId)return;const s=stateRef.current.scope===ctx.scopeKey?stateRef.current:empty(ctx.scopeKey);
   for(const item of ctx.messages.slice(-100)){
     if(!liveRef(item)||working.current.has(item.id))continue;
     if(item.messageLifecycle?.kind==='ttl'&&!s.texts[item.id])queue.current.set(item.id,'text');
     if(item.messageLifecycle?.kind==='view_once'&&!item.mine&&!s.metadata[item.id])queue.current.set(item.id,'meta');
   }
   void drain();
 },[ctx.scopeKey,ctx.visible,key,drain]);
 useEffect(()=>{
   const hasProtected=ctx.messages.some(item=>item.messageLifecycle);if(!hasProtected)return;
   const tick=()=>{const n=Date.now();setNow(n);const items=new Map(active.current.messages.map(item=>[item.id,item]));change(active.current.scopeKey,s=>{
     let textChanged=false;const texts={...s.texts};for(const id of Object.keys(texts)){const item=items.get(id);const expires=texts[id].expiresAt;if(!item||!liveRef(item,n)||expires&&Date.parse(expires)<=n){delete texts[id];textChanged=true;}}
     const viewer=s.viewer;const viewerItem=viewer?items.get(viewer.id):undefined;const shouldClose=Boolean(viewer&&(!viewerItem||viewerItem.deletedAt||viewerItem.messageLifecycle?.expiresAt&&Date.parse(viewerItem.messageLifecycle.expiresAt)<=n));return textChanged||shouldClose?{...s,texts,viewer:shouldClose?null:viewer}:s;
   });};tick();const id=window.setInterval(tick,1000);return()=>window.clearInterval(id);
 },[ctx.scopeKey,key]);
 const refresh=async(id:string)=>{const item=currentRef(id);if(!item||!liveRef(item))return;const scope=active.current.scopeKey;change(scope,s=>{const texts={...s.texts},metadata={...s.metadata};delete texts[id];delete metadata[id];return {...s,texts,metadata};});if(!working.current.has(id))queue.current.set(id,item.messageLifecycle?.kind==='ttl'?'text':'meta');void drain();};
 const claim=async(id:string)=>{
   const a=active.current,item=currentRef(id),s=stateRef.current;const scope=a.scopeKey,gen=epoch.current,kind=item?.messageLifecycle?.mediaKind;
   if(!a.visible||consumed.current.has(id)||!item||!liveRef(item)||item.mine||item.messageLifecycle?.kind!=='view_once'||!kind||s.scope!==scope||s.busy||!s.metadata[id]?.availableOnDevice||s.metadata[id]?.readyToOpen!==true)throw Error('Protected view unavailable');
   // Synchronous ref gate prevents a second click before React commits state.
   stateRef.current={...s,busy:id,claimError:false};change(scope,value=>({...value,busy:id,claimError:false}));
   try{
     const result=await protectedMediaClaim(operationContext(id),kind);
     if(!same(scope,gen)||!active.current.visible||!currentRef(id)||currentRef(id)?.deletedAt||currentRef(id)?.messageLifecycle?.mediaKind!==kind)throw Error('Protected context changed');
     consumed.current.add(id);change(scope,value=>({...value,metadata:{...value.metadata,[id]:{...value.metadata[id],readyToOpen:false,availableOnDevice:false,messageLifecycle:{...value.metadata[id].messageLifecycle,consumedAt:new Date().toISOString()}}},viewer:{id,media:result},busy:null}));
   }catch(error){if(same(scope,gen)){change(scope,value=>({...value,busy:null,claimError:true}));void refresh(id);}throw error;}
 };
 const visible=state.scope===ctx.scopeKey&&ctx.visible?state:empty(ctx.scopeKey);
 return {...visible,now,refresh,claim,closeViewer:()=>change(ctx.scopeKey,value=>({...value,viewer:null})),clearClaimError:()=>change(ctx.scopeKey,value=>({...value,claimError:false}))};
}