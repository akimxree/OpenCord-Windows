import { MediaPlayer } from '../../components/ui/MediaPlayer';
import { useEffect, useRef, useState } from 'react';
import { Mic, Video, Square, Send } from 'lucide-react';
import { Modal } from '../../components/ui';
import { t } from '../../localization';

export type RecordedKind = 'voice' | 'video';
const LIMIT = 19 * 1024 * 1024;
const MAX_SECONDS = 60;

/** User-mediated capture: record, stop, preview, then explicitly send. */
export function MediaMessageRecorder({kind,onClose,onSend}: {kind:RecordedKind;onClose:()=>void;onSend:(blob:Blob)=>Promise<void>}) {
  const [phase,setPhase] = useState<'idle'|'opening'|'recording'|'ready'|'sending'>('idle');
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
  const stop = () => { if(recorderRef.current?.state === 'recording') recorderRef.current.stop(); };
  const release = () => { streamRef.current?.getTracks().forEach(track=>track.stop()); streamRef.current=null; if(videoRef.current) videoRef.current.srcObject=null; };
  useEffect(()=>{alive.current=true; return ()=>{alive.current=false; stop(); release(); if(urlRef.current) URL.revokeObjectURL(urlRef.current);}},[]);
  useEffect(()=>{if(phase!=='recording')return; const start=Date.now(); const timer=window.setInterval(()=>{const elapsed=Math.floor((Date.now()-start)/1000);setSeconds(Math.min(MAX_SECONDS,elapsed));if(elapsed>=MAX_SECONDS)stop();},200);return()=>window.clearInterval(timer);},[phase]);
  useEffect(()=>{if(phase === 'recording' && videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; void videoRef.current.play().catch(()=>undefined); }},[phase]);
  async function start(){
    if(phase!=='idle')return;
    setError('');setSeconds(0);setPhase('opening');
    const mime=kind==='voice'?'audio/webm':'video/webm';
    if(typeof MediaRecorder==='undefined'||!MediaRecorder.isTypeSupported(mime)){setError(t('media.unsupported'));setPhase('idle');return;}
    const candidates=kind==='voice'?['audio/webm;codecs=opus',mime]:['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus',mime];
    const supported=candidates.filter(value=>MediaRecorder.isTypeSupported(value));
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:kind==='video'?{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}}:false});
      if(!alive.current){stream.getTracks().forEach(track=>track.stop());return;}
      streamRef.current=stream;overflow.current=false;
      let recorder:MediaRecorder|null=null;
      for(const captureMime of supported){try{recorder=new MediaRecorder(stream,{mimeType:captureMime,audioBitsPerSecond:kind==='video'?96000:64000,...(kind==='video'?{videoBitsPerSecond:2100000}:{})});break;}catch{/* try next compatible WebM encoder */}}
      if(!recorder){release();setError(t('media.unsupported'));setPhase('idle');return;}
      recorderRef.current=recorder;const chunks:Blob[]=[];let total=0;
      recorder.ondataavailable=event=>{ if(overflow.current || !alive.current)return;total+=event.data.size;if(total>LIMIT){overflow.current=true;stop();return;}if(event.data.size)chunks.push(event.data);if(total>LIMIT-1024*1024)stop(); };
      recorder.onerror=()=>{release();if(alive.current){setError(t('media.unsupported'));setPhase('idle');}};
      recorder.onstop=()=>{release();recorderRef.current=null;if(!alive.current)return;if(overflow.current||!total){setError(t('media.tooLarge'));setPhase('idle');return;}const blob=new Blob(chunks,{type:mime});blobRef.current=blob;if(urlRef.current)URL.revokeObjectURL(urlRef.current);urlRef.current=URL.createObjectURL(blob);setUrl(urlRef.current);setPhase('ready');};
      recorder.start(250);setPhase('recording');
    }catch{release();if(alive.current){setError(t('media.permission'));setPhase('idle');}}
  }
  async function send(){if(!blobRef.current||phase!=='ready')return;setPhase('sending');try{await onSend(blobRef.current);if(alive.current)onClose();}catch(e){if(alive.current){setError(String(e));setPhase('ready');}}}
  return <Modal title={t(kind==='voice'?'media.voice':'media.video')} size="sm" closeLabel={t('common.close')} onClose={()=>{if(phase!=='sending')onClose();}} footer={<><button className="oc-btn" type="button" disabled={phase==='sending'} onClick={onClose}>{t('common.cancel')}</button>{phase==='idle'&&<button className="oc-btn oc-btn--primary" type="button" onClick={()=>void start()}><Mic size={16}/>{t('media.record')}</button>}{phase==='recording'&&<button className="oc-btn oc-btn--primary" type="button" onClick={stop}><Square size={15}/>{t('media.stop')}</button>}{phase==='ready'&&<button className="oc-btn oc-btn--primary" type="button" onClick={()=>void send()}><Send size={15}/>{t('common.send')}</button>}</>}>
    <div className="media-recorder">{phase==='recording'&&<strong role="status">{t('media.recording')} {seconds}/{MAX_SECONDS}</strong>}{phase==='opening'&&<p>{t('common.loading')}</p>}{phase==='sending'&&<p>{t('composer.sending')}</p>}{kind==='video'&&phase==='recording'&&<video ref={videoRef} muted autoPlay playsInline/>}{url&&phase!=='recording'&&<MediaPlayer src={url} kind={kind==='video'?'video':'audio'} durationHint={seconds}/>}{phase==='idle'&&<p><Video size={18}/>{t('media.recordHint')}</p>}{error&&<p role="alert">{error}</p>}</div>
  </Modal>;
}
