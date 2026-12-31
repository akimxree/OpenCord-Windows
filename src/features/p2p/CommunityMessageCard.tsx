import { Radio } from 'lucide-react';
import { useLocale } from '../../localization';
import { communityControlLabel, isCurrentControl, type CommunityReceipt } from './communityTransport';
import './community-message.css';

export function CommunityMessageCard({receipt,accountId,onAccept}:{receipt:CommunityReceipt;accountId:string;onAccept:()=>void}){
  const locale=useLocale(), ru=locale==='ru';
  const c=receipt.control, incoming=c.targetId===accountId, fresh=isCurrentControl(c);
  return <div className="community-message-card" data-community-control={c.kind}>
    <div className="community-message-title"><Radio size={18}/><strong>{communityControlLabel(c.kind,locale)}</strong></div>
    {c.kind==='invite'&&<small>{ru?(fresh?'Приватное P2P-приглашение':'Срок приглашения истёк'):(fresh?'Private P2P invitation':'Invitation expired')}</small>}
    {c.kind==='invite'&&incoming&&fresh&&<button type="button" className="community-message-accept" onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();onAccept();}}>{ru?'Принять приглашение':'Accept invitation'}</button>}
  </div>;
}