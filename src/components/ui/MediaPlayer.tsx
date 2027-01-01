import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, LoaderCircle, Maximize, Minimize, Pause, Play, RotateCw } from 'lucide-react';
import { useLocale } from '../../localization';
import './MediaPlayer.css';
import type { PlaybackBinding } from '../../features/chat/sequentialPlayback';

type Props = {
  src: string;
  kind: 'audio' | 'video';
  className?: string;
  label?: string;
  durationHint?: number;
  onError?: () => void;
  playback?: PlaybackBinding;
};

function timeLabel(seconds: number): string {
  if (!Number.isFinite(seconds)) return '–:––';
  const value = Math.max(0, Math.floor(seconds));
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
}

/** One application-owned, keyboard-operable player. Never requests a native
 * WebView controls overlay. Fullscreen falls back to a portal when unavailable. */
export function MediaPlayer({ src, kind, className = '', label, durationHint, onError, playback }: Props) {
  const locale = useLocale();
  const copy = locale === 'ru' ? {
    play:'Воспроизвести', pause:'Пауза', seek:'Позиция воспроизведения', full:'На весь экран', exit:'Свернуть видео',
    loading:'Загрузка', error:'Не удалось воспроизвести файл', retry:'Повторить', audio:'Аудиозапись', video:'Видео',
  } : {
    play:'Play', pause:'Pause', seek:'Playback position', full:'Fullscreen', exit:'Exit fullscreen',
    loading:'Loading', error:'Unable to play this file', retry:'Retry', audio:'Audio recording', video:'Video',
  };
  const media = useRef<HTMLMediaElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const resume = useRef<{position:number;playing:boolean} | null>(null);
  const [playing,setPlaying]=useState(false);
  const [duration,setDuration]=useState(Number.NaN);
  const [position,setPosition]=useState(0);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [fallbackFull,setFallbackFull]=useState(false);
  const [nativeFull,setNativeFull]=useState(false);
  const name=label||copy[kind];
  useLayoutEffect(()=>{const node=media.current;return playback&&node?playback.controller.register(playback,node):undefined;},[playback?.controller,playback?.scope,playback?.id,src,fallbackFull]);

  useEffect(()=>{
    resume.current=null;
    setPlaying(false);setDuration(Number.NaN);setPosition(0);setLoading(true);setError(false);
    setFallbackFull(false);
  },[src]);
  useEffect(()=>{
    const sync=()=>setNativeFull(document.fullscreenElement===surface.current);
    document.addEventListener('fullscreenchange',sync);
    return()=>document.removeEventListener('fullscreenchange',sync);
  },[]);
  const readDuration=(node:HTMLMediaElement)=>{
    if(Number.isFinite(node.duration)&&node.duration>0) return node.duration;
    if(node.seekable.length) {
      const end=node.seekable.end(node.seekable.length-1);
      if(Number.isFinite(end)&&end>0) return end;
    }
    return Number.isFinite(durationHint)&&Number(durationHint)>0 ? Number(durationHint) : Number.NaN;
  };
  const update=()=>{
    const node=media.current;
    if(!node)return;
    const value=readDuration(node);
    if(Number.isFinite(value))setDuration(value);
    setPosition(Number.isFinite(node.currentTime)?node.currentTime:0);
  };
  const failure=()=>{
    if(media.current)playback?.controller.interrupted(media.current);
    setLoading(false);setPlaying(false);setError(true);onError?.();
  };
  const play=async()=>{
    const node=media.current;if(!node)return;
    if(!node.paused){playback?.controller.interrupted(node);node.pause();return;}
    if(playback&&!playback.controller.begin(playback,node))return;
    if(node.ended)node.currentTime=0;
    try{await node.play();}catch(e){if(media.current===node&&!(e instanceof DOMException&&e.name==='AbortError'))failure();}
  };
  const ready=()=>{
    const node=media.current;if(!node)return;
    setLoading(false);setError(false);update();
    const snapshot=resume.current;
    if(snapshot){
      resume.current=null;
      try{node.currentTime=snapshot.position;}catch{/* non-seekable source */}
      if(snapshot.playing&&(!playback||playback.controller.begin(playback,node)))void node.play().catch(failure);
    }
  };
  const seek=(value:number)=>{
    const node=media.current;if(!node||!Number.isFinite(value))return;
    if(Number.isFinite(node.duration)&&value>=node.duration-.10)playback?.controller.interrupted(node);
    try{node.currentTime=Math.max(0,value);setPosition(node.currentTime);}catch{/* live/unseekable source */}
  };
  const switchFallback=(open:boolean)=>{
    const node=media.current;
    resume.current=node?{position:node.currentTime,playing:!node.paused}:null;
    node?.pause();setFallbackFull(open);
  };
  const fullscreen=async()=>{
    if(fallbackFull){switchFallback(false);return;}
    const target=surface.current;if(!target)return;
    if(document.fullscreenElement===target){
      try{await document.exitFullscreen();}catch{/* no-op */}return;
    }
    if(typeof target.requestFullscreen==='function'){
      try{await target.requestFullscreen();if(document.fullscreenElement===target)return;}catch{/* Android WebViews often disable this API */}
    }
    switchFallback(true);
  };
  useEffect(()=>{
    if(!fallbackFull)return;
    surface.current?.focus({preventScroll:true});
    const listener=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();switchFallback(false);return;}
      if(e.key==='Tab'){
        const controls=Array.from(surface.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled])')??[]);
        const first=controls[0],last=controls[controls.length-1];
        if(!first||!last)return;
        if(e.shiftKey&&(document.activeElement===first||document.activeElement===surface.current)){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
        e.stopImmediatePropagation();
      }
    };
    // Capture before the parent dialog's focus trap and Escape listener;
    // the fullscreen player is a portal, not a child of that focus scope.
    document.addEventListener('keydown',listener,true);
    return()=>document.removeEventListener('keydown',listener,true);
  },[fallbackFull]);
  const events={
    onLoadedMetadata:ready,onDurationChange:update,onTimeUpdate:update,onCanPlay:()=>setLoading(false),
    onSeeking:()=>{const node=media.current;if(node&&Number.isFinite(node.duration)&&node.currentTime>=node.duration-.10)playback?.controller.interrupted(node);},
    onWaiting:()=>setLoading(true),onPlaying:()=>{setPlaying(true);setLoading(false);},
    onPause:()=>{setPlaying(false);const node=media.current;if(node&&!node.ended)playback?.controller.interrupted(node);},
    onEnded:()=>{setPlaying(false);update();const node=media.current;if(node&&playback)playback.controller.ended(playback,node,!fallbackFull&&!nativeFull);},onError:failure,
  };
  const finite=Number.isFinite(duration)&&duration>0;
  const full=fallbackFull||nativeFull;
  const content=<div ref={surface} className={`oc-media-player oc-media-player--${kind}${full?' is-fullscreen':''} ${className}`.trim()}
    role="group" aria-label={name} tabIndex={0} onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key===' '||event.key==='Enter')){event.preventDefault();void play();}}}>
    {kind==='video'?<div className="oc-media-player__picture">
      <video ref={node=>{media.current=node;}} src={src} preload="metadata" playsInline {...events} aria-label={name}/>
      {loading&&!error&&<span className="oc-media-player__video-status" aria-label={copy.loading}><LoaderCircle size={20}/></span>}
    </div>:<audio ref={node=>{media.current=node;}} src={src} preload="metadata" {...events}/>}
    <div className="oc-media-player__controls">
      <button type="button" className="oc-media-player__play" title={playing?copy.pause:copy.play} aria-label={playing?copy.pause:copy.play} disabled={error} onClick={()=>void play()}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>
      <div className="oc-media-player__timeline">
        <input aria-label={copy.seek} type="range" min={0} max={finite?duration:1} step={0.05} value={finite?Math.min(duration,position):0} style={{'--oc-range-progress': String(finite&&duration>0?Math.min(100,Math.max(0,position/duration*100)):0)+'%'} as CSSProperties} disabled={!finite||error} onChange={event=>seek(Number(event.target.value))}/>
        <span className="oc-media-player__time">{timeLabel(position)} <span aria-hidden="true">/</span> {timeLabel(duration)}</span>
      </div>
      {kind==='video'&&<button type="button" className={`oc-media-player__fullscreen${fallbackFull?' oc-dialog__close':''}`} aria-label={full?copy.exit:copy.full} title={full?copy.exit:copy.full} onClick={()=>void fullscreen()}>{full?<Minimize size={18}/>:<Maximize size={18}/>}</button>}
    </div>
    {loading&&kind==='audio'&&!error&&<span className="oc-media-player__status" role="status"><LoaderCircle size={13}/>{copy.loading}</span>}
    {error&&<div className="oc-media-player__status is-error" role="alert"><AlertCircle size={16}/><span>{copy.error}</span><button type="button" onClick={()=>{setError(false);setLoading(true);media.current?.load();}}><RotateCw size={15}/>{copy.retry}</button></div>}
  </div>;
  if(fallbackFull)return createPortal(<div className="oc-media-player__fullscreen-backdrop oc-modal-backdrop" role="dialog" aria-modal="true" aria-label={copy.full}>{content}</div>,document.body);
  return content;
}