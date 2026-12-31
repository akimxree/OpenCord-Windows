import { invoke } from '@tauri-apps/api/core';
import { randomId, b64ToBytes, b64UrlToBytes, bytesToB64, bytesToB64Url, type P2PIdentity } from './crypto';

export type CommunityControlKind='invite'|'offer'|'answer'|'delete';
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
  return c.v===1&&['invite','offer','answer','delete'].includes(c.kind)&&roomId(c.roomId)&&roomId(c.exchangeId)&&accountId(c.senderId)&&accountId(c.targetId)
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
const deletionPayload=(c:CommunityControl)=>JSON.stringify(['opencord-community-delete-v1',c.roomId,c.senderId,c.targetId,c.exchangeId,c.expiresAt]);
export async function makeDeletionControl(identity:P2PIdentity,senderId:string,targetId:string,room:string):Promise<CommunityControl>{
  const control=makeControl(senderId,targetId,'delete',room,'ocp2p1:pending');
  control.code='ocp2p1:'+bytesToB64Url(b64ToBytes(await identity.sign(deletionPayload(control))));
  if(!validControl(control))throw new Error('Invalid community deletion signature.');
  return control;
}
/** Permanent deletion is actionable after offline delivery, but only the
 * exact saved owner key + authenticated sender + target can authorize it. */
export async function verifyDeletionControl(identity:P2PIdentity,control:CommunityControl,ownerKey:string,ownerAccount:string,targetAccount:string,room:string):Promise<boolean>{
  if(!validControl(control)||control.kind!=='delete'||control.roomId!==room||control.senderId!==ownerAccount||control.targetId!==targetAccount)return false;
  try{
    const signature=b64UrlToBytes(control.code.slice('ocp2p1:'.length));
    return signature.length===64&&await identity.verify(ownerKey,deletionPayload(control),bytesToB64(signature));
  }catch{return false;}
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
  if(kind==='delete')return locale==='ru'?'Уведомление об удалении сообщества':'Community deletion notice';
  return locale==='ru'?(kind==='invite'?'Приглашение в сообщество':kind==='offer'?'Запрос подключения к сообществу':'Ответ подключения к сообществу')
    :(kind==='invite'?'Community invitation':kind==='offer'?'Community connection request':'Community connection response');
}
