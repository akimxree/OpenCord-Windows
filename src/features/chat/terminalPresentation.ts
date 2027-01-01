import { protectedMessageExpired, type MessageLifecycle } from '../protected-message/types';

/** Presentation only: keep terminal rows internally for exact revision/dedup and
 * in-flight protected-view lifetimes; do not expose them as timeline markers. */
export function terminalMessageHidden(item:{deletedAt?:string|null;messageLifecycle?:MessageLifecycle|null},now=Date.now(),metadata?:{deletedAt?:string|null;messageLifecycle?:MessageLifecycle|null}):boolean {
 return Boolean(item.deletedAt||protectedMessageExpired(item.messageLifecycle,now)||metadata?.deletedAt||protectedMessageExpired(metadata?.messageLifecycle,now));
}

/** Cache projection keeps row IDs/tombstones, but never a known terminal quoted body. */
export function redactTerminalQuotes<T extends {id:string;deletedAt?:string|null;messageLifecycle?:MessageLifecycle|null;replyToMessageId?:string|null;replyToContent?:string|null}>(rows:readonly T[],now=Date.now()):T[]{
 const hidden=new Set(rows.filter(row=>terminalMessageHidden(row,now)).map(row=>row.id));
 return rows.map(row=>row.replyToMessageId&&hidden.has(row.replyToMessageId)&&row.replyToContent!=null?{...row,replyToContent:null}:row);
}
