import { useLayoutEffect, useRef, useState } from 'react';
import { Film, LoaderCircle, Play } from 'lucide-react';
import type { Attachment } from './types';
import type { PlaybackBinding } from './sequentialPlayback';
import { loadRecordedVideo } from './recordedVideo';
import { MediaPlayer } from '../../components/ui/MediaPlayer';
import { t } from '../../localization';

// A large video has no eager data URL or decoded blob in chat history. There
// is at most one loaded large clip per active sequence/surface.
export function DeferredRecordedVideo({attachment,accountId,playback}:{attachment:Attachment;accountId:string;playback?:PlaybackBinding}) {
  const [url,setUrl]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(false);
  const currentUrl=useRef(''), generation=useRef(0), live=useRef(false);
  const release=()=>{generation.current++;if(currentUrl.current)URL.revokeObjectURL(currentUrl.current);currentUrl.current='';if(live.current){setUrl('');setLoading(false);setError(false);}};
  useLayoutEffect(()=>{
    live.current=true;setUrl(currentUrl.current);setLoading(false);setError(false);
    const load=async(isCurrent:()=>boolean)=>{
      const attempt=++generation.current;setLoading(true);setError(false);
      try{
        const value=await loadRecordedVideo(attachment,accountId);
        if(!live.current||attempt!==generation.current||!isCurrent()){URL.revokeObjectURL(value);return;}
        if(currentUrl.current)URL.revokeObjectURL(currentUrl.current);currentUrl.current=value;setUrl(value);
      }catch(error){if(live.current&&attempt===generation.current&&isCurrent())setError(true);throw error;}
      finally{if(live.current&&attempt===generation.current)setLoading(false);}
    };
    const unregister=playback?.controller.registerLazy(playback,load,release);
    return ()=>{live.current=false;unregister?.();release();};
  },[attachment.id,accountId,playback?.controller,playback?.scope,playback?.id]);
  if(url)return <MediaPlayer className="attachment-video-preview" src={url} kind="video" label={attachment.originalFilename} playback={playback}/>;
  return <div className="recorded-video-deferred"><button type="button" className="oc-btn" disabled={!playback||loading} onClick={()=>playback?.controller.request(playback)} aria-label={t('gallery.previewNamed',{name:attachment.originalFilename})}>{loading?<LoaderCircle size={16}/>:<><Film size={16}/><Play size={14}/></>} {loading?t('common.loading'):t('gallery.preview')}</button>{error&&<small role="alert">{t('gallery.previewError')}</small>}</div>;
}
