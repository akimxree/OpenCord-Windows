/** Signed remote signals are tied to one explicit grant, not just a call.
 * Legacy peers can negotiate once per call; never re-arm an unscoped session.
 * This gate is independent of permission and native sequence/consent checks. */
export class RemoteSessionGate {
  private call = '';
  private seen = new Set<string>();
  private current: {id:string|null;outgoing:boolean}|null = null;
  private prepare(call:string){if(this.call!==call){this.call=call;this.seen.clear();this.current=null;}}
  begin(call:string): string|null {this.prepare(call);if(this.current||this.seen.has('legacy')||this.seen.size>=128)return null;const id=crypto.randomUUID();this.seen.add(id);this.current={id,outgoing:true};return id;}
  accept(call:string,raw:unknown):boolean {this.prepare(call);if(this.current||this.seen.size>=128)return false;if(raw===undefined){if(this.seen.size)return false;this.seen.add('legacy');this.current={id:null,outgoing:false};return true;}if(typeof raw!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)||this.seen.has(raw))return false;this.seen.add(raw);this.current={id:raw,outgoing:false};return true;}
  matches(call:string,raw:unknown,legacyConsent=false):boolean {if(call!==this.call||!this.current)return false;if(this.current.id===null)return raw===undefined;if(raw===this.current.id)return true;if(legacyConsent&&raw===undefined&&this.current.outgoing&&this.seen.size===1){this.current={id:null,outgoing:true};this.seen.add('legacy');return true;}return false;}
  payload(call:string):{sessionId?:string}{return this.call===call&&this.current?.id?{sessionId:this.current.id}:{};}
  has(call:string):boolean{return this.call===call&&this.current!==null;}
  clear(call?:string){if(!call||this.call===call)this.current=null;}
}
