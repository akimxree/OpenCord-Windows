import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { Modal } from '../../components/ui';
import { t } from '../../localization';

export function friendQrUsername(payload: string): string | null {
  const match = /^opencord:\/\/friend\/([a-z][a-z0-9._-]{2,31})$/.exec(payload);
  return match?.[1] ?? null;
}

export function FriendQr({ mode, username, onClose, onUsername }: { mode:'show'|'scan'; username:string; onClose:()=>void; onUsername:(username:string)=>void }) {
  const [url,setUrl]=useState('');
  const [error,setError]=useState('');
  const [scanning,setScanning]=useState(false);
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const alive=useRef(true);
  const frameRef=useRef<number|null>(null);
  const stop=()=>{if(frameRef.current!==null)cancelAnimationFrame(frameRef.current);frameRef.current=null;streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;if(videoRef.current)videoRef.current.srcObject=null;};
  useEffect(()=>{
    alive.current=true;
    if(mode==='show'){
      const payload='opencord://friend/'+username;
      if(!friendQrUsername(payload))setError(t('qr.invalid'));
      else void QRCode.toDataURL(payload,{width:240,margin:4,errorCorrectionLevel:'M'}).then(data=>{if(alive.current)setUrl(data);}).catch(()=>{if(alive.current)setError(t('qr.invalid'));});
    }
    return()=>{alive.current=false;stop();};
  },[mode,username]);
  function decode(canvas:HTMLCanvasElement){
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return false;
    const pixels=context.getImageData(0,0,canvas.width,canvas.height);
    const code=jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'attemptBoth'});
    if(!code)return false;
    const friend=friendQrUsername(code.data);
    if(!friend){setError(t('qr.invalid'));return false;}
    stop();onUsername(friend);onClose();return true;
  }
  async function start(){
    if(scanning)return;setError('');setScanning(true);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:480}},audio:false});
      if(!alive.current){stream.getTracks().forEach(track=>track.stop());return;}
      streamRef.current=stream;
      if(!videoRef.current){stop();setScanning(false);return;}
      videoRef.current.srcObject=stream;await videoRef.current.play();
      const canvas=document.createElement('canvas');let last=0;
      const frame=(now:number)=>{if(!alive.current||!streamRef.current)return;const video=videoRef.current;if(now-last>180&&video&&video.videoWidth>0){last=now;canvas.width=Math.min(640,video.videoWidth);canvas.height=Math.round(canvas.width*video.videoHeight/video.videoWidth);canvas.getContext('2d')?.drawImage(video,0,0,canvas.width,canvas.height);if(decode(canvas))return;}frameRef.current=requestAnimationFrame(frame);};
      frameRef.current=requestAnimationFrame(frame);
    }catch{stop();if(alive.current){setError(t('qr.cameraError'));setScanning(false);}}
  }
  async function scanFile(file:File|undefined){
    if(!file||!file.type.startsWith('image/')||file.size>10*1024*1024){setError(t('qr.invalid'));return;}
    try {const bitmap=await createImageBitmap(file);if(!alive.current){bitmap.close();return;}const canvas=document.createElement('canvas');const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d')?.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();if(!decode(canvas))setError(t('qr.invalid'));}catch{if(alive.current)setError(t('qr.invalid'));}
  }
  return <Modal title={t(mode==='show'?'qr.myQr':'qr.scan')} closeLabel={t('common.close')} onClose={onClose} size="sm"><div className="friend-qr">
    {mode==='show' ? <>{url&&<img src={url} alt={t('qr.myQr')} width={240} height={240}/>}<strong>@{username}</strong></> : <>
      <video ref={videoRef} className={scanning?'qr-video':'qr-video qr-video--idle'} muted playsInline autoPlay />
      {!scanning&&<button type="button" className="oc-btn oc-btn--primary" onClick={()=>void start()}>{t('qr.camera')}</button>}
      <label>{t('qr.fromImage')}<input type="file" accept="image/*" onChange={event=>void scanFile(event.target.files?.[0])}/></label>
      <p>{t('qr.scanHint')}</p>
    </>}
    {error&&<p role="alert">{error}</p>}
  </div></Modal>;
}
