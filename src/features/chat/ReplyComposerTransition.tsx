import { useEffect, useState } from 'react';
import { Reply, X } from 'lucide-react';

/** Keep the composer mounted: transition only the reserved reply height. */
export function ReplyComposerTransition({text,title,cancelLabel,onCancel}:{text:string|null;title:string;cancelLabel:string;onCancel:()=>void}) {
 const [previous,setPrevious]=useState<string|null>(text);
 const open=text!==null;
 useEffect(()=>{if(text!==null)setPrevious(text);else if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)setPrevious(null);},[text]);
 return <div className={'composer-reply-transition'+(open?' is-open':'')} aria-hidden={!open} onTransitionEnd={event=>{if(event.target===event.currentTarget&&event.propertyName==='grid-template-rows'&&!open)setPrevious(null);}}>
  <div className="composer-reply-clip">{(text??previous)!==null&&<div className="composer-reply-banner"><Reply size={14}/><span><b>{title}</b><small>{text??previous}</small></span><button type="button" aria-label={cancelLabel} disabled={!open} tabIndex={open?0:-1} onClick={onCancel}><X size={14}/></button></div>}</div>
 </div>;
}
