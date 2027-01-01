export type ProtectedMediaKind='photo'|'voice'|'video';
export type MessageLifecycle={kind:'ttl'|'view_once';expiresAt:string|null;consumedAt:string|null;mediaKind:ProtectedMediaKind|null};
export type LifecycleAvailability={messageId:string;conversationId:string;senderId:string;clientId:string;deletedAt:string|null;messageLifecycle:MessageLifecycle;availableOnDevice:boolean};
export type TtlUnit='seconds'|'minutes'|'hours'|'days';
export const MIN_TTL_SECONDS=5,MAX_TTL_SECONDS=30*24*60*60;
const factors:Record<TtlUnit,number>={seconds:1,minutes:60,hours:3600,days:86400};
export const TTL_PRESETS=[30,60,300,3600,86400,604800] as const;
export function ttlSeconds(value:string,unit:TtlUnit):number|null{
  if(!/^\d+$/.test(value))return null;
  const seconds=Number(value)*factors[unit];return Number.isSafeInteger(seconds)&&seconds>=MIN_TTL_SECONDS&&seconds<=MAX_TTL_SECONDS?seconds:null;
}
export function ttlDurationLabel(seconds:number,ru:boolean):string{
  if(seconds%86400===0)return `${seconds/86400} ${ru?'дн.':'d'}`;
  if(seconds%3600===0)return `${seconds/3600} ${ru?'ч.':'h'}`;
  if(seconds%60===0)return `${seconds/60} ${ru?'мин.':'min'}`;
  return `${seconds} ${ru?'с':'s'}`;
}
export function protectedMessageExpired(lifecycle:MessageLifecycle|null|undefined,now=Date.now()):boolean{
  if(!lifecycle)return false;
  if(lifecycle.consumedAt!==null&&lifecycle.kind==='view_once')return true;
  if(lifecycle.expiresAt===null)return false;
  const t=Date.parse(lifecycle.expiresAt);return !Number.isFinite(t)||t<=now;
}
export function remainingLabel(expiresAt:string|null,now:number,ru:boolean):string{
  const time=expiresAt===null?NaN:Date.parse(expiresAt);
  if(!Number.isFinite(time)||time<=now)return ru?'Истекло':'Expired';
  const seconds=Math.max(1,Math.ceil((time-now)/1000));
  if(seconds<60)return `${seconds} ${ru?'с':'s'}`;
  if(seconds<3600)return `${Math.ceil(seconds/60)} ${ru?'мин.':'min'}`;
  if(seconds<86400)return `${Math.ceil(seconds/3600)} ${ru?'ч.':'h'}`;
  return `${Math.ceil(seconds/86400)} ${ru?'дн.':'d'}`;
}
export function validOneViewBlob(blob:Blob,kind:ProtectedMediaKind):boolean{
  const mime=blob.type.toLowerCase().split(';')[0];
  const valid=kind==='photo'?['image/jpeg','image/png','image/webp','image/gif','image/bmp'].includes(mime):kind==='voice'?['audio/webm','audio/mp4','audio/m4a','audio/ogg'].includes(mime):['video/webm','video/mp4'].includes(mime);
  const limit=kind==='voice'?8*1024*1024:kind==='video'?50*1024*1024:25*1024*1024;
  return valid&&blob.size>0&&blob.size<=limit;
}