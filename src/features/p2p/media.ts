// P2P community media: microphone voice and screen sharing over a WebRTC
// mesh. SDP/ICE are exchanged as sealed and signed room envelopes, so no
// OpenCord backend is involved. Uses the perfect-negotiation pattern so both
// sides may add or remove tracks at any time.
import type { P2PIdentity } from './crypto';

export type MediaPeer = { pub: string; state: RTCPeerConnectionState; streams: MediaStream[] };
const P2P_SCREEN_MAX_BITRATE = 2_500_000;
export type MediaSnapshot = { inVoice: boolean; sharing: boolean; micMuted: boolean; peers: MediaPeer[] };

type Peer = {
  pub: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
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
};

export class P2PMedia {
  private readonly identity: P2PIdentity;
  private readonly send: (inner: Record<string, unknown>) => void;
  private readonly onChange: (snapshot: MediaSnapshot) => void;
  private readonly onError: (text: string) => void;
  private readonly peers = new Map<string, Peer>();
  private readonly members = new Map<string, { inVoice: boolean; muted: boolean }>();
  private micStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private micMuted = false;
  private closed = false;

  constructor(deps: MediaDeps) {
    this.identity = deps.identity;
    this.send = deps.send;
    this.onChange = deps.onChange;
    this.onError = deps.onError;
  }

  snapshot(): MediaSnapshot {
    const peers: MediaPeer[] = [];
    for (const peer of this.peers.values()) {
      const streams = peer.streams.filter((stream) => stream.getTracks().some((track) => track.readyState === 'live'));
      peers.push({ pub: peer.pub, state: peer.pc.connectionState, streams });
    }
    return { inVoice: !!this.micStream, sharing: !!this.screenStream, micMuted: this.micMuted, peers };
  }

  private emit(): void { if (!this.closed) this.onChange(this.snapshot()); }

  isInVoice(): boolean { return !!this.micStream; }
  isSharing(): boolean { return !!this.screenStream; }
  getScreenStream(): MediaStream | null { return this.screenStream; }

  /** Applies the host-signed roster: who is in voice, who is muted. */
  syncMembers(members: { pub: string; inVoice: boolean; muted?: boolean }[]): void {
    if (this.closed) return;
    this.members.clear();
    for (const member of members) this.members.set(member.pub, { inVoice: !!member.inVoice, muted: !!member.muted });
    if (this.micStream || this.screenStream) {
      for (const [pub, member] of this.members) {
        if (pub === this.identity.pub) continue;
        if (member.muted) { this.closePeer(pub); continue; }
        const wantsVoice = !!this.micStream && member.inVoice;
        if (wantsVoice || this.screenStream) this.ensurePeer(pub);
        else this.closePeer(pub);
      }
    }
    for (const pub of [...this.peers.keys()]) if (!this.members.has(pub)) this.closePeer(pub);
    this.emit();
  }

  private ensurePeer(pub: string): Peer {
    const existing = this.peers.get(pub);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const peer: Peer = {
      pub, pc,
      polite: this.identity.pub > pub,
      makingOffer: false, ignoreOffer: false, streams: [], pendingCandidates: [], hasRemoteDescription: false,
      senderCaps: new Map(),
    };
    this.peers.set(pub, peer);
    pc.onnegotiationneeded = () => {
      void (async () => {
        try {
          peer.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) this.send({ t: 'rtc', kind: 'description', from: this.identity.pub, to: pub, description: pc.localDescription.toJSON() });
          this.applySenderCaps(peer);
        } catch { if (!this.closed) this.onError('Не удалось согласовать медиасоединение с участником.'); }
        finally { peer.makingOffer = false; }
      })();
    };
    pc.onicecandidate = (event) => {
      if (event.candidate) this.send({ t: 'rtc', kind: 'candidate', from: this.identity.pub, to: pub, candidate: event.candidate.toJSON() });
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
    if (this.micStream) for (const track of this.micStream.getTracks()) pc.addTrack(track, this.micStream);
    if (this.screenStream) for (const track of this.screenStream.getTracks()) {
      this.capSender(peer, pc.addTrack(track, this.screenStream), P2P_SCREEN_MAX_BITRATE, track.kind === 'video');
    }
    return peer;
  }

