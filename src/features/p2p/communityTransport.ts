import { invoke } from '@tauri-apps/api/core';
import { randomId } from './crypto';

export type CommunityControlKind='invite'|'offer'|'answer';
export type CommunityControl={
  v:1; kind:CommunityControlKind; roomId:string; senderId:string; targetId:string;
  exchangeId:string; expiresAt:number; code:string;
};
export type CommunityReceipt={
  conversationId:string; messageId:string; senderId:string; createdAt:string; control:CommunityControl;
};

const roomId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const accountId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,64}$/.test(v);
export function validControl(value:unknown):value is CommunityControl{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const c=value as CommunityControl;
  return c.v===1&&['invite','offer','answer'].includes(c.kind)&&roomId(c.roomId)&&roomId(c.exchangeId)&&accountId(c.senderId)&&accountId(c.targetId)
    &&c.senderId!==c.targetId&&Number.isSafeInteger(c.expiresAt)&&c.expiresAt>0&&typeof c.code==='string'&&c.code.startsWith('ocp2p1:')
    &&new TextEncoder().encode(JSON.stringify(c)).length<=5900;
}
export function validReceipt(value:unknown,owner:string):value is CommunityReceipt{
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const r=value as CommunityReceipt,c=r.control;
  return validControl(c)&&r.senderId===c.senderId&&(c.senderId===owner||c.targetId===owner)
    &&accountId(r.conversationId)&&accountId(r.messageId)&&typeof r.createdAt==='string'&&Number.isFinite(Date.parse(r.createdAt));
}
export function makeControl(senderId:string,targetId:string,kind:CommunityControlKind,roomId:string,code:string,exchangeId=randomId(),expiresAt=Date.now()+(kind==='invite'?60:5)*60_000):CommunityControl{
  const c:CommunityControl={v:1,kind,roomId,senderId,targetId,exchangeId,expiresAt,code};
  if(!validControl(c))throw new Error('Community connection data is invalid or too large to send securely.');
  return c;
}
export async function sendCommunityControl(accountId:string,control:CommunityControl):Promise<void>{
  if(!validControl(control)||control.senderId!==accountId||control.expiresAt<=Date.now())throw new Error('Invalid or expired community control.');
  // The native command resolves the exact recipient's direct chat and uses
  // the existing fail-closed E2EE sender. It never uploads the code in clear.
  await invoke('p2p_control_send',{accountId,control});
}
export async function loadCommunityControls(accountId:string):Promise<CommunityReceipt[]>{
  const records=await invoke<unknown>('p2p_controls_load',{accountId});
  if(!Array.isArray(records))return [];
  return records.filter(item=>validReceipt(item,accountId)).slice(-200);
}
export function isCurrentControl(c:CommunityControl,now=Date.now()):boolean{return c.expiresAt>now;}
export function communityControlLabel(kind:CommunityControlKind,locale:string):string{
  return locale==='ru'?(kind==='invite'?'Приглашение в сообщество':kind==='offer'?'Запрос подключения к сообществу':'Ответ подключения к сообществу')
    :(kind==='invite'?'Community invitation':kind==='offer'?'Community connection request':'Community connection response');
}
