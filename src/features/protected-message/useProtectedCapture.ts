import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
export function useProtectedCapture(needed:boolean){
 const [ready,setReady]=useState(false),[shown,setShown]=useState(document.visibilityState==='visible');const serial=useRef<Promise<void>>(Promise.resolve()),generation=useRef(0);
 useEffect(()=>{const visibility=()=>setShown(document.visibilityState==='visible');document.addEventListener('visibilitychange',visibility);let active=true;let stop:(()=>void)|undefined;void listen('protected-capture-hide',()=>setShown(false)).then(unlisten=>{if(active)stop=unlisten;else unlisten();}).catch(()=>{});window.addEventListener('focus',visibility);return()=>{active=false;stop?.();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',visibility);};},[]);
 useEffect(()=>{const epoch=++generation.current;setReady(false);const enabled=needed&&shown;serial.current=serial.current.catch(()=>{}).then(async()=>{if(generation.current!==epoch)return;try{const ok=await invoke<boolean>('protected_capture_set',{enabled});if(generation.current===epoch&&enabled&&ok===true)setReady(true);}catch{/* fail closed */}});return()=>{++generation.current;serial.current=serial.current.catch(()=>{}).then(async()=>{try{await invoke('protected_capture_set',{enabled:false});}catch{}});};},[needed,shown]);return needed&&shown&&ready;
}