  private closePeer(pub: string): void {
    const peer = this.peers.get(pub);
    if (!peer) return;
    this.peers.delete(pub);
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
    if (inner.kind === 'description') {
      const description = inner.description as RTCSessionDescriptionInit | undefined;
      if (!description || !description.type) return;
      const peer = this.ensurePeer(from);
      const pc = peer.pc;
      const offerCollision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;
      try {
        if (offerCollision && peer.polite) {
          await Promise.all([pc.setLocalDescription({ type: 'rollback' } as RTCSessionDescriptionInit), pc.setRemoteDescription(description)]);
        } else {
          await pc.setRemoteDescription(description);
        }
        peer.hasRemoteDescription = true;
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) this.send({ t: 'rtc', kind: 'description', from: this.identity.pub, to: from, description: pc.localDescription.toJSON() });
        }
        this.applySenderCaps(peer);
        for (const candidate of peer.pendingCandidates.splice(0)) { try { await pc.addIceCandidate(candidate); } catch { /* stale candidate */ } }
        this.emit();
      } catch { if (!this.closed) this.onError('Не удалось установить медиасоединение с участником.'); }
    } else if (inner.kind === 'candidate') {
      const peer = this.peers.get(from);
      const candidate = inner.candidate as RTCIceCandidateInit | undefined;
      if (!peer || !candidate) return;
      if (!peer.hasRemoteDescription) { peer.pendingCandidates.push(candidate); return; }
      try { await peer.pc.addIceCandidate(candidate); } catch { /* candidate for an ignored offer */ }
    }
  }

  async joinVoice(): Promise<void> {
    if (this.closed) throw new Error('Комната закрыта.');
    if (this.micStream) return;
    const devices = navigator.mediaDevices;
    if (!devices || typeof devices.getUserMedia !== 'function') throw new Error('Микрофон недоступен на этом устройстве.');
    let stream: MediaStream;
    try {
      stream = await devices.getUserMedia({ audio: { echoCancellation: { ideal: true }, noiseSuppression: { ideal: true }, autoGainControl: { ideal: true } }, video: false });
    } catch {
      throw new Error('Не удалось получить доступ к микрофону. Разрешите доступ в настройках устройства.');
    }
    if (this.closed) { for (const track of stream.getTracks()) track.stop(); return; }
    this.micStream = stream;
    this.micMuted = false;
    for (const [pub, member] of this.members) {
      if (pub === this.identity.pub || member.muted) continue;
      if (!member.inVoice && !this.screenStream) continue;
      const peer = this.ensurePeer(pub);
      for (const track of stream.getTracks()) {
        if (!peer.pc.getSenders().some((sender) => sender.track === track)) peer.pc.addTrack(track, stream);
      }
    }
    this.emit();
  }

  private removeLocalTrack(stream: MediaStream): void {
    for (const peer of this.peers.values()) {
      for (const sender of peer.pc.getSenders()) {
        if (sender.track && stream.getTracks().includes(sender.track)) { try { peer.pc.removeTrack(sender); } catch { /* already removed */ } }
      }
    }
  }

  leaveVoice(): void {
    const stream = this.micStream;
    if (!stream) return;
    this.micStream = null;
    this.removeLocalTrack(stream);
    for (const track of stream.getTracks()) track.stop();
    if (!this.screenStream) this.closePeerConnections();
    this.emit();
  }

  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    if (this.micStream) for (const track of this.micStream.getAudioTracks()) track.enabled = !muted;
    this.emit();
  }

  async startScreen(): Promise<void> {
    if (this.closed) throw new Error('Комната закрыта.');
    if (this.screenStream) return;
    const devices = navigator.mediaDevices;
    if (!devices || typeof devices.getDisplayMedia !== 'function') throw new Error('Демонстрация экрана недоступна на этом устройстве.');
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
      throw new Error('Демонстрация экрана отменена или недоступна.');
    }
    if (this.closed) { for (const track of stream.getTracks()) track.stop(); return; }
    this.screenStream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.contentHint = 'detail';
      videoTrack.addEventListener('ended', () => { if (this.screenStream === stream) this.stopScreen(); });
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
    const stream = this.screenStream;
    if (!stream) return;
    this.screenStream = null;
    this.removeLocalTrack(stream);
    for (const track of stream.getTracks()) track.stop();
    if (!this.micStream) this.closePeerConnections();
    this.emit();
  }

  dispose(): void {
    this.closed = true;
    const mic = this.micStream; const screen = this.screenStream;
    this.micStream = null; this.screenStream = null;
    if (mic) for (const track of mic.getTracks()) track.stop();
    if (screen) for (const track of screen.getTracks()) track.stop();
    for (const pub of [...this.peers.keys()]) this.closePeer(pub);
    this.members.clear();
  }
}
