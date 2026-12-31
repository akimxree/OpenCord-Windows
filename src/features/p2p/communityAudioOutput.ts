import { useCallback, useEffect, useRef, useState } from 'react';

// A community output is a playback-element preference, never a Windows
// system default or the independently configured direct-call output.
export type SinkAudioElement=HTMLAudioElement & {sinkId?:string;setSinkId?:(id:string)=>Promise<void>};
type Output={id:string;label:string};
export type CommunityOutputWarning='removed'|'failed'|'defaultFailed'|'enumeration'|'';

export function useCommunityAudioOutput(inVoice:boolean){
  const [enumerationSupported]=useState(()=>typeof navigator.mediaDevices?.enumerateDevices==='function');
  const [supported]=useState(()=>typeof HTMLMediaElement!=='undefined'&&typeof (HTMLMediaElement.prototype as SinkAudioElement).setSinkId==='function'&&typeof navigator.mediaDevices?.enumerateDevices==='function');
  const [outputs,setOutputs]=useState<Output[]>([]);
  const [inputs,setInputs]=useState<Output[]>([]);const [loaded,setLoaded]=useState(false);
  const [selected,setSelected]=useState('');
  const [warning,setWarning]=useState<CommunityOutputWarning>('');
  const selectedRef=useRef('');const listRef=useRef<Output[]>([]);const revision=useRef(0);
  const choose=useCallback((id:string)=>{
    if(!supported||(id&&!listRef.current.some(device=>device.id===id)))return;
    selectedRef.current=id;setSelected(id);setWarning('');
  },[supported]);
  const failed=useCallback((id:string)=>{
    if(selectedRef.current!==id)return;
    if(id){selectedRef.current='';setSelected('');setWarning('failed');}
    else setWarning('defaultFailed');
  },[]);
  const refresh=useCallback(async()=>{
    if(!enumerationSupported)return;
    const request=++revision.current;
    try{
      const available=await navigator.mediaDevices.enumerateDevices();
      if(request!==revision.current)return;
      const seen=new Set<string>();const next:Output[]=[];
      for(const device of available){
        if(device.kind!=='audiooutput'||!device.deviceId||device.deviceId==='default'||seen.has(device.deviceId))continue;
        seen.add(device.deviceId);next.push({id:device.deviceId,label:device.label});
      }
      const inputSeen=new Set<string>();const nextInputs:Output[]=[];
      for(const device of available){if(device.kind!=='audioinput'||!device.deviceId||device.deviceId==='default'||inputSeen.has(device.deviceId))continue;inputSeen.add(device.deviceId);nextInputs.push({id:device.deviceId,label:device.label});}
      listRef.current=next;setOutputs(next);setInputs(nextInputs);setLoaded(true);
      if(selectedRef.current&&!next.some(device=>device.id===selectedRef.current)){
        selectedRef.current='';setSelected('');setWarning('removed');
      }else setWarning(current=>current==='enumeration'?'':current);
    }catch{
      if(request!==revision.current)return;
      listRef.current=[];setOutputs([]);setInputs([]);setLoaded(false);selectedRef.current='';setSelected('');setWarning('enumeration');
    }
  },[enumerationSupported]);
  useEffect(()=>{
    if(!enumerationSupported)return;
    const devices=navigator.mediaDevices;const change=()=>void refresh();
    void refresh();devices.addEventListener?.('devicechange',change);
    return()=>{revision.current++;devices.removeEventListener?.('devicechange',change);};
  },[refresh,enumerationSupported]);
  // Granting microphone permission may reveal output device names/IDs.
  useEffect(()=>{if(inVoice)void refresh();},[inVoice,refresh]);
  return {supported,enumerationSupported,loaded,inputs,outputs,selected,warning,choose,failed,refresh};
}
