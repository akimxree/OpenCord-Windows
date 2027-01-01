import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Button} from '../../src/components/ui';
import {TtlMessageDialog,TtlComposerChip,TtlBadge} from '../../src/features/protected-message/TtlMessageDialog';
import {OneViewCard,OneViewOpenDialog,OneViewToggle,OneViewViewer} from '../../src/features/protected-message/OneViewMedia';
import {ttlSeconds,protectedMessageExpired,validOneViewBlob,type ProtectedMediaKind} from '../../src/features/protected-message/types';
import '../../src/App.css';
import '../../src/styles/designer-overrides.css';
import '../../src/styles/premium.css';
import '../../src/styles/desktop-mobile-chat.css';
import '../../src/styles/motion-050.css';
import '../../src/styles/visual-052.css';
import '../../src/styles/globals.css';
import '../../src/styles/sheets.css';
import '../../src/styles/shell-v3.css';
import '../../src/styles/feature-views.css';
import '../../src/styles/orbital-060.css';

let claims=0;const revoked:string[]=[];const original=URL.revokeObjectURL;URL.revokeObjectURL=(url:string)=>{revoked.push(url);original.call(URL,url);};
Object.assign(window,{protectedQa:{get claims(){return claims;},revoked,ttlSeconds,protectedMessageExpired,validOneViewBlob}});
function QA(){
 const [ttl,setTtl]=useState<number|null>(null),[ttlOpen,setTtlOpen]=useState(false),[once,setOnce]=useState(false);
 const [kind,setKind]=useState<ProtectedMediaKind>('photo'),[consumed,setConsumed]=useState(false),[available,setAvailable]=useState(true),[mine,setMine]=useState(false);
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[viewer,setViewer]=useState<Blob|null>(null);
 const setMedia=(value:ProtectedMediaKind)=>{setKind(value);setConsumed(false);setAvailable(true);setMine(false);};
 const open=async()=>{if(busy)return;setBusy(true);claims++;let blob:Blob;if(kind==='video'){blob=await(await fetch('/tests/fixtures/recorded-video-synthetic.webm')).blob();if(blob.type!=='video/webm')blob=new Blob([blob],{type:'video/webm'});}else{const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII='),v=>v.charCodeAt(0));blob=new Blob([bytes],{type:'image/png'});}setConsumed(true);setConfirm(false);setViewer(blob);setBusy(false);};
 return <main style={{padding:12,display:'grid',gap:12,maxWidth:530,margin:'0 auto'}}><Button data-testid="timer" onClick={()=>setTtlOpen(true)}>Choose timer</Button>{ttl!==null&&<><TtlComposerChip seconds={ttl} onRemove={()=>setTtl(null)} onEdit={()=>setTtlOpen(true)}/><TtlBadge expiresAt={new Date(Date.now()+ttl*1000).toISOString()} now={Date.now()}/></>}<OneViewToggle kind="photo" value={once} onChange={setOnce}/><div style={{display:'flex',gap:6,flexWrap:'wrap'}}><button data-testid="photo" onClick={()=>setMedia('photo')}>Photo</button><button data-testid="video" onClick={()=>setMedia('video')}>Video</button><button data-testid="unavailable" onClick={()=>setAvailable(false)}>Unavailable</button><button data-testid="mine" onClick={()=>setMine(true)}>Mine</button></div><OneViewCard kind={kind} consumed={consumed} expired={false} available={available} mine={mine} onOpen={()=>setConfirm(true)}/>{ttlOpen&&<TtlMessageDialog initial={ttl} onChoose={setTtl} onClose={()=>setTtlOpen(false)}/>} {confirm&&<OneViewOpenDialog kind={kind} busy={busy} onConfirm={()=>void open()} onClose={()=>setConfirm(false)}/>} {viewer&&<OneViewViewer kind={kind} blob={viewer} onClose={()=>setViewer(null)}/>}</main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><QA/></React.StrictMode>);