import React,{useState,useEffect} from 'react';
import{createRoot}from'react-dom/client';
import{useScheduledMessages}from'../src/features/scheduling/useScheduledMessages';
const qa=(window as any).qa;function Test(){const[ctx,setCtx]=useState(qa.context);const hook=useScheduledMessages({...ctx,dispatchDirect:async(row:any)=>qa.dispatch.push([ctx.accountId,row.id])});useEffect(()=>{qa.change=setCtx;qa.hook=hook;},[ctx,hook]);return <div>{hook.loading?'loading':hook.items.map(r=>r.id).join(',')}</div>;}createRoot(document.querySelector('#root')!).render(<Test/>);