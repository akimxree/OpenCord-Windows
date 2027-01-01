import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Image, Mic, Play, Pause, ShieldCheck, Video } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { useLocale } from '../../localization';
import { type ProtectedMediaKind, validOneViewBlob } from './types';
import './protected-message.css';

const mediaIcon=(kind:ProtectedMediaKind)=>kind==='photo'?Image:kind==='voice'?Mic:Video;
const kindLabel=(kind:ProtectedMediaKind,ru:boolean)=>kind==='photo'?(ru?'Фото':'Photo'):kind==='voice'?(ru?'Голосовое сообщение':'Voice message'):(ru?'Видеосообщение':'Video message');

export function OneViewToggle({kind,value,onChange,disabled=false}:{kind:ProtectedMediaKind;value:boolean;onChange:(value:boolean)=>void;disabled?:boolean}){
 const ru=useLocale()==='ru';const label=ru?'Одноразовый просмотр':'View once';
 return <label className="oc-one-view-toggle"><Eye size={18} aria-hidden="true"/><span><strong>{label}</strong><small>{ru?(kind==='photo'?'Фото можно открыть один раз.':'Запись можно открыть один раз.'):(kind==='photo'?'The photo can be opened once.':'The recording can be opened once.')}</small></span><input type="checkbox" aria-label={label} checked={value} onChange={event=>onChange(event.target.checked)} disabled={disabled}/></label>;
}

export function OneViewCard({kind,mine,consumed,expired,available,busy=false,onOpen}:{kind:ProtectedMediaKind;mine:boolean;consumed:boolean;expired:boolean;available:boolean;busy?:boolean;onOpen:()=>void}){
 const ru=useLocale()==='ru';const tr=(r:string,e:string)=>ru?r:e;const Icon=mediaIcon(kind);const label=kindLabel(kind,ru);
 const canOpen=!mine&&!consumed&&!expired&&available&&!busy;
 const status=expired?tr('Срок просмотра истёк','Viewing expired'):consumed?tr('Открыто','Opened'):mine?tr('Одноразовое медиа отправлено','View-once media sent'):!available?tr('Недоступно на этом устройстве','Unavailable on this device'):tr('Посмотреть один раз','View once');
 return <div className={`oc-one-view-card${canOpen?' oc-one-view-card--unopened':''}`}><span className="oc-one-view-icon"><Icon size={20}/></span><div className="oc-one-view-text"><strong>{label}</strong><small>{status}</small></div>{canOpen||busy?<Button variant="secondary" size="sm" loading={busy} onClick={onOpen} disabled={!canOpen} leadingIcon={<Eye size={16}/>}>{tr('Открыть','Open')}</Button>:<EyeOff size={17} className="oc-one-view-closed" aria-hidden="true"/>}</div>;
}

export function OneViewOpenDialog({kind,busy=false,confirmDisabled=false,error,onConfirm,onClose}:{kind:ProtectedMediaKind;busy?:boolean;confirmDisabled?:boolean;error?:string;onConfirm:()=>void;onClose:()=>void}){
 const ru=useLocale()==='ru';const tr=(r:string,e:string)=>ru?r:e;
 return <Modal title={tr('Открыть один раз?','Open once?')} description={kindLabel(kind,ru)} closeLabel={tr('Закрыть','Close')} onClose={()=>{if(!busy)onClose();}} size="sm" icon={<Eye size={20}/>} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>{tr('Отмена','Cancel')}</Button><Button loading={busy} disabled={confirmDisabled||busy} onClick={onConfirm} leadingIcon={<Eye size={16}/>}>{tr('Открыть','Open')}</Button></>}><div className="oc-protected-form"><p>{tr('После открытия запись нельзя открыть повторно. При потере соединения или закрытии окна просмотр может быть израсходован.','Once opened, you cannot open it again. Losing connectivity or closing the viewer may consume the view.')}</p>{error&&<p className="oc-protected-error" role="alert">{error}</p>}</div></Modal>;
}

