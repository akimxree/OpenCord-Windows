// A call attempt owns exactly one serialized SDP/ICE negotiation. Never
// apply an answer from a different offer generation, and resolve simultaneous
// restart offers deterministically (initial caller impolite, callee polite).
type Description = { type: 'offer' | 'answer'; sdp: string; offerId?: string; offerSequence?: number };
type AssertLive = () => void;
type SendDescription = (description: Description) => Promise<void>;
type RemoteOffer = { description: Description; answer?: Description };
const MAX_HISTORY = 64;
const MAX_CANDIDATES = 256;

function parseDescription(payload: Record<string, unknown>, expected: 'offer' | 'answer'): Description {
  const { type, sdp, offerId, offerSequence } = payload;
  if (type !== expected || typeof sdp !== 'string' || !sdp.length || sdp.length > 256 * 1024) throw new Error('Invalid call SDP description');
  if (offerId === undefined && offerSequence === undefined) return { type: expected, sdp }; // older clients
  if (typeof offerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offerId)
      || typeof offerSequence !== 'number' || !Number.isSafeInteger(offerSequence) || offerSequence < 1 || offerSequence > 0x7fffffff) throw new Error('Invalid call negotiation identifier');
  return { type: expected, sdp, offerId, offerSequence };
}
function descriptionKey(d: Description): string { return d.offerId ? `id:${d.offerId}` : `sdp:${d.sdp}`; }
function sameDescription(a: Description, b: Description): boolean {
  return a.type === b.type && a.sdp === b.sdp && a.offerId === b.offerId && a.offerSequence === b.offerSequence;
}
function ufrags(sdp: string): Set<string> {
  return new Set(Array.from(sdp.matchAll(/^a=ice-ufrag:([^\r\n]+)$/gm), match => match[1].trim()));
}
function candidateUfrag(candidate: RTCIceCandidateInit): string | undefined {
  return candidate.usernameFragment || candidate.candidate?.match(/(?:^|\s)ufrag\s+(\S+)/)?.[1];
}
function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.set(key, value);
  while (map.size > MAX_HISTORY) map.delete(map.keys().next().value!);
}

export class DirectCallNegotiation {
  private tail: Promise<unknown> = Promise.resolve();
  private localSequence = 0;
  private pendingLocal: Description | null = null;
  private maxRemoteSequence = 0;
  private modernPeer = false;
  private remoteOffers = new Map<string, RemoteOffer>();
  private receivedAnswers = new Map<string, Description>();
  private lastRemoteOffer = '';
  private activeUfrags = new Set<string>();
  private staleUfrags = new Set<string>();
  private candidates: RTCIceCandidateInit[] = [];
  private seenCandidates = new Set<string>();
  constructor(private readonly polite: boolean) {}

