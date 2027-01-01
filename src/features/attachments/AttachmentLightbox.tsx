import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t, useLocale } from '../../localization';

/** Full-screen ordinary photo preview: a dedicated header keeps the close
 * control below the native window controls and outside the image area. */
export function AttachmentLightbox({url,name,onClose}:{url:string;name:string;onClose:()=>void}){
  useLocale();const closeRef=useRef<HTMLButtonElement>(null),onCloseRef=useRef(onClose);onCloseRef.current=onClose;
  useEffect(()=>{const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;closeRef.current?.focus({preventScroll:true});const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onCloseRef.current();}else if(e.key==='Tab'){e.preventDefault();closeRef.current?.focus({preventScroll:true});}};document.addEventListener('keydown',key,true);return()=>{document.removeEventListener('keydown',key,true);if(previous?.isConnected)previous.focus({preventScroll:true});};},[]);
  return <div className="attachment-lightbox" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
    <header className="attachment-lightbox-header" onClick={event=>event.stopPropagation()}><span title={name}>{name}</span><button ref={closeRef} type="button" className="attachment-lightbox-close" aria-label={t('chat.closePreview')} title={t('chat.closePreview')} onClick={onClose}><X size={20}/></button></header>
    <div className="attachment-lightbox-content"><img src={url} alt={name} onClick={event=>event.stopPropagation()}/></div>
  </div>;
}
