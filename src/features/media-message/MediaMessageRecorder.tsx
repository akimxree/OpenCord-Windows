import { OneViewToggle } from '../protected-message/OneViewMedia';
import { MediaPlayer } from '../../components/ui/MediaPlayer';
import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Send } from 'lucide-react';
import { Modal } from '../../components/ui';
import { t, localizeError } from '../../localization';

export type RecordedKind = 'voice' | 'video';
export const RECORDING_LIMITS = {voice:{seconds:600,maxBytes:8*1024*1024},video:{seconds:90,maxBytes:50*1024*1024}} as const;

/** User-mediated capture: record, stop, preview, then explicitly send. */
export function MediaMessageRecorder({kind,onClose,onSend,oneViewAvailable=false,captureReady=false,onProtectedExposureNeeded}: {kind:RecordedKind;onClose:()=>void;onSend:(blob:Blob,oneView?:{clientId:string;durationMs:number;kind:RecordedKind},durationMs?:number)=>Promise<void>;oneViewAvailable?:boolean;captureReady?:boolean;onProtectedExposureNeeded?:(needed:boolean)=>void}) {
  const {seconds:MAX_SECONDS,maxBytes:LIMIT}=RECORDING_LIMITS[kind];
  const [phase,setPhase] = useState<'idle'|'opening'|'recording'|'ready'|'sending'>('idle');
  const [oneView,setOneView]=useState(false);const oneViewId=useRef(crypto.randomUUID());const attempted=useRef(false);const durationMs=useRef(0);
  useEffect(()=>{onProtectedExposureNeeded?.(oneView);return()=>onProtectedExposureNeeded?.(false);},[oneView,onProtectedExposureNeeded]);
  const [seconds,setSeconds] = useState(0);
  const [url,setUrl] = useState('');
  const [error,setError] = useState('');
  const streamRef=useRef<MediaStream|null>(null);
  const recorderRef=useRef<MediaRecorder|null>(null);
  const videoRef=useRef<HTMLVideoElement>(null);
  const blobRef=useRef<Blob|null>(null);
  const urlRef=useRef('');
  const alive=useRef(true);
  const overflow=useRef(false);
  const captureStart=useRef(0);
  const opening=useRef(false);
  const sizeStopped=useRef(false);
  const stop = () => { if(recorderRef.current?.state === 'recording') {try {recorderRef.current.stop();}catch {release();}} };
  const release = () => { streamRef.current?.getTracks().forEach(track=>track.stop()); streamRef.current=null; if(videoRef.current) videoRef.current.srcObject=null; };
  useEffect(()=>{alive.current=true; return ()=>{alive.current=false; stop(); release(); if(urlRef.current) URL.revokeObjectURL(urlRef.current);}},[]);
  useEffect(()=>{if(phase!=='recording')return; const start=captureStart.current; const timer=window.setInterval(()=>{const elapsed=Math.floor((Date.now()-start)/1000);setSeconds(Math.min(MAX_SECONDS,elapsed));if(elapsed>=MAX_SECONDS)stop();},200);return()=>window.clearInterval(timer);},[phase]);
  useEffect(()=>{if(phase === 'recording' && videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; void videoRef.current.play().catch(()=>undefined); }},[phase]);
  async function start(){
    if(phase!=='idle'||opening.current)return;
    opening.current=true;
    setError('');setSeconds(0);setPhase('opening');
    const mime=kind==='voice'?'audio/webm':'video/webm';
    if(typeof MediaRecorder==='undefined'||!MediaRecorder.isTypeSupported(mime)){setError(t('media.unsupported'));setPhase('idle');opening.current=false;return;}
    const candidates=kind==='voice'?['audio/webm;codecs=opus',mime]:['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus',mime];
    const supported=candidates.filter(value=>MediaRecorder.isTypeSupported(value));
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:kind==='video'?{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}}:false});
      if(!alive.current){stream.getTracks().forEach(track=>track.stop());return;}
      streamRef.current=stream;overflow.current=false;sizeStopped.current=false;
      let recorder:MediaRecorder|null=null;
      for(const captureMime of supported){try{recorder=new MediaRecorder(stream,{mimeType:captureMime,audioBitsPerSecond:kind==='video'?96000:64000,...(kind==='video'?{videoBitsPerSecond:2100000}:{})});break;}catch{/* try next compatible WebM encoder */}}
      if(!recorder){release();setError(t('media.unsupported'));setPhase('idle');return;}
      recorderRef.current=recorder;const chunks:Blob[]=[];let total=0;
      recorder.ondataavailable=event=>{ if(overflow.current || !alive.current)return;total+=event.data.size;if(total>LIMIT){overflow.current=true;stop();return;}if(event.data.size)chunks.push(event.data);if(total>=LIMIT-1024*1024){sizeStopped.current=true;stop();} };
      recorder.onerror=()=>{overflow.current=true;stop();release();if(alive.current){setError(t('media.unsupported'));setPhase('idle');}};
      recorder.onstop=()=>{release();recorderRef.current=null;if(!alive.current)return;if(overflow.current||!total){setError(t('media.tooLarge'));setPhase('idle');return;}durationMs.current=Math.max(1,Math.min(MAX_SECONDS*1000,Date.now()-captureStart.current));const blob=new Blob(chunks,{type:mime});blobRef.current=blob;if(urlRef.current)URL.revokeObjectURL(urlRef.current);urlRef.current=URL.createObjectURL(blob);setUrl(urlRef.current);setSeconds(Math.min(MAX_SECONDS,Math.floor((Date.now()-captureStart.current)/1000)));if(sizeStopped.current)setError(t('media.sizeStopped'));setPhase('ready');};
      captureStart.current=Date.now();recorder.start(250);setPhase('recording');
    }catch{release();if(alive.current){setError(t('media.permission'));setPhase('idle');}}finally{opening.current=false;}
  }
  async function send(){if(!blobRef.current||phase!=='ready'||oneView&&!captureReady)return;attempted.current=true;if(blobRef.current.size>LIMIT){setError(t('media.tooLarge'));return;}setPhase('sending');try{await onSend(blobRef.current,oneView?{clientId:oneViewId.current,durationMs:durationMs.current,kind}:undefined,durationMs.current);if(alive.current)onClose();}catch(e){if(alive.current){setError(String(e));setPhase('ready');}}}
  return <Modal title={t(kind==='voice'?'media.voice':'media.video')} size="sm" closeLabel={t('common.close')} onClose={()=>{if(phase!=='sending')onClose();}} footer={<><button className="oc-btn" type="button" disabled={phase==='sending'} onClick={onClose}>{t('common.cancel')}</button>{phase==='idle'&&<button className="oc-btn oc-btn--primary" type="button" onClick={()=>void start()}><Mic size={16}/>{t('media.record')}</button>}{phase==='recording'&&<button className="oc-btn oc-btn--primary" type="button" onClick={stop}><Square size={15}/>{t('media.stop')}</button>}{phase==='ready'&&<button className="oc-btn oc-btn--primary" type="button" onClick={()=>void send()}><Send size={15}/>{t('common.send')}</button>}</>}>
    <div className="media-recorder">{phase==='recording'&&<strong role="status">{t('media.recording')} {seconds}/{MAX_SECONDS}</strong>}{phase==='opening'&&<p>{t('common.loading')}</p>}{phase==='sending'&&<p>{t('composer.sending')}</p>}{kind==='video'&&phase==='recording'&&(!oneView||captureReady)&&<video ref={videoRef} muted autoPlay playsInline/>}{url&&phase!=='recording'&&(!oneView||captureReady)&&<MediaPlayer src={url} kind={kind==='video'?'video':'audio'} durationHint={seconds}/>}{phase==='idle'&&<p>{t('media.recordingLimitHint',{duration:t(kind==='voice'?'media.voiceDuration':'media.videoDuration'),mib:LIMIT/(1024*1024)})}</p>}{oneViewAvailable&&(phase==='idle'||phase==='ready')&&<OneViewToggle kind={kind} value={oneView} disabled={attempted.current} onChange={setOneView}/>} {error&&<p role="alert">{localizeError(error)}</p>}</div>
  </Modal>;
}
