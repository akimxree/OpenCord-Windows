// P2P community media: microphone voice and screen sharing over a WebRTC
// mesh. SDP/ICE are exchanged as sealed and signed room envelopes, so no
// OpenCord backend is involved. Uses the perfect-negotiation pattern so both
// sides may add or remove tracks at any time.
import type { P2PIdentity } from './crypto';

export type MediaPeer = { pub: string; state: RTCPeerConnectionState; streams: MediaStream[] };
export type MediaMember={pub:string;inVoice:boolean;sharing:boolean;muted?:boolean;canSpeak:boolean;canScreen:boolean};
const P2P_SCREEN_MAX_BITRATE = 2_500_000;
export type MediaSnapshot = { inVoice:boolean; sharing:boolean; micMuted:boolean; voicePending:boolean; screenPending:boolean; micSwitchPending:boolean; peers:MediaPeer[] };

type Peer = {
  pub: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  answeringOffer:boolean;
  ignoreOffer: boolean;
  streams: MediaStream[];
  pendingCandidates: RTCIceCandidateInit[];
  hasRemoteDescription: boolean;
  senderCaps: Map<RTCRtpSender, { maxBitrate: number; detail: boolean }>;
};

export type MediaDeps = {
  identity: P2PIdentity;
  send: (inner: Record<string, unknown>) => void;
  onChange: (snapshot: MediaSnapshot) => void;
  onError: (text: string) => void;
  onScreenEnded?:()=>void;
  onMicEnded?:()=>void;
  isSessionConnected?:()=>boolean;
};

export class P2PMedia {
  private readonly identity: P2PIdentity;
  private readonly send: (inner: Record<string, unknown>) => void;
  private readonly onChange: (snapshot: MediaSnapshot) => void;
  private readonly onError: (text: string) => void;
  private readonly onScreenEnded?:()=>void;
  private readonly onMicEnded?:()=>void;
  private readonly isSessionConnected:()=>boolean;
  private readonly peers = new Map<string, Peer>();
  private readonly earlyCandidates=new Map<string,RTCIceCandidateInit[]>();
  private readonly members = new Map<string,MediaMember>();
  private micStream: MediaStream | null = null;
  private pendingMicStream:MediaStream|null=null;
  private micSwitchPending=false;
  private screenStream: MediaStream | null = null;
  private micMuted = false;
  private closed = false;
  private voiceAttempt=0;private screenAttempt=0;private voicePending=false;private screenPending=false;

  constructor(deps: MediaDeps) {
    this.identity = deps.identity;
    this.send = deps.send;
    this.onChange = deps.onChange;
    this.onError = deps.onError;this.onScreenEnded=deps.onScreenEnded;this.onMicEnded=deps.onMicEnded;this.isSessionConnected=deps.isSessionConnected??(()=>true);
  }

  snapshot(): MediaSnapshot {
    const peers: MediaPeer[] = [];
    for (const peer of this.peers.values()) {
      // Mesh RTP does not pass through the owner. Enforce the owner-signed
      // roster in this application before rendering or playing remote tracks.
      const member=this.members.get(peer.pub);
      const streams=peer.streams.flatMap(stream=>{
        const allowed=stream.getTracks().filter(track=>track.readyState==='live'&&!!member&&!member.muted&&(track.kind==='audio'?!!this.micStream&&member.canSpeak&&member.inVoice:member.canScreen&&member.sharing));
        if(!allowed.length)return [];
        return [allowed.length===stream.getTracks().length?stream:new MediaStream(allowed)];
      });
      peers.push({ pub: peer.pub, state: peer.pc.connectionState, streams });
    }
    return { inVoice: !!this.micStream, sharing: !!this.screenStream, micMuted: this.micMuted,voicePending:this.voicePending,screenPending:this.screenPending,micSwitchPending:this.micSwitchPending, peers };
  }

  private emit(): void { if (!this.closed) this.onChange(this.snapshot()); }