  // All SDP/ICE operations, including locally triggered restarts, share this
  // queue. Failure does not poison the queue; the owning attempt handles it.
  enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => undefined);
    return result;
  }
  async makeOffer(pc: RTCPeerConnection, restart: boolean, live: AssertLive, send: SendDescription): Promise<boolean> {
    live();
    if (pc.signalingState !== 'stable' || this.pendingLocal) return false;
    const offer = await pc.createOffer(restart ? { iceRestart: true } : undefined); live();
    await pc.setLocalDescription(offer); live();
    const sdp = pc.localDescription?.sdp;
    if (!sdp || (pc.signalingState as RTCSignalingState) !== 'have-local-offer') throw new Error('Call local offer was not applied');
    const description: Description = { type: 'offer', sdp, offerId: crypto.randomUUID(), offerSequence: ++this.localSequence };
    this.pendingLocal = description;
    await send(description); live();
    return true;
  }

  async receiveOffer(pc: RTCPeerConnection, payload: Record<string, unknown>, live: AssertLive, beforeAnswer: () => void, send: SendDescription): Promise<boolean> {
    live();
    const description = parseDescription(payload, 'offer');
    if (description.offerId) this.modernPeer = true;
    else if (this.modernPeer) return false; // an older uncorrelated signal cannot replace a correlated negotiation
    const key = descriptionKey(description);
    const previous = this.remoteOffers.get(key);
    if (previous) {
      if (!sameDescription(previous.description, description)) throw new Error('Conflicting duplicate call offer');
      // A retry of the latest accepted offer can recover a lost answer without
      // creating another SDP answer or touching sender/transceiver bindings.
      if (previous.answer && key === this.lastRemoteOffer && pc.signalingState === 'stable') {
        await send(previous.answer); live();
      }
      return false;
    }
    if (description.offerSequence !== undefined) {
      if (description.offerSequence < this.maxRemoteSequence) return false;
      if (description.offerSequence === this.maxRemoteSequence) throw new Error('Conflicting call offer sequence');
      this.maxRemoteSequence = description.offerSequence;
    }
    const entry: RemoteOffer = { description };
    remember(this.remoteOffers, key, entry);
    if (pc.signalingState === 'have-local-offer') {
      if (!this.pendingLocal) throw new Error('Call local offer state is inconsistent');
      // Older 0.6.0 peers do not implement a polite/impolite role; their
      // original WebRTC handler applies an incoming offer and auto-rolls
      // back. Keep our offer in that mixed-generation glare case, so only
      // the older peer rolls back. New peers use the deterministic role.
      if (!this.polite || !description.offerId) return false;
      await pc.setLocalDescription({ type: 'rollback' }); live();
      this.pendingLocal = null;
    }
    if (pc.signalingState !== 'stable') throw new Error('Call cannot apply a remote offer in this state');
    await pc.setRemoteDescription({ type: 'offer', sdp: description.sdp }); live();
    beforeAnswer();
    await this.updateRemoteCandidates(pc, live); live();
    const answer = await pc.createAnswer(); live();
    await pc.setLocalDescription(answer); live();
    const sdp = pc.localDescription?.sdp;
    if (!sdp || pc.signalingState !== 'stable') throw new Error('Call local answer was not applied');
    entry.answer = { type: 'answer', sdp, ...(description.offerId ? { offerId: description.offerId, offerSequence: description.offerSequence } : {}) };
    this.lastRemoteOffer = key;
    await send(entry.answer); live();
    return true;
  }

  async receiveAnswer(pc: RTCPeerConnection, payload: Record<string, unknown>, live: AssertLive, afterAnswer: () => void): Promise<boolean> {
    live();
    const description = parseDescription(payload, 'answer');
    if (description.offerId) this.modernPeer = true;
    else if (this.modernPeer) return false;
    const key = descriptionKey(description);
    const previous = this.receivedAnswers.get(key);
    if (previous) {
      // Once this offer was answered, a duplicate or another explicitly
      // accepted device of the same peer cannot change its answer. Never
      // apply any second answer to this retired offer generation.
      return false;
    }
    // A correlated answer must name exactly the outstanding offer. Late
    // answers to an earlier/rolled-back generation are not SDP operations.
    if (description.offerId && (!this.pendingLocal || description.offerId !== this.pendingLocal.offerId || description.offerSequence !== this.pendingLocal.offerSequence)) return false;
    if (!this.pendingLocal) {
      if (this.localSequence > 0) return false; // legacy late answer after prior negotiation or rollback
      throw new Error('Call answer received before a local offer');
    }
    if (pc.signalingState !== 'have-local-offer') throw new Error('Call outstanding offer state is inconsistent');
    await pc.setRemoteDescription({ type: 'answer', sdp: description.sdp }); live();
    remember(this.receivedAnswers, key, description);
    this.pendingLocal = null;
    afterAnswer();
    await this.updateRemoteCandidates(pc, live); live();
    return true;
  }

  async receiveCandidate(pc: RTCPeerConnection | null, candidate: RTCIceCandidateInit, live: AssertLive): Promise<void> {
    live();
    if (!candidate || typeof candidate.candidate !== 'string' || candidate.candidate.length > 8192) throw new Error('Invalid call ICE candidate');
    const fragment = candidateUfrag(candidate);
    const key = JSON.stringify([candidate.candidate, candidate.sdpMid, candidate.sdpMLineIndex, fragment]);
    if (this.seenCandidates.has(key)) return;
    this.seenCandidates.add(key);
    if (this.seenCandidates.size > 2048) this.seenCandidates.delete(this.seenCandidates.values().next().value!);
    if (pc?.remoteDescription && (!fragment || this.activeUfrags.has(fragment))) {
      await pc.addIceCandidate(candidate); live(); return;
    }
    // ICE for abandoned generations is stale; future generations can arrive
    // before SDP and remain bounded until their matching description applies.
    if (fragment && this.staleUfrags.has(fragment)) return;
    if (this.candidates.length >= MAX_CANDIDATES) this.candidates.shift();
    this.candidates.push(candidate);
  }
  private async updateRemoteCandidates(pc: RTCPeerConnection, live: AssertLive): Promise<void> {
    const active = ufrags(pc.remoteDescription?.sdp || '');
    for (const fragment of this.activeUfrags) if (!active.has(fragment)) this.staleUfrags.add(fragment);
    for (const fragment of active) this.staleUfrags.delete(fragment);
    while (this.staleUfrags.size > MAX_HISTORY) this.staleUfrags.delete(this.staleUfrags.values().next().value!);
    this.activeUfrags = active;
    const queued = this.candidates.splice(0);
    for (const candidate of queued) {
      live(); const fragment = candidateUfrag(candidate);
      if (!fragment || active.has(fragment)) { await pc.addIceCandidate(candidate); live(); }
      else if (!this.staleUfrags.has(fragment)) this.candidates.push(candidate);
    }
  }
}
