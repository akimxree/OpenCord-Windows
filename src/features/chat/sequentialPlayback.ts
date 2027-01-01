import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Attachment, Message } from './types';

export type PlaybackKind = 'audio' | 'video';
export type PlaybackPreferences = Record<PlaybackKind, boolean>;
const defaults = (): PlaybackPreferences => ({ audio: true, video: true });
type Track = { id: string; kind: PlaybackKind | null };
// Current recorder filenames carry a generated UUID. Ordinary uploaded media is
// deliberately not part of the automatic sequence, even though it can be played.
export function recordedMediaKind(attachment: Attachment): PlaybackKind | null {
  const name = attachment.originalFilename;
  if (attachment.mimeType.startsWith('audio/') && /^voice-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.[a-z0-9]+$/i.test(name)) return 'audio';
  if (attachment.mimeType.startsWith('video/') && /^video-message-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.[a-z0-9]+$/i.test(name)) return 'video';
  return null;
}
function transient(value: object): boolean {
  // Fail closed as the ephemeral-message protocol evolves: these are never
  // eligible for automatic playback. A user must explicitly open them.
  const data = value as Record<string, unknown>;
  const lifecycle = data.messageLifecycle as { kind?: string } | null | undefined;
  return Boolean(lifecycle || data.viewOnce || data.oneTime || data.isViewOnce || data.expiresAt || data.disappearing || data.ephemeral);
}
export function sequenceTracks(messages: Message[], attachments: Record<string, Attachment[]>): Track[] {
  return messages.flatMap(message => message.deletedAt || message.pending ? [] :
    (attachments[message.id] ?? []).filter(a => a.mimeType.startsWith('audio/') || a.mimeType.startsWith('video/')).map(a => ({
      id: a.id, kind: transient(message) || transient(a) ? null : recordedMediaKind(a),
    })));
}
export type PlaybackBinding = { controller: SequenceController; scope: string; id: string };
class SequenceController {
  private scope: string | null = null;
  private tracks: Track[] = [];
  private preferences = defaults();
  private nodes = new Map<string, HTMLMediaElement>();
  private lazy = new Map<string,{load:(isCurrent:()=>boolean)=>Promise<void>;release:()=>void}>();
  private pending: { binding:PlaybackBinding; automatic:boolean } | null = null;
  private active: { scope: string; id: string; node: HTMLMediaElement } | null = null;
  private key(binding: PlaybackBinding) { return JSON.stringify([binding.scope, binding.id]); }
  configure(scope: string | null, tracks: Track[], preferences: PlaybackPreferences) {
    if (this.scope !== scope || (this.active && !tracks.some(track => track.id === this.active!.id))) this.stop();
    this.scope = scope; this.tracks = tracks; this.preferences = preferences;
    if (this.pending?.automatic&&!this.canAdvance(this.pending.binding)) this.pending=null;
  }
  register(binding: PlaybackBinding, node: HTMLMediaElement) {
    const key = this.key(binding); this.nodes.set(key, node);
    const pending=this.pending;
    if(pending&&this.key(pending.binding)===key)queueMicrotask(()=>{
      // A development StrictMode layout-effect setup/cleanup/setup may occur
      // before paint. Start only after the actual registered node is stable.
      if(this.pending!==pending||this.nodes.get(key)!==node||this.scope!==binding.scope)return;
      this.pending=null;if(!pending.automatic||this.canAdvance(binding))this.startNode(binding,node);
    });
    const source=node.getAttribute('src');
    return () => {
      if (this.nodes.get(key) === node) this.nodes.delete(key);
      // StrictMode re-registers the same connected node during its effect
      // replay. Do not pause that node; a real unmount or new source still
      // cancels before the next task and cannot trigger another playback.
      queueMicrotask(()=>{
        if(this.active?.node===node && (this.nodes.get(key)!==node||!node.isConnected||source!==node.getAttribute('src')))this.stop();
      });
    };
  }
  registerLazy(binding:PlaybackBinding, load:(isCurrent:()=>boolean)=>Promise<void>,release:()=>void) {
    const key=this.key(binding), entry={load,release};this.lazy.set(key,entry);
    return ()=>{if(this.lazy.get(key)===entry)this.lazy.delete(key);if(this.pending&&this.key(this.pending.binding)===key)this.pending=null;};
  }
  private releaseOthers(binding:PlaybackBinding) {for(const [key,entry] of this.lazy)if(key!==this.key(binding))entry.release();}
  private canAdvance(binding:PlaybackBinding) {const kind=this.tracks.find(track=>track.id===binding.id)?.kind;return this.scope===binding.scope&&!!kind&&this.preferences[kind];}
  request(binding:PlaybackBinding, automatic=false) {
    if(this.scope!==binding.scope || document.visibilityState === 'hidden' || (automatic&&!this.canAdvance(binding)))return;
    this.stop();this.releaseOthers(binding);
    const node=this.nodes.get(this.key(binding));if(node){this.startNode(binding,node);return;}
    const entry=this.lazy.get(this.key(binding));if(!entry)return;
    const pending={binding,automatic};this.pending=pending;const valid=()=>this.pending===pending&&this.scope===binding.scope&&document.visibilityState!=='hidden'&&(!automatic||this.canAdvance(binding));
    void entry.load(valid).catch(()=>{if(this.pending===pending)this.pending=null;});
  }
  private startNode(binding:PlaybackBinding,node:HTMLMediaElement) {
    if(node.error||!this.begin(binding,node))return;
    if(node.ended||node.currentTime>0)try{node.currentTime=0;}catch{this.interrupted(node);return;}
    void node.play().catch(()=>this.interrupted(node));
  }
  stop() {
    const prior = this.active; this.active = null; this.pending=null;
    if (prior) prior.node.pause();
  }
  begin(binding: PlaybackBinding, node: HTMLMediaElement): boolean {
    if (this.scope !== binding.scope || this.nodes.get(this.key(binding)) !== node || !node.isConnected || document.visibilityState === 'hidden') return false;
    if (this.active?.node !== node) this.stop();
    this.releaseOthers(binding);
    this.active = { scope: binding.scope, id: binding.id, node };
    return true;
  }
  interrupted(node: HTMLMediaElement) {
    if (this.active?.node === node) this.active = null;
  }
  ended(binding: PlaybackBinding, node: HTMLMediaElement, mayAdvance: boolean) {
    if (this.scope !== binding.scope || this.active?.node !== node || this.active.id !== binding.id) return;
    this.active = null;
    if (!mayAdvance || !node.ended || document.visibilityState === 'hidden' || document.fullscreenElement) return;
    const index = this.tracks.findIndex(track => track.id === binding.id);
    const kind = this.tracks[index]?.kind;
    if (!kind || !this.preferences[kind]) return;
    const next = this.tracks.slice(index + 1).find(track => track.kind === kind);
    if (!next) return;
    const nextBinding = { controller: this, scope: binding.scope, id: next.id };
    // Load only the next authorized recorded video, if its dedicated lazy card exists.
    this.request(nextBinding,true);
  }
}
export function useSequentialPlayback(scope: string | null, tracks: Track[], preferences: PlaybackPreferences) {
  const controller = useRef<SequenceController | null>(null);
  if (!controller.current) controller.current = new SequenceController();
  const instance = controller.current;
  useLayoutEffect(() => { instance.configure(scope, tracks, preferences); }, [instance, scope, tracks, preferences]);
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') instance.stop(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); instance.stop(); };
  }, [instance]);
  return (attachment: Attachment): PlaybackBinding | undefined => scope ? { controller: instance, scope, id: attachment.id } : undefined;
}
export function usePlaybackPreferences(accountId: string | undefined) {
  const [stored, setStored] = useState<{ owner: string; key: string | null; value: PlaybackPreferences; ready: boolean; overrides?: Partial<PlaybackPreferences> } | null>(null);
  const current = stored?.owner === accountId ? stored : null;
  useEffect(() => {
    let live = true;
    if (!accountId) { setStored(null); return; }
    setStored({ owner: accountId, key: null, value: defaults(), ready: false });
    void invoke<{ current: string }>('server_config_get').then(config => {
      if (!live) return;
      if (!config?.current) throw new Error('Server scope unavailable');
      let key: string;
      try { key = 'opencord.playback.v1:' + JSON.stringify([new URL(config.current).href.replace(/\/$/, ''), accountId]); }
      catch { throw new Error('Server scope invalid'); }
      let value = defaults();
      try { const saved = JSON.parse(localStorage.getItem(key) ?? 'null'); if (saved) value = { audio: saved.audio !== false, video: saved.video !== false }; } catch { /* defaults */ }
      setStored(previous => {
        const merged = { ...value, ...(previous?.owner === accountId ? previous.overrides : undefined) };
        if(previous?.owner === accountId && previous.overrides)try{localStorage.setItem(key,JSON.stringify(merged));}catch{/* session only */}
        return { owner: accountId, key, value: merged, ready: true };
      });
    }).catch(() => { if(live)setStored(previous=>previous?.owner===accountId?{...previous,ready:true}:previous); });
    return () => { live = false; };
  }, [accountId]);
  const fallback = useMemo(defaults, []);
  const update = (kind: PlaybackKind, enabled: boolean) => {
    if (!accountId) return;
    setStored(previous => {
      const entry = previous?.owner === accountId ? previous : { owner: accountId, key: null, value: defaults(), ready: false };
      const value = { ...entry.value, [kind]: enabled };
      if (entry.key) try { localStorage.setItem(entry.key, JSON.stringify(value)); } catch { /* Still apply for session. */ }
      return { ...entry, value, overrides: entry.key ? undefined : { ...entry.overrides, [kind]: enabled } };
    });
  };
  const disabled = useMemo(()=>({audio:false,video:false}), []);
  return { preferences: current?.value ?? fallback, sequencePreferences: current?.ready ? current.value : disabled, update };
}