  isInVoice(): boolean { return !!this.micStream; }
  isSharing(): boolean { return !!this.screenStream; }
  isVoicePending():boolean{return this.voicePending;}
  isScreenPending():boolean{return this.screenPending;}
  isMicSwitchPending():boolean{return this.micSwitchPending;}
  hasLiveMicrophone():boolean{return !!this.micStream?.getAudioTracks().some(track=>track.readyState==='live');}
  getActiveMicDeviceId():string{return this.micStream?.getAudioTracks()[0]?.getSettings().deviceId??'';}
  getScreenStream(): MediaStream | null { return this.screenStream; }

  private canCapture(kind:'voice'|'screen'):boolean {
    const self=this.members.get(this.identity.pub);return !!self&&!self.muted&&(kind==='voice'?self.canSpeak:self.canScreen);
  }
  // Initial voice-only negotiation has exactly one initiator even when both
  // devices obtain the microphone at the same instant. Starting two offers
  // can trigger a Chromium/WebView rollback that gathers no answer ICE.
  private canInitiateMedia(pub:string,member:MediaMember):boolean{
    if(this.peers.has(pub)||this.screenStream)return true;
    return !!this.micStream&&member.inVoice&&!member.sharing&&this.identity.pub<pub;
  }
  private queueCandidate(queue:RTCIceCandidateInit[],candidate:RTCIceCandidateInit):void{
    if(queue.some(old=>old.candidate===candidate.candidate&&old.sdpMid===candidate.sdpMid&&old.sdpMLineIndex===candidate.sdpMLineIndex&&old.usernameFragment===candidate.usernameFragment))return;
    if(queue.length>=64)queue.shift();
    queue.push(candidate);
  }
  private candidateMatches(peer:Peer,candidate:RTCIceCandidateInit):boolean{
    const sdp=peer.pc.remoteDescription?.sdp;
    if(!sdp)return false;
    return !candidate.usernameFragment||sdp.split(/\r?\n/).some(line=>line==='a=ice-ufrag:'+candidate.usernameFragment);
  }
  private async flushCandidates(peer:Peer):Promise<void>{
    for(const candidate of peer.pendingCandidates.splice(0)){
      if(this.closed||this.peers.get(peer.pub)!==peer)return;
      if(!this.candidateMatches(peer,candidate)){this.queueCandidate(peer.pendingCandidates,candidate);continue;}
      try{await peer.pc.addIceCandidate(candidate);}catch{/* stale/ignored ICE candidate */}
    }
  }
  /** Applies the signed roster, including distinct speak/screen permissions. */
  syncMembers(members:MediaMember[]): void {
    if (this.closed) return;
    this.members.clear();
    for(const member of members)this.members.set(member.pub,{...member,inVoice:member.inVoice&&member.canSpeak&&!member.muted,sharing:member.sharing&&member.canScreen&&!member.muted});
    if((this.micStream||this.voicePending)&&!this.canCapture('voice'))this.leaveVoice();
    if((this.screenStream||this.screenPending)&&!this.canCapture('screen'))this.stopScreen();
    for(const [pub,member] of this.members){
      if(pub===this.identity.pub)continue;
      if(member.muted){this.closePeer(pub);this.earlyCandidates.delete(pub);continue;}
      // A member displaying a screen need not join voice. Receive-only peers
      // preserve the incoming media connection and can see the screen.
      if(this.screenStream||member.sharing||(this.micStream&&member.inVoice)) {
        if(this.canInitiateMedia(pub,member)){
          const peer=this.ensurePeer(pub);
          if(this.micStream)for(const track of this.micStream.getAudioTracks()){
            const sender=peer.pc.getSenders().find(item=>item.track===track||!!item.track&&!!this.pendingMicStream?.getAudioTracks().includes(item.track));
            if(member.inVoice&&!sender)peer.pc.addTrack(track,this.micStream);
            else if(!member.inVoice&&sender)try{peer.pc.removeTrack(sender);}catch{/* closing */}
          }
        }
      } else this.closePeer(pub);
    }
    for(const pub of [...this.peers.keys()])if(!this.members.has(pub))this.closePeer(pub);
    for(const pub of [...this.earlyCandidates.keys()])if(!this.members.has(pub)||this.members.get(pub)?.muted)this.earlyCandidates.delete(pub);
    this.emit();
  }