/** Volatile viewer. Never fetches, saves, downloads, loops or queues another item. */
export function OneViewViewer({kind,blob,onClose}:{kind:ProtectedMediaKind;blob:Blob;onClose:()=>void}){
 const ru=useLocale()==='ru';const tr=(r:string,e:string)=>ru?r:e;
 const [url,setUrl]=useState(''),[playing,setPlaying]=useState(false),[elapsed,setElapsed]=useState(0),[duration,setDuration]=useState(0),[failed,setFailed]=useState(false);
 const mediaRef=useRef<HTMLMediaElement|null>(null), urlRef=useRef<string|null>(null), closed=useRef(false), closeRef=useRef(onClose);closeRef.current=onClose;
 const close=()=>{if(closed.current)return;closed.current=true;const m=mediaRef.current;if(m){m.pause();m.removeAttribute('src');m.load();}if(urlRef.current){URL.revokeObjectURL(urlRef.current);urlRef.current=null;}closeRef.current();};
 useEffect(()=>{
  const valid=validOneViewBlob(blob,kind);if(!valid){setFailed(true);return;}closed.current=false;const object=URL.createObjectURL(blob);urlRef.current=object;setUrl(object);
  const timer=window.setTimeout(close,kind==='photo'?120_000:12*60_000);
  const onVisibility=()=>{if(document.visibilityState==='hidden')close();};document.addEventListener('visibilitychange',onVisibility);
  return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',onVisibility);const m=mediaRef.current;if(m){m.pause();m.removeAttribute('src');m.load();}URL.revokeObjectURL(object);if(urlRef.current===object)urlRef.current=null;};
 },[blob,kind]);
 useEffect(()=>{const m=mediaRef.current;if(kind!=='photo'&&url&&m&&!closed.current)void m.play().catch(()=>{});},[url,kind]);
 const toggle=()=>{const m=mediaRef.current;if(!m||closed.current||failed)return;if(m.paused)void m.play().catch(()=>setFailed(true));else m.pause();};
 const format=(sec:number)=>`${Math.floor(Math.max(0,sec)/60)}:${String(Math.floor(Math.max(0,sec)%60)).padStart(2,'0')}`;
 const props={src:url,preload:'metadata' as const,loop:false,onPlay:()=>setPlaying(true),onPause:()=>setPlaying(false),onTimeUpdate:(event:React.SyntheticEvent<HTMLMediaElement>)=>setElapsed(event.currentTarget.currentTime),onLoadedMetadata:(event:React.SyntheticEvent<HTMLMediaElement>)=>setDuration(Number.isFinite(event.currentTarget.duration)?event.currentTarget.duration:0),onEnded:close,onError:()=>{if(urlRef.current===url&&!closed.current)setFailed(true);}};
 return <Modal title={kindLabel(kind,ru)} closeLabel={tr('Закрыть просмотр','Close viewer')} onClose={close} size={kind==='voice'?'sm':'lg'} className="oc-dialog--one-view" icon={<Eye size={20}/>} titleDot={false} footer={<Button variant="secondary" onClick={close}>{tr('Закрыть просмотр','Close viewer')}</Button>}>
  <div className="oc-one-view-viewer" onContextMenu={event=>event.preventDefault()}>
   {failed?<p className="oc-protected-error" role="alert">{tr('Медиа не удалось воспроизвести. Закрытие завершит одноразовый просмотр.','Media could not be played. Closing ends this view.')}</p>:kind==='photo'?(url&&<img src={url} alt={tr('Одноразовое фото','View-once photo')} draggable={false}/>):<>{url&&(kind==='voice'?<audio ref={node=>{mediaRef.current=node;}} {...props}/>:<video ref={node=>{mediaRef.current=node;}} playsInline {...props}/>)}<div className="oc-one-view-player"><Button variant="secondary" onClick={toggle} disabled={!url} aria-label={playing?tr('Пауза','Pause'):tr('Воспроизвести','Play')} leadingIcon={playing?<Pause size={17}/>:<Play size={17}/>}>{playing?tr('Пауза','Pause'):tr('Воспроизвести','Play')}</Button><progress aria-label={tr('Ход воспроизведения','Playback progress')} value={Math.min(elapsed,duration||elapsed+1)} max={duration||elapsed+1}/><span>{format(elapsed)}{duration>0?` / ${format(duration)}`:''}</span></div></>}
   <p className="oc-protected-note"><ShieldCheck size={16}/>{tr('Открыто один раз. После закрытия повторного просмотра не будет.','Opened once. Closing prevents another view.')}</p>
  </div>
 </Modal>;
}