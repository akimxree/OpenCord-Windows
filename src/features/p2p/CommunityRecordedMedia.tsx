import { useLayoutEffect,useRef,useState } from 'react';
import { Film, LoaderCircle, Mic, Play } from 'lucide-react';
import { MediaPlayer } from '../../components/ui/MediaPlayer';
import { t } from '../../localization';
import { validOneViewBlob } from '../protected-message/types';
import type { PlaybackBinding } from '../chat/sequentialPlayback';

/** Structural UI adapter for the authenticated P2P recorded-media transport.
 * Metadata is never playable by itself; byte access must go through its session. */
export type CommunityRecordedEntry = {
  id:string;roomId:string;from:string;senderAccountId:string;name:string;
  kind:'audio'|'video'|'photo';mime:string;size:number;durationMs:number;viewOnce:boolean;
  ts:number;expiresAt:number;hostProof:string;sha256:string;
  consumedForMe?:boolean;forwarded?:{senderDisplayName:string|null};
};
export type CommunityRecordingTransport = {
  sendRecordedMedia:(blob:Blob,kind:'audio'|'video',durationMs:number,viewOnce:boolean)=>Promise<void>;
  openRecordedMedia:(id:string)=>Promise<Blob>;
  cancelRecordedMedia?:(id?:string)=>void;
  snapshotRecordedMedia?:()=>CommunityRecordedEntry[];
};
export type CommunityRecordingEvents = {
  onRecordedMedia?:(entry:CommunityRecordedEntry)=>void;
  onRecordedMediaExpired?:(ids:string[])=>void;
  onRecordedMediaConsumed?:(id:string)=>void;
};
export const protectedKind=(entry:CommunityRecordedEntry)=>entry.kind==='audio'?'voice' as const:entry.kind==='photo'?'photo' as const:'video' as const;
export const validRecordedBlob=(entry:CommunityRecordedEntry,blob:Blob)=>validOneViewBlob(blob,protectedKind(entry))&&blob.size===entry.size&&blob.type.split(';')[0].toLowerCase()===entry.mime.split(';')[0].toLowerCase();
export const recordingLabel=(entry:CommunityRecordedEntry)=>t(entry.kind==='audio'?'media.voice':'media.video');

/** Normal media lazy playback only. View-once cards never mount this component. */
export function CommunityRecordedMedia({entry,playback,open,cancel}:{entry:CommunityRecordedEntry;playback?:PlaybackBinding;open:(id:string)=>Promise<Blob>;cancel?:(id:string)=>void}){
  const [url,setUrl]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  const object=useRef(''),generation=useRef(0),live=useRef(false),pending=useRef(false);
  const api=useRef({open,cancel});api.current={open,cancel};
  const release=()=>{
    generation.current++;if(pending.current){pending.current=false;api.current.cancel?.(entry.id);}
    if(object.current)URL.revokeObjectURL(object.current);object.current='';
    if(live.current){setUrl('');setLoading(false);setError(false);}
  };
  useLayoutEffect(()=>{
    live.current=true;setUrl('');setLoading(false);setError(false);
    if(entry.viewOnce||!playback)return()=>{live.current=false;release();};
    const load=async(isCurrent:()=>boolean)=>{
      if(entry.viewOnce||entry.expiresAt<=Date.now())throw Error('Recording unavailable');
      const attempt=++generation.current;pending.current=true;setLoading(true);setError(false);
      try{
        const blob=await api.current.open(entry.id);
        if(!live.current||attempt!==generation.current||!isCurrent()||entry.expiresAt<=Date.now())return;
        if(!validRecordedBlob(entry,blob))throw Error('Invalid recording');
        const value=URL.createObjectURL(blob);
        if(object.current)URL.revokeObjectURL(object.current);
        object.current=value;setUrl(value);
      }catch(err){if(live.current&&attempt===generation.current&&isCurrent())setError(true);throw err;}
      finally{if(attempt===generation.current){pending.current=false;if(live.current)setLoading(false);}}
    };
    const unregister=playback.controller.registerLazy(playback,load,release);
    return()=>{live.current=false;unregister();release();};
  },[entry.id,entry.roomId,entry.viewOnce,entry.size,entry.mime,entry.expiresAt,playback?.controller,playback?.scope,playback?.id]);
  if(entry.viewOnce||entry.kind==='photo')return null;
  if(url)return <MediaPlayer src={url} kind={entry.kind} durationHint={entry.durationMs/1000} label={recordingLabel(entry)} playback={playback} className="p2p-recorded-player"/>;
  const Icon=entry.kind==='audio'?Mic:Film;
  return <div className="p2p-recorded-deferred"><button type="button" className="oc-btn" aria-label={t('gallery.previewNamed',{name:recordingLabel(entry)})} disabled={!playback||loading} onClick={()=>playback?.controller.request(playback)}>{loading?<LoaderCircle size={16}/>:<><Icon size={17}/><Play size={14}/></>} {loading?t('common.loading'):recordingLabel(entry)}</button>{error&&<small role="alert">{t('gallery.previewError')}</small>}</div>;
}