  private ensurePeer(pub: string,answeringOffer=false): Peer {
    const existing = this.peers.get(pub);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const peer: Peer = {
      pub, pc,
      polite: this.identity.pub > pub,
      makingOffer: false, answeringOffer, ignoreOffer: false, streams: [], pendingCandidates: this.earlyCandidates.get(pub)??[], hasRemoteDescription: false,
      senderCaps: new Map(),
    };
    this.earlyCandidates.delete(pub);this.peers.set(pub, peer);
    pc.onnegotiationneeded = () => {
      void (async () => {
        try {
          // Tracks added for an incoming initial offer must be included in the answer, not trigger another offer.
          if(this.closed||this.peers.get(pub)!==peer||peer.answeringOffer)return;
          peer.makingOffer = true;
          await pc.setLocalDescription();
          if(this.closed||this.peers.get(pub)!==peer)return;
          if (pc.localDescription) this.send({ t: 'rtc', kind: 'description', from: this.identity.pub, to: pub, description: pc.localDescription.toJSON() });
          this.applySenderCaps(peer);
        } catch { if (!this.closed) this.onError('Не удалось согласовать медиасоединение с участником.'); }
        finally { peer.makingOffer = false; }
      })();
    };
    pc.onicecandidate = (event) => {
      if (event.candidate&&!this.closed&&this.peers.get(pub)===peer) this.send({ t: 'rtc', kind: 'candidate', from: this.identity.pub, to: pub, candidate: event.candidate.toJSON() });
    };
    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (stream && !peer.streams.includes(stream)) peer.streams.push(stream);
      event.track.onended = () => { this.emit(); };
      event.track.onmute = () => { this.emit(); };
      event.track.onunmute = () => { this.emit(); };
      this.emit();
    };
    pc.onconnectionstatechange = () => { this.emit(); };
    if (this.micStream&&this.members.get(pub)?.inVoice) for (const track of this.micStream.getTracks()) pc.addTrack(track, this.micStream);
    if (this.screenStream) for (const track of this.screenStream.getTracks()) {
      this.capSender(peer, pc.addTrack(track, this.screenStream), P2P_SCREEN_MAX_BITRATE, track.kind === 'video');
    }
    return peer;
  }

  private closePeer(pub: string): void {
    const peer = this.peers.get(pub);
    if (!peer) return;
    this.peers.delete(pub);this.earlyCandidates.delete(pub);
    try { peer.pc.onnegotiationneeded = null; peer.pc.onicecandidate = null; peer.pc.ontrack = null; peer.pc.onconnectionstatechange = null; peer.pc.close(); } catch { /* already closed */ }
  }

  closePeerConnections(): void {
    for (const pub of [...this.peers.keys()]) this.closePeer(pub);
    this.emit();
  }

  /** Handles a sealed room signal addressed to this device. */
  async handleSignal(inner: Record<string, unknown>): Promise<void> {
    if (this.closed) return;
    const from = String(inner.from ?? '');
    if (!from || from === this.identity.pub || inner.to !== this.identity.pub) return;
    const member=this.members.get(from);if(!member||member.muted)return;
    if (inner.kind === 'description') {
      const description = inner.description as RTCSessionDescriptionInit | undefined;
      if (!description || !description.type) return;
      const peer = this.ensurePeer(from,description.type==='offer');
      const pc = peer.pc;
      const offerCollision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;
      if(description.type==='offer')peer.answeringOffer=true;
      try {
        if (offerCollision && peer.polite) {
          await Promise.all([pc.setLocalDescription({ type: 'rollback' } as RTCSessionDescriptionInit), pc.setRemoteDescription(description)]);
        } else {
          await pc.setRemoteDescription(description);
        }
        if(this.closed||this.peers.get(from)!==peer)return;
        peer.hasRemoteDescription = true;
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if(this.closed||this.peers.get(from)!==peer)return;
          if (pc.localDescription) this.send({ t: 'rtc', kind: 'description', from: this.identity.pub, to: from, description: pc.localDescription.toJSON() });
        }
        this.applySenderCaps(peer);
        await this.flushCandidates(peer);
        this.emit();
      } catch { if (!this.closed) this.onError('Не удалось установить медиасоединение с участником.'); } finally { if(description.type==='offer')peer.answeringOffer=false; }
    } else if (inner.kind === 'candidate') {
      const candidate=inner.candidate as RTCIceCandidateInit|undefined;
      if(!candidate||typeof candidate.candidate!=='string')return;
      const peer=this.peers.get(from);
      // Sealed asynchronous signaling can deliver candidates before the
      // first description. Keep a bounded queue only for signed roster peers.
      if(!peer){
        let queue=this.earlyCandidates.get(from);
        if(!queue){queue=[];this.earlyCandidates.set(from,queue);}
        this.queueCandidate(queue,candidate);return;
      }
      if(!this.candidateMatches(peer,candidate)){this.queueCandidate(peer.pendingCandidates,candidate);return;}
      try{await peer.pc.addIceCandidate(candidate);}catch{/* candidate for an ignored offer */}
    }
  }

  private micConstraints(deviceId:string):MediaStreamConstraints{
    return {audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),echoCancellation:{ideal:true},noiseSuppression:{ideal:true},autoGainControl:{ideal:true}},video:false};
  }
  private watchMic(track:MediaStreamTrack):void{
    track.addEventListener('ended',()=>{if(!this.closed&&this.micStream?.getAudioTracks().includes(track))this.onMicEnded?.();},{once:true});
  }
  async joinVoice(deviceId=''): Promise<void> {
    if (this.closed) throw new Error('Комната закрыта.');
    if (this.micStream||this.voicePending) return;
    if(!this.canCapture('voice')||!this.isSessionConnected())throw new Error('Community voice is unavailable.');
    const devices = navigator.mediaDevices;
    if (!devices || typeof devices.getUserMedia !== 'function') throw new Error('Микрофон недоступен на этом устройстве.');
    const attempt=++this.voiceAttempt;this.voicePending=true;this.emit();
    let stream: MediaStream;
    try {
      stream = await devices.getUserMedia(this.micConstraints(deviceId));
    } catch(error) {
      if(this.closed||attempt!==this.voiceAttempt)return;
      this.voicePending=false;this.emit();
      if(deviceId&&error instanceof DOMException&&(error.name==='NotFoundError'||error.name==='OverconstrainedError'))throw error;
      throw new Error('Не удалось получить доступ к микрофону. Разрешите доступ в настройках устройства.');
    }
    if(attempt===this.voiceAttempt){this.voicePending=false;this.emit();}
    if (this.closed || attempt!==this.voiceAttempt || !this.canCapture('voice') || !this.isSessionConnected()) { for (const track of stream.getTracks()) track.stop(); return; }
    const audio=stream.getAudioTracks()[0];if(!audio||audio.readyState!=='live'){stream.getTracks().forEach(track=>track.stop());throw new Error('Microphone returned no live audio track.');}
    this.micStream = stream;this.watchMic(audio);
    this.micMuted = false;
    for (const [pub, member] of this.members) {
      if (pub === this.identity.pub || member.muted) continue;
      if (!member.inVoice && !member.sharing && !this.screenStream) continue;
      if(!this.canInitiateMedia(pub,member))continue;
      const peer = this.ensurePeer(pub);
      for (const track of stream.getTracks()) {
        if (member.inVoice&&!peer.pc.getSenders().some((sender) => sender.track === track)) peer.pc.addTrack(track, stream);
      }
    }
    this.emit();
  }

  // Replace only community microphone senders. Existing stream and old mic
  // stay alive until every current sender has accepted the new live track.
  async switchMicrophone(deviceId:string):Promise<boolean>{
    const current=this.micStream;const old=current?.getAudioTracks()[0];
    if(this.closed||!current||!old||this.micSwitchPending||!this.canCapture('voice')||!this.isSessionConnected())return false;
    const attempt=this.voiceAttempt;const live=()=>!this.closed&&attempt===this.voiceAttempt&&this.micStream===current&&this.canCapture('voice')&&this.isSessionConnected();
    this.micSwitchPending=true;this.emit();let fresh:MediaStream|null=null;let next:MediaStreamTrack|undefined;
    const switched:{peer:Peer;sender:RTCRtpSender}[]=[];
    try{
      fresh=await navigator.mediaDevices.getUserMedia(this.micConstraints(deviceId));
      if(!live())return false;
      next=fresh.getAudioTracks()[0];if(!next||next.readyState!=='live')throw new Error('Microphone returned no live audio track.');
      this.pendingMicStream=fresh;next.enabled=!this.micMuted;
      // A peer may join while replaceTrack awaits. Continue until no current
      // sender uses the previous track; a closed peer never blocks switching.
      while(live()){
        const pair:{peer:Peer;sender:RTCRtpSender}|undefined=[...this.peers.values()].flatMap((peer):{peer:Peer;sender:RTCRtpSender}[]=>peer.pc.getSenders().filter(sender=>sender.track===old).map(sender=>({peer,sender})))[0];
        if(!pair)break;
        try{await pair.sender.replaceTrack(next);}catch(error){if(this.peers.get(pair.peer.pub)!==pair.peer)continue;throw error;}
        switched.push(pair);
        if(!live())return false;
        if(this.peers.get(pair.peer.pub)===pair.peer&&pair.sender.track===old)throw new Error('Microphone sender did not accept replacement.');
      }
      if(!live())return false;
      next.enabled=!this.micMuted;current.removeTrack(old);current.addTrack(next);this.watchMic(next);
      old.stop();fresh.getTracks().filter(track=>track!==next).forEach(track=>track.stop());
      this.pendingMicStream=null;fresh=null;
      this.syncMembers([...this.members.values()]);return true;
    }catch(error){
      // Roll back successful live replacements on a partial failure. The
      // previous microphone and its mute state are retained if available.
      if(live())throw error;return false;
    }finally{
      if(fresh&&this.micStream===current&&attempt===this.voiceAttempt&&!this.closed){for(const {peer,sender} of switched){if(this.micStream!==current||attempt!==this.voiceAttempt)break;if(this.peers.get(peer.pub)===peer&&sender.track===next)try{await sender.replaceTrack(old.readyState==='live'?old:null);}catch{/* peer closed */}}}
      fresh?.getTracks().forEach(track=>track.stop());
      if(attempt===this.voiceAttempt){this.pendingMicStream=null;this.micSwitchPending=false;this.emit();}
    }
  }

  private removeLocalTrack(stream: MediaStream): void {
    for (const peer of this.peers.values()) {
      for (const sender of peer.pc.getSenders()) {
        if (sender.track && stream.getTracks().includes(sender.track)) { try { peer.pc.removeTrack(sender); } catch { /* already removed */ } }
      }
    }
  }

  leaveVoice(): void {
    this.voiceAttempt++;this.voicePending=false;this.micSwitchPending=false;
    if(this.pendingMicStream){this.removeLocalTrack(this.pendingMicStream);this.pendingMicStream.getTracks().forEach(track=>track.stop());this.pendingMicStream=null;}
    const stream = this.micStream;
    if (!stream) {this.emit();return;}
    this.micStream = null;
    this.removeLocalTrack(stream);
    for (const track of stream.getTracks()) track.stop();
    if (!this.screenStream) for(const [pub,member] of this.members)if(!member.sharing)this.closePeer(pub);
    this.emit();
  }

  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    if (this.micStream) for (const track of this.micStream.getAudioTracks()) track.enabled = !muted;
    if(this.pendingMicStream)for(const track of this.pendingMicStream.getAudioTracks())track.enabled=!muted;
    this.emit();
  }

  async startScreen(): Promise<void> {
    if (this.closed) throw new Error('Комната закрыта.');
    if (this.screenStream||this.screenPending) return;
    if(!this.canCapture('screen'))throw new Error('Community role does not permit screen sharing.');
    const devices = navigator.mediaDevices;
    if (!devices || typeof devices.getDisplayMedia !== 'function') throw new Error('Демонстрация экрана недоступна на этом устройстве.');
    const attempt=++this.screenAttempt;this.screenPending=true;this.emit();
    let stream: MediaStream;
    try {
      // Detail-oriented capture for text/UI, capped at 1280 px on the long
      // side: a community share is relayed to EVERY peer in a mesh, so a full
      // native desktop resolution multiplied by the peer count saturated the
      // upload and made both the share and the voice link stutter.
      stream = await devices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 15 }, width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 } },
        audio: false,
      });
    } catch {
      if(this.closed||attempt!==this.screenAttempt)return;
      this.screenPending=false;this.emit();throw new Error('Демонстрация экрана отменена или недоступна.');
    }
    if(attempt===this.screenAttempt){this.screenPending=false;this.emit();}
    if (this.closed || attempt!==this.screenAttempt || !this.canCapture('screen')) { for (const track of stream.getTracks()) track.stop(); return; }
    this.screenStream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.contentHint = 'detail';
      videoTrack.addEventListener('ended', () => {if(this.screenStream===stream){this.stopScreen();this.onScreenEnded?.();}});
    }
    for (const [pub, member] of this.members) {
      if (pub === this.identity.pub || member.muted) continue;
      const peer = this.ensurePeer(pub);
      for (const track of stream.getTracks()) {
        if (!peer.pc.getSenders().some((sender) => sender.track === track)) {
          this.capSender(peer, peer.pc.addTrack(track, stream), P2P_SCREEN_MAX_BITRATE, track.kind === 'video' && videoTrack?.contentHint === 'detail');
        }
      }
    }
    this.emit();
  }

  /// Caps one screen sender's bitrate (and keeps text sharp). Mesh upload is
  /// shared by every peer, so without a cap a single 1080p share could starve
  /// the voice track of the same connection. `setParameters` only accepts an
  /// encoding cap once the connection has a local description, so the request
  /// is remembered on the peer and applied again after each negotiation step.
  private capSender(peer: Peer, sender: RTCRtpSender, maxBitrate: number, detail: boolean): void {
    peer.senderCaps.set(sender, { maxBitrate, detail });
    this.applySenderCaps(peer);
  }

  private applySenderCaps(peer: Peer): void {
    if (peer.senderCaps.size === 0 || !peer.pc.localDescription) return;
    for (const [sender, cap] of [...peer.senderCaps]) {
      if (!peer.pc.getSenders().includes(sender)) { peer.senderCaps.delete(sender); continue; }
      void (async () => {
        try {
          const parameters = sender.getParameters();
          if (!parameters.encodings || parameters.encodings.length === 0) parameters.encodings = [{}];
          parameters.encodings = parameters.encodings.map((encoding) => ({ ...encoding, maxBitrate: cap.maxBitrate, maxFramerate: 15 }));
          if (cap.detail) (parameters as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = 'maintain-resolution';
          await sender.setParameters(parameters);
        } catch { /* Not negotiated yet, or an older WebView: retried on the next step. */ }
      })();
    }
  }

  stopScreen(): void {
    this.screenAttempt++;this.screenPending=false;
    const stream = this.screenStream;
    if (!stream) {this.emit();return;}
    this.screenStream = null;
    this.removeLocalTrack(stream);
    for (const track of stream.getTracks()) track.stop();
    if (!this.micStream) for(const [pub,member] of this.members)if(!member.sharing)this.closePeer(pub);
    this.emit();
  }

  dispose(): void {
    this.closed = true;this.voiceAttempt++;this.screenAttempt++;this.voicePending=false;this.screenPending=false;this.micSwitchPending=false;
    this.pendingMicStream?.getTracks().forEach(track=>track.stop());this.pendingMicStream=null;
    const mic = this.micStream; const screen = this.screenStream;
    this.micStream = null; this.screenStream = null;
    if (mic) for (const track of mic.getTracks()) track.stop();
    if (screen) for (const track of screen.getTracks()) track.stop();
    for (const pub of [...this.peers.keys()]) this.closePeer(pub);
    this.members.clear();this.earlyCandidates.clear();
  }
}
