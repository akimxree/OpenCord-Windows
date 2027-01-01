import { isE2eeUndecryptableText, t } from '../../localization';
import { formatMessageTime, type ApiMessage, type Message } from './types';

const unavailable=(text:string)=>isE2eeUndecryptableText(text)||/^(OCE2E1:|OCMDE1:|OCMDE2:)/.test(text);
const revisionTime=(value:string|null|undefined)=>value==null?0:Date.parse(value);
export function olderMessageRevision(previous:{editedAt?:string|null;deletedAt?:string|null},incoming:{editedAt?:string|null;deletedAt?:string|null}):boolean{
 if(previous.deletedAt&&!incoming.deletedAt)return true;if(incoming.deletedAt)return false;
 const a=revisionTime(previous.editedAt),b=revisionTime(incoming.editedAt);return Number.isFinite(a)&&(!Number.isFinite(b)||b<a);
}
export function safeMessageEvent(item:ApiMessage):ApiMessage{
 if(item.deletedAt)return {...item,content:item.messageLifecycle?'[Protected message]':t('chat.deleted'),forwarded:null,communityControl:null,replyToMessageId:null,replyToAuthor:null,replyToContent:null,reactions:[]};
 if(item.messageLifecycle)return {...item,content:'[Protected message]',forwarded:null,communityControl:null,replyToMessageId:null,replyToAuthor:null,replyToContent:null};
 return unavailable(item.content)?{...item,content:'__E2EE_UNDECRYPTABLE__'}:item;
}
export function mapMessageRevision(item:ApiMessage,ownerId:string,previous?:Message):Message{
 const safe=safeMessageEvent(item);return {id:safe.id,forwarded:safe.forwarded,messageLifecycle:safe.messageLifecycle,text:safe.content,time:formatMessageTime(safe.createdAt),mine:safe.senderId===ownerId,createdAt:safe.createdAt,editedAt:safe.editedAt,deletedAt:safe.deletedAt,replyToMessageId:safe.replyToMessageId,replyToAuthor:safe.replyToAuthor,replyToContent:safe.replyToContent,reactions:safe.reactions??previous?.reactions??[],receipts:safe.receipts??previous?.receipts??[]};
}
/** A terminal or newer authenticated revision is never replaced by an old snapshot. */
export function mergeMessageRevision(previous:Message|undefined,incoming:Message):Message{
 if(previous&&olderMessageRevision(previous,incoming))return previous;
 const life=incoming.messageLifecycle??previous?.messageLifecycle;
 if(incoming.deletedAt)return {...incoming,messageLifecycle:life,text:life?'[Protected message]':t('chat.deleted'),forwarded:null,replyToMessageId:null,replyToAuthor:null,replyToContent:null,reactions:[]};
 if(life)return {...incoming,messageLifecycle:life,text:'[Protected message]',forwarded:null,replyToMessageId:null,replyToAuthor:null,replyToContent:null};
 const same=previous&&(previous.editedAt??null)===(incoming.editedAt??null)&&!previous.deletedAt;
 if(same&&unavailable(incoming.text)&&previous.text&&!unavailable(previous.text))return {...incoming,text:previous.text,forwarded:previous.forwarded};
 return incoming;
}
export function mergeMessageSnapshot(current:Message[],incoming:Message[]):Message[]{
 const byId=new Map(current.map(item=>[item.id,item]));for(const item of incoming)byId.set(item.id,mergeMessageRevision(byId.get(item.id),item));return [...byId.values()].sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
}
