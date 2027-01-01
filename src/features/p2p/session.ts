// P2P community session: WebRTC DataChannels, host-relayed star topology (the
// host forwards signed envelopes between peers), manual signed offer/answer
// signaling, host-signed roster with roles/administration and a sealed
// signaling channel for voice and screen sharing. No OpenCord HTTP or
// WebSocket API is used.
import { invoke } from '@tauri-apps/api/core';
import { RecordedMediaTransport, type RecordedMediaRemovalReason, type PreparedRecordedForward } from './recordedMediaTransport';
import type { RecordedMediaEntry, RecordedMediaKind } from './protocol';
import { b64ToBytes, bytesToB64, randomId, type P2PIdentity } from './crypto';
import { iceDiagnostic, enrichIceDiagnostic, type IceDiagnostic } from './iceDiagnostics';
import {
  P2P_LIMITS, P2P_PERMISSIONS, DEFAULT_ROLES, cleanName, createInvite, decodeInvite, encodeInvite, roomKeyFromInvite, renewHostInvite, validateSavedCommunity,
  createOfferCode, createAnswerCode, verifyOfferCode, verifyAnswerCode, sealEnvelope, verifyEnvelope,
  signRoster, verifyRoster, validScheduledId, scheduledPayload, validScheduledText, validScheduledRequest, validScheduledEntry, SCHEDULED_SUFFIX,
  type ScheduledCommunityRequest, type ScheduledCommunityAcceptance,
  type TtlRequest,type TtlEntry,type TtlAcceptance,TTL_PREFIX,isTtlEntry,validTtlSeconds,validTtlRequest,validTtlEntry,verifyTtlEntry,ttlRequestPayload,
  type Invite, type OfferCode, type RosterMember, type ChatEntry, type IncomingFile, type RoleDef, type P2PPermission, type SavedCommunity, type Roster,
} from './protocol';

export type AccountProfile = { id?: string; username?: string; displayName: string };

export type SessionEvents = {
  onStatus: (text: string) => void;
  onMessage: (entry: ChatEntry) => void;
  onRoster: (members: RosterMember[], roleDefs: RoleDef[]) => void;
  onFile: (file: IncomingFile) => void;
  onSignal: (inner: Record<string, unknown>) => void;
  onKicked: (reason: string) => void;
  onError: (text: string) => void;
  onIceDiagnostic?: (diagnostic: IceDiagnostic | null) => void;
  onPersist?: (record: SavedCommunity) => void | Promise<void>;
  onRemoved?: (roomId: string) => void;
  onScheduledAccept?: (request:ScheduledCommunityRequest,senderName:string)=>Promise<ScheduledCommunityAcceptance>;
  onScheduledLoad?: (roomId:string)=>Promise<ChatEntry[]>;
  onExpired?: (ids:string[])=>void;
  onTtlAccept?: (request:TtlRequest,senderName:string)=>Promise<TtlAcceptance>;
  onTtlLoad?: (roomId:string)=>Promise<TtlEntry[]>;
  onRecordedMedia?: (entry:RecordedMediaEntry)=>void;
  onRecordedMediaExpired?: (ids:string[],reason?:RecordedMediaRemovalReason)=>void;
  onRecordedNative?: (command:string,args:Record<string,unknown>)=>Promise<unknown>;
};

type InitialAdmissionAuthorization = { inviteCodes: string[]; answeredOfferCodes: string[] };

type GuestAnswer = { signature:string; nonce:string; authenticatedAccountId?:string; application:Promise<void> };
type PeerLink = { offerNonce?:string; answer?:GuestAnswer; rosterOwnerAccountId?:string; iceFailureReported?:boolean; pub: string; name: string; username?: string; accountId?: string; verifiedAccountId?: string; offerCreatedAt?:number; pc: RTCPeerConnection; dc: RTCDataChannel | null; channelOpen: boolean };
type FileAssembly = { sender:string; name: string; mime: string; size: number; parts: (Uint8Array | undefined)[]; received: number; expiresAt:number };
const MAX_INCOMING_FILES=16;
const MAX_INCOMING_FILES_PER_MEMBER=4;
const FILE_ASSEMBLY_TTL_MS=5*60_000;
type VoiceFlags = { inVoice: boolean; sharing: boolean };

function sanitizeFileName(raw: string): string {
  const bs = String.fromCharCode(92);
  const base = String(raw || "file").split(new RegExp("[" + bs + bs + "/]")).pop() || "file";
  const pattern = new RegExp("[" + bs + "u0000-" + bs + "u001f" + bs + "u007f<>:\"|?*]", "g");
  return base.replace(pattern, "_").slice(0, 120) || "file";
}

function waitIce(pc: RTCPeerConnection, timeoutMs = 8000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export class P2PSession {
  readonly role: 'host' | 'guest';
  readonly identity: P2PIdentity;
  private inviteRecord: Invite;
  get invite(): Invite { return this.inviteRecord; }
  readonly myName: string;
  private readonly account: AccountProfile;
  private readonly roomKey: CryptoKey;
  private readonly events: SessionEvents;
  private readonly peers = new Map<string, PeerLink>();
  private readonly pending = new Map<string, PeerLink>();
  private readonly latestOffer = new Map<string, number>();
  private readonly initialAdmissions = new Map<string, { pub: string; createdAt: number }>();
  private readonly seen = new Set<string>();
  private readonly banned = new Set<string>();
  private readonly memberRoles = new Map<string, string[]>();
  private readonly memberAccounts = new Map<string, string>();
  private readonly mutedSet = new Set<string>();
  private readonly voiceState = new Map<string, VoiceFlags>();
  private hostLink: PeerLink | null = null;
  private lastIceFailure: PeerLink | null = null;
  private history: ChatEntry[] = [];
  private ttlFloor=0;private ttlWallStart=Date.now();private ttlMonoStart=performance.now();private ttlTouched=false;
  private ttlTimer:ReturnType<typeof setTimeout>|null=null;
  private ttlPending=new Map<string,{request:TtlRequest;link:PeerLink;timer:ReturnType<typeof setTimeout>;resolve:()=>void;reject:(error:Error)=>void}>();
  private scheduledPending=new Map<string,{request:ScheduledCommunityRequest;link:PeerLink;timer:ReturnType<typeof setTimeout>;resolve:()=>void;reject:(error:Error)=>void}>();
  private files = new Map<string, FileAssembly>();
  private recorded:RecordedMediaTransport|null=null;
  private rosterEpoch = 0;
  private roleDefs: RoleDef[] = DEFAULT_ROLES.map((role) => ({ ...role, permissions: [...role.permissions] }));
  private closed = false;
  private kicked = false;
  private deleting = false;
  private guestRosterProof?: string;
  private expectedHostAccountId?: string;
  private hostAccountVerified=false;
  private authenticatedAnswerAccountId?: string;
  private legacyOfferCompatible = true;

  private constructor(role: 'host' | 'guest', identity: P2PIdentity, account: AccountProfile, myName: string, invite: Invite, roomKey: CryptoKey, events: SessionEvents) {
    this.role = role;
    this.identity = identity;
    this.account = account;
    this.myName = myName;
    this.inviteRecord = invite;
    this.roomKey = roomKey;
    this.events = events;
    if(account.id){
      const peer=(l:PeerLink|null)=>l?.channelOpen&&l.dc&&l.dc.readyState==='open'?{pub:l.pub,account:l.verifiedAccountId??(role==='guest'?this.expectedHostAccountId??'':''),channel:l.dc}:null;
      this.recorded=new RecordedMediaTransport({identity,roomId:invite.roomId,key:roomKey,account:account.id,host:invite.hostPub,isHost:role==='host',name:myName,live:()=>this.scheduledLive(),hostPeer:()=>this.hostAccountVerified?peer(this.hostLink):null,peers:()=>[...this.peers.values()].map(peer).filter((p):p is NonNullable<typeof p>=>!!p),authorize:(p,send)=>{const l=this.peers.get(p.pub);return !!l&&l.dc===p.channel&&l.channelOpen&&l.verifiedAccountId===p.account&&this.memberAccounts.get(p.pub)===p.account&&!this.banned.has(p.pub)&&this.memberRoles.has(p.pub)&&(!send||this.canPublish(p.pub,'chat'));},persist:()=>this.persist(),memberName:p=>this.peers.get(p.pub)?.name??'Member',onEntry:e=>this.events.onRecordedMedia?.(e),onExpired:(ids,reason)=>this.events.onRecordedMediaExpired?.(ids,reason),native:events.onRecordedNative});
    }
    if (role === 'host') {
      this.memberRoles.set(identity.pub, ['owner']);
      if (account.id) this.memberAccounts.set(identity.pub, account.id);
      this.voiceState.set(identity.pub, { inVoice: false, sharing: false });
    }
  }

  static async host(identity: P2PIdentity, account: AccountProfile, title: string, max: number, events: SessionEvents): Promise<{ session: P2PSession; inviteCode: string }> {
    const myName = cleanName(account.displayName, 'Владелец');
    const invite = await createInvite(identity, myName, title, max);
    const roomKey = await roomKeyFromInvite(invite);
    const session = new P2PSession('host', identity, account, myName, invite, roomKey, events);
    await session.publishRoster();
    return { session, inviteCode: encodeInvite(invite) };
  }

  static async guest(identity: P2PIdentity, account: AccountProfile, inviteCode: string, events: SessionEvents, saved?: SavedCommunity): Promise<{ session: P2PSession; offerCode: string }> {
    const invite = await decodeInvite(inviteCode, identity);
    const roomKey = await roomKeyFromInvite(invite);
    const myName = cleanName(account.displayName, 'Участник');
    const session = new P2PSession('guest', identity, account, myName, invite, roomKey, events);
    if (saved) {
      const record = await validateSavedCommunity(saved, identity, account.id ?? '');
      if (record.role !== 'guest' || record.hostAccountVerified || record.roomId !== invite.roomId || record.invite.hostPub !== invite.hostPub || record.invite.secret !== invite.secret) throw new Error('Saved community identity mismatch.');
      session.history = record.history.map(entry => ({ ...entry }));
    session.ttlFloor=record.ttlPrunedAt??0;session.ttlWallStart=Math.max(Date.now(),session.ttlFloor);session.ttlMonoStart=performance.now();session.ttlTouched=record.ttlPrunedAt!==undefined||record.history.some(isTtlEntry);session.pruneTtl();
      session.guestRosterProof = record.guestRosterProof;
      if (record.guestRosterProof) session.rosterEpoch = (JSON.parse(record.guestRosterProof) as Roster).epoch;
      for (const entry of session.history) events.onMessage({ ...entry });
    }
    const offerCode = await session.createGuestOffer(false);
    return { session, offerCode };
  }

  /** Restores an opaque record supplied only by the authenticated encrypted
   * native store. Host keys, IDs and secrets are unchanged; guest records
   * require signed admission and reconnect only to their existing host. */
  static async restore(identity: P2PIdentity, account: AccountProfile, value: unknown, events: SessionEvents): Promise<{ session: P2PSession; inviteCode?: string; offerCode?: string }> {
    const record = await validateSavedCommunity(value, identity, account.id ?? '');
    const myName = cleanName(account.displayName, record.role === 'host' ? record.invite.hostName : 'Participant');
    const invite = record.role === 'host' ? await renewHostInvite(identity, record.invite, myName) : record.invite;
    const session = new P2PSession(record.role, identity, account, myName, invite, await roomKeyFromInvite(invite), events);
    session.history = record.history.map(entry => ({ ...entry }));
    session.ttlFloor=record.ttlPrunedAt??0;session.ttlWallStart=Math.max(Date.now(),session.ttlFloor);session.ttlMonoStart=performance.now();session.ttlTouched=record.ttlPrunedAt!==undefined||record.history.some(isTtlEntry);session.pruneTtl();
    if (record.role === 'host' && record.hostState) {
      session.roleDefs = record.hostState.roleDefs.map(role => ({ ...role, permissions: [...role.permissions] }));
      session.memberRoles.clear();
      for (const [pub, roles] of record.hostState.memberRoles) session.memberRoles.set(pub, [...roles]);
      for (const [pub, accountId] of record.hostState.memberAccounts) session.memberAccounts.set(pub, accountId);
      for (const pub of record.hostState.banned) session.banned.add(pub);
      for (const pub of record.hostState.muted) session.mutedSet.add(pub);
      session.rosterEpoch = record.hostState.rosterEpoch;
      session.legacyOfferCompatible = false;
      await session.loadScheduledHistory();
      await session.loadTtlHistory(true);
    } else if (record.guestRosterProof) {
      session.guestRosterProof = record.guestRosterProof;
      session.rosterEpoch = (JSON.parse(record.guestRosterProof) as Roster).epoch;
      session.hostAccountVerified = record.hostAccountVerified === true;
      session.expectedHostAccountId = session.hostAccountVerified ? record.hostAccountId : undefined;
    }
    for (const entry of session.history) events.onMessage({ ...entry });
    try {
      if (record.role === 'host') {
        await session.publishRoster();
        return { session, inviteCode: encodeInvite(invite) };
      }
      return { session, offerCode: await session.createGuestOffer(true) };
    } catch (error) {
      session.close();
      throw error;
    }
  }

  /** A new signed invitation deliberately keeps the room and its secret. */
  async renewInvite(): Promise<string> {
    if (this.closed || this.role !== 'host') throw new Error('Community is closed or not owned by this device.');
    const invite = await renewHostInvite(this.identity, this.invite, this.myName);
    if (this.closed) throw new Error('Community is closed.');
    this.inviteRecord = invite;
    this.legacyOfferCompatible = false;
    await this.persist();
    return encodeInvite(invite);
  }

  isConnected(): boolean {
    return !this.closed && !this.deleting && (this.role === 'host' || !!this.hostLink?.channelOpen);
  }

  hasKnownMemberAccount(accountId: string): boolean {
    return this.role === 'host' && !this.closed && [...this.memberAccounts].some(([pub, id]) =>
      pub !== this.identity.pub && id === accountId && this.memberRoles.has(pub) && !this.banned.has(pub));
  }
  hasConnectedMemberAccount(accountId:string):boolean {
    return this.role==='host'&&[...this.peers.values()].some(link=>link.verifiedAccountId===accountId&&link.channelOpen);
  }
  private isCurrentLink(link:PeerLink):boolean {
    return this.role==='guest'?this.hostLink===link:this.peers.get(link.pub)===link||this.pending.get(link.pub)===link;
  }
  private retireHostLink(link:PeerLink):void {
    const active=this.peers.get(link.pub)===link;
    if(active){this.peers.delete(link.pub);this.voiceState.delete(link.pub);}
    if(this.pending.get(link.pub)===link)this.pending.delete(link.pub);
    if(link.dc&&link.verifiedAccountId)this.recorded?.peerDisconnected({pub:link.pub,account:link.verifiedAccountId,channel:link.dc});
    link.channelOpen=false;
    try{link.dc?.close();link.pc.close();}catch{/* already closed */}
    if(active)void this.publishRoster();
  }
  private diagnoseIceFailure(link:PeerLink):void {
    if(this.closed||!this.isCurrentLink(link)||link.iceFailureReported)return;
    link.iceFailureReported=true;this.lastIceFailure=link;
    const base=iceDiagnostic(link.pc);
    this.events.onIceDiagnostic?.(base);
    // Start stats retrieval before retirement; a failed/closed PC may not
    // provide stats, in which case the already-sanitized SDP counts remain.
    void enrichIceDiagnostic(link.pc,base).then(diagnostic=>{
      if(!this.closed&&this.lastIceFailure===link)this.events.onIceDiagnostic?.(diagnostic);
    });
  }
  // Install at PC creation, not after ondatachannel: a host can fail ICE
  // before ever receiving a DataChannel, leaving a stale pending slot.
  private watchLink(link:PeerLink):void {
    let failed=false;
    const check=()=>{
      if(this.closed||this.kicked||!this.isCurrentLink(link)||failed)return;
      if(link.pc.connectionState==='failed'||link.pc.iceConnectionState==='failed'||link.pc.connectionState==='closed'){
        failed=true;
        if(link.pc.connectionState==='failed'||link.pc.iceConnectionState==='failed')this.diagnoseIceFailure(link);
        if(this.role==='host')this.retireHostLink(link);
        else{link.channelOpen=false;this.failScheduledPending();this.clearTtlPending();this.recorded?.cancelOpen();this.events.onStatus('Соединение с владельцем потеряно.');}
        this.events.onError('WebRTC-соединение не установлено. Проверьте сеть и повторите подключение.');
      }
    };
    link.pc.onconnectionstatechange=check;
    link.pc.oniceconnectionstatechange=check;
  }
  getSavedCommunity(): SavedCommunity | null {
    if (this.closed || this.kicked || this.deleting || !this.account.id) return null;
    if (this.role === 'guest' && !this.guestRosterProof) return null;
    this.pruneTtl();
    const saved: SavedCommunity = {
      v: 1, accountId: this.account.id, devicePub: this.identity.pub,
      roomId: this.invite.roomId, title: this.invite.title, role: this.role,
      invite: { ...this.invite }, updatedAt: Date.now(),
      history: this.history.map(entry => ({ ...entry })),
      ...(this.ttlTouched?{ttlPrunedAt:this.ttlFloor}:{}),
      hostAccountId: this.role === 'host' ? this.account.id : this.hostAccountVerified ? this.expectedHostAccountId : undefined,
    };
    if (this.role === 'host') saved.hostState = {
      roleDefs: this.roleDefs.map(role => ({ ...role, permissions: [...role.permissions] })),
      memberRoles: Array.from(this.memberRoles, ([pub, roles]) => [pub, [...roles]]),
      memberAccounts: [...this.memberAccounts],
      banned: [...this.banned], muted: [...this.mutedSet], rosterEpoch: this.rosterEpoch,
    };
    else { saved.guestRosterProof = this.guestRosterProof!; if(this.hostAccountVerified)saved.hostAccountVerified=true; }
    return saved;
  }

  private async persist(): Promise<void> {
    const record = this.getSavedCommunity();
    if (!record) return;
    try { await this.events.onPersist?.(record); }
    catch (error) {
      if (!this.closed) this.events.onError('Community changes could not be saved: ' + String((error as Error)?.message ?? error));
    }
  }

  private async createGuestOffer(reconnect: boolean): Promise<string> {
    const pc = this.newPc();
    try {
      const dc = pc.createDataChannel('oc', { ordered: true });
      const link: PeerLink = { pub: this.invite.hostPub, name: this.invite.hostName, pc, dc, channelOpen: false, offerNonce: randomId() };
      this.hostLink = link;
      this.watchLink(link);
      this.attach(dc, link);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIce(pc);
      if (this.closed) throw new Error('Community is closed.');
      const sdp=pc.localDescription?.sdp??'';if(!/^a=candidate:/m.test(sdp)){this.diagnoseIceFailure(link);throw new Error('No ICE candidates gathered. Check the network and retry.');}
      return await createOfferCode(this.identity, this.invite, this.myName, sdp, { username: this.account.username, id: this.account.id }, reconnect, link.offerNonce);
    } catch (error) {
      this.close();
      try { pc.close(); } catch { /* already closed */ }
      throw error;
    }
  }
  private newPc(): RTCPeerConnection {
    return new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] });
  }

  private attach(dc: RTCDataChannel, link: PeerLink): void {
    link.dc = dc;
    dc.onopen = () => {
      if (this.closed || this.kicked || !this.isCurrentLink(link)) { dc.close(); return; }
      link.channelOpen = true;
      if(this.lastIceFailure){this.lastIceFailure=null;this.events.onIceDiagnostic?.(null);}
      if (this.role === 'host') {
        this.pending.delete(link.pub);
        this.peers.set(link.pub, link);
        if(link.offerCreatedAt!==undefined)this.latestOffer.set(link.pub,link.offerCreatedAt);
        if (!this.memberRoles.has(link.pub)) this.memberRoles.set(link.pub, ['member']);
        if (link.verifiedAccountId) this.memberAccounts.set(link.pub, link.verifiedAccountId);
        this.voiceState.set(link.pub, { inVoice: false, sharing: false });
        void this.publishRoster();
        this.events.onStatus('Участник ' + link.name + ' подключился.');
      } else {
        this.events.onStatus('Соединение установлено. Можно общаться.');
      }
    };
    dc.onclose = () => {
      if (this.closed || this.kicked || !this.isCurrentLink(link)) return;
      link.channelOpen = false;
      if (this.role === 'host') {
        const wasActive=this.peers.get(link.pub)===link;
        this.retireHostLink(link);
        if(wasActive)this.events.onStatus('Участник '+link.name+' отключился.');
        else this.events.onError('Канал подключения закрыт. Участник может повторить подключение.');
      } else if (!this.kicked) {
        this.failScheduledPending();this.clearTtlPending();this.recorded?.cancelOpen();
        this.events.onStatus('Соединение с владельцем сообщества закрыто.');
        this.events.onError('Соединение закрыто. Повторите подключение.');
      }
    };
    dc.onerror = () => { if (!this.closed && this.role === 'guest' && !this.kicked && this.isCurrentLink(link)) this.events.onError('Ошибка канала данных.'); };
    dc.onmessage = (event) => { if(this.isCurrentLink(link))void this.onWire(link, String(event.data)); };
  }

  /** Validate an initial retry against an actual outgoing, still-valid
   * authenticated DM invitation and any previous answered generation. A fresh
   * exchange ID alone is not authorization. */
  private async initialAdmission(
    offer: OfferCode, accountId: string, authorization: InitialAdmissionAuthorization,
  ): Promise<{ key: string; createdAt: number } | null> {
    if (offer.reconnect) return null;
    if (!offer.proof || !offer.inviteAuth || offer.createdAt === undefined) throw new Error('A signed initial admission offer is required.');
    let signed: Invite | undefined;
    for (const code of authorization.inviteCodes) {
      try {
        const candidate = await decodeInvite(code, this.identity, true);
        if (candidate.hostPub === this.identity.pub && candidate.roomId === this.invite.roomId &&
          candidate.secret === this.invite.secret && candidate.sig === offer.inviteAuth.sig) { signed = candidate; break; }
      } catch { /* expired or malformed invitation cannot authorize admission */ }
    }
    if (!signed) throw new Error('No matching valid invitation to this account.');
    const key = accountId + '|' + signed.sig;
    const previous = this.initialAdmissions.get(key);
    if (previous && (previous.pub !== offer.from || offer.createdAt <= previous.createdAt)) throw new Error('Stale or different-device initial admission.');
    // After an owner reload, the authenticated DM answer receipts still
    // identify the previously admitted offer generation. Validate its signed
    // device and invitation; never trust an account claim from raw text.
    for (const priorCode of authorization.answeredOfferCodes) {
      let prior: OfferCode;
      try { prior = await verifyOfferCode(this.identity, this.invite, priorCode); }
      catch { continue; }
      if (!prior.reconnect && prior.proof && prior.accountId === accountId && prior.inviteAuth?.sig === signed.sig &&
          prior.createdAt !== undefined && (prior.from !== offer.from || prior.createdAt >= offer.createdAt)) {
        throw new Error('Stale or different-device initial admission.');
      }
    }
    return { key, createdAt: offer.createdAt };
  }

  /** Host: accepts a signed offer code from a guest and returns the answer code to send back. */
  async acceptOfferCode(code: string, expectedAccountId?: string, requireReconnect = false, authorization?: InitialAdmissionAuthorization): Promise<string> {
    if (this.closed || this.deleting || this.role !== "host") throw new Error("Community is closed or not owned.");
    const offer = await verifyOfferCode(this.identity, this.invite, code);
    if (this.closed) throw new Error("Community is closed.");
    if (expectedAccountId !== undefined && offer.accountId !== expectedAccountId) throw new Error("Connection account mismatch.");
    const initial = authorization && expectedAccountId ? await this.initialAdmission(offer, expectedAccountId, authorization) : null;
    if (this.closed) throw new Error("Community is closed.");
    if (requireReconnect && !initial && (!expectedAccountId || !offer.reconnect || !offer.proof)) throw new Error("A verified reconnect offer is required.");
    const previousAccount = this.memberAccounts.get(offer.from);
    if (previousAccount !== undefined && offer.accountId !== previousAccount) throw new Error("Known member account mismatch.");
    if (offer.reconnect && expectedAccountId !== undefined && previousAccount !== expectedAccountId) throw new Error("Reconnect account is not a verified former member.");
    if (offer.reconnect && !this.memberRoles.has(offer.from)) throw new Error("Guest is not a known member.");
    if (!offer.proof && !this.legacyOfferCompatible) throw new Error("Request a fresh invitation and update your community client.");
    if (this.banned.has(offer.from)) throw new Error('Этот участник исключён из сообщества.');
    if (!this.memberRoles.has(offer.from) && new Set([...this.memberRoles.keys(), ...this.banned, ...this.pending.keys()]).size >= P2P_LIMITS.maxSavedMembers) throw new Error("Community membership limit reached.");
    const active = this.peers.get(offer.from);
    const waiting = this.pending.get(offer.from);
    const previousGeneration=this.latestOffer.get(offer.from);
    const verifiedReconnect=offer.reconnect===true&&!!expectedAccountId&&previousAccount===expectedAccountId&&this.memberRoles.has(offer.from);
    const verifiedGeneration = verifiedReconnect || !!initial;
    if (verifiedGeneration && previousGeneration!==undefined && (offer.createdAt===undefined || offer.createdAt<=previousGeneration)) throw new Error(verifiedReconnect ? 'Stale community reconnect generation.' : 'Stale community connection generation.');
    if(active||waiting){
      // A deliberately requested newer signed reconnect from the exact
      // already bound device may replace its stale ICE generation, even
      // while the prior PC is still in "connecting". No unrelated member
      // or repeated/unverified/manual offer can displace an existing link.
      const existing = active ?? waiting!;
      const sameAccount = (existing.verifiedAccountId ?? existing.accountId) === expectedAccountId;
      if (!verifiedGeneration || !sameAccount || offer.createdAt===undefined || (initial && existing.offerCreatedAt===undefined) || (existing.offerCreatedAt!==undefined && offer.createdAt<=existing.offerCreatedAt)) throw new Error('Этот участник уже подключён или ожидает ответ.');
      if(active)this.retireHostLink(active);
      if(waiting&&waiting!==active)this.retireHostLink(waiting);
    }
    if (this.peers.size + this.pending.size >= this.invite.max - 1) {
      throw new Error('Достигнут лимит участников сообщества: ' + this.invite.max + '.');
    }
    const pc = this.newPc();
    const link: PeerLink = { pub: offer.from, name: offer.name, username: offer.username, accountId: offer.accountId, verifiedAccountId: expectedAccountId, offerCreatedAt: offer.createdAt, pc, dc: null, channelOpen: false };
    this.pending.set(offer.from, link);
    if (verifiedGeneration && offer.createdAt!==undefined) this.latestOffer.set(offer.from, offer.createdAt);
    if (initial) this.initialAdmissions.set(initial.key, { pub: offer.from, createdAt: initial.createdAt });
    this.watchLink(link);
    try {
    pc.ondatachannel = (event) => { if(this.isCurrentLink(link))this.attach(event.channel, link);else event.channel.close(); };
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitIce(pc);
    if (this.closed||!this.isCurrentLink(link)) { pc.close(); throw new Error("Community is closed or connection replaced."); }

    const sdp=pc.localDescription?.sdp??'';if(!/^a=candidate:/m.test(sdp)){this.diagnoseIceFailure(link);throw new Error('No ICE candidates gathered. Check the network and retry.');}
    const answerCode = await createAnswerCode(this.identity, this.invite, this.myName, offer.from, sdp, { username: this.account.username, id: this.account.id }, offer.nonce);
    if (this.closed||!this.isCurrentLink(link)) throw new Error("Community is closed or connection replaced.");
    this.events.onStatus(expectedAccountId ? "Ответ подготовлен. Отправляем через защищённую переписку…" : "Подготовлен ответ для "+offer.name+". Передайте ему код ответа.");
    return answerCode;
    } catch (error) {
      if (this.pending.get(offer.from)?.pc === pc) this.pending.delete(offer.from);
      try { pc.close(); } catch { /* closed */ }
      throw error;
    }
  }

  /** Guest: apply exactly one signed answer to this current link. A retry of
   * the identical signed answer awaits its original operation, never asks
   * WebRTC to apply it twice or discards authenticated admission proof. */
  async completeJoin(answerCode: string, expectedHostAccountId?: string): Promise<void> {
    if (this.closed || this.role !== 'guest') throw new Error('Community is closed or not a guest session.');
    const link=this.hostLink;
    if(!link)throw new Error('No current community connection offer.');
    const answer=await verifyAnswerCode(this.identity,this.invite,answerCode);
    if(this.closed||this.kicked||!this.isCurrentLink(link))throw new Error('Community connection replaced.');
    // An authenticated DM may not override a previously pinned owner.
    if((this.expectedHostAccountId!==undefined&&answer.accountId!==this.expectedHostAccountId)||
       (expectedHostAccountId!==undefined&&answer.accountId!==expectedHostAccountId))throw new Error('Community owner account mismatch.');
    // New hosts bind the signed answer to the exact signed offer nonce.
    // Older answers have no nonce; authenticated DM exchange IDs still
    // scope them, but legacy/manual clients cannot prove this binding.
    if(answer.offerNonce!==undefined&&answer.offerNonce!==link.offerNonce)throw new Error('Stale community answer generation.');
    let state=link.answer;
    if(state){
      if(state.signature!==answer.sig||state.nonce!==answer.nonce)throw new Error('Conflicting community answer for this connection. Retry with a fresh offer.');
    }else{
      if(link.pc.signalingState!=='have-local-offer')throw new Error('Community connection is not waiting for an answer.');
      const current:GuestAnswer={signature:answer.sig,nonce:answer.nonce,authenticatedAccountId:expectedHostAccountId,application:Promise.resolve()};
      link.answer=current;state=current;
      current.application=(async()=>{
        await link.pc.setRemoteDescription({type:'answer',sdp:answer.sdp});
        if(this.closed||this.kicked||!this.isCurrentLink(link))throw new Error('Community connection replaced.');
        link.username=answer.username;link.accountId=answer.accountId;
        if(current.authenticatedAccountId){this.expectedHostAccountId=current.authenticatedAccountId;this.authenticatedAnswerAccountId=current.authenticatedAccountId;}
        this.events.onStatus('Ответ принят. Устанавливаем соединение…');
      })();
    }
    // An exact answer previously pasted manually may later arrive over an
    // authenticated DM. It can upgrade provenance only for this identical
    // answer and the current link's independently verified signed roster.
    if(expectedHostAccountId)state.authenticatedAccountId=expectedHostAccountId;
    await state.application;
    if(this.closed||this.kicked||!this.isCurrentLink(link))throw new Error('Community connection replaced.');
    if(state.authenticatedAccountId){
      if(this.expectedHostAccountId!==undefined&&this.expectedHostAccountId!==state.authenticatedAccountId)throw new Error('Community owner account mismatch.');
      this.expectedHostAccountId=state.authenticatedAccountId;this.authenticatedAnswerAccountId=state.authenticatedAccountId;
      if(!this.hostAccountVerified&&link.rosterOwnerAccountId===state.authenticatedAccountId){this.hostAccountVerified=true;await this.persist();}
    }
  }
  private rosterMember(pub: string, name: string, fallbackRole: string, username?: string, accountId?: string): RosterMember {
    const voice = this.voiceState.get(pub) ?? { inVoice: false, sharing: false };
    return {
      pub, name,
      username, accountId,
      roles: this.memberRoles.get(pub) ?? [fallbackRole],
      muted: this.mutedSet.has(pub),
      inVoice: voice.inVoice,
      sharing: voice.sharing,
    };
  }

  private async publishRoster(): Promise<void> {
    if (this.closed || this.deleting || this.role !== 'host') return;
    const members: RosterMember[] = [this.rosterMember(this.identity.pub, this.myName, 'owner', this.account.username, this.account.id)];
    for (const peer of this.peers.values()) members.push(this.rosterMember(peer.pub, peer.name, 'member', peer.username, peer.accountId));
    this.rosterEpoch += 1;
    const epoch = this.rosterEpoch;
    const roster = await signRoster(this.identity, this.invite.roomId, epoch, members, this.roleDefs);
    if (this.closed || epoch !== this.rosterEpoch) return;
    await this.persist();
    if (this.closed || epoch !== this.rosterEpoch) return;
    this.events.onRoster(members, this.roleDefs);
    this.broadcast(JSON.stringify(roster));
    void this.recorded?.refresh().catch(()=>{});
  }

  private broadcast(raw: string): void {
    if (this.closed) return;
    if (this.role === 'host') {
      for (const peer of this.peers.values()) {
        if (peer.dc && peer.channelOpen) { try { peer.dc.send(raw); } catch { /* link is closing */ } }
      }
    } else if (this.hostLink?.dc && this.hostLink.channelOpen) {
      try { this.hostLink.dc.send(raw); } catch { /* link is closing */ }
    }
  }

  /** Sends a sealed, signed control message (media signaling, voice state, administration). */
  async sendSignal(inner: Record<string, unknown>): Promise<void> {
    if (this.closed || this.kicked) return;
    const envelope = await sealEnvelope(this.identity, this.roomKey, { ...inner, from: this.identity.pub });
    if (this.closed || this.kicked) return;
    this.seen.add(envelope.id);
    this.broadcast(JSON.stringify(envelope));
  }

  /** Tells the community whether this device is in voice / sharing its screen. */
  async setVoiceState(inVoice: boolean, sharing: boolean): Promise<void> {
    if (this.role === 'host') {
      this.voiceState.set(this.identity.pub, { inVoice, sharing });
      await this.publishRoster();
    } else {
      if((inVoice&&!this.canPublish(this.identity.pub,'speak'))||(sharing&&!this.canPublish(this.identity.pub,'screen')))throw new Error('Community role does not grant this media permission.');
      await this.sendSignal({ t: 'rtc', kind: 'state', inVoice, sharing });
    }
  }

  hasPermission(pub: string, permission: P2PPermission): boolean {
    if (pub === this.invite.hostPub) return true;
    const roles = this.memberRoles.get(pub) ?? [];
    return this.roleDefs.some((role) => roles.includes(role.id) && role.permissions.includes(permission));
  }

  private canPublish(pub:string,permission:'chat'|'speak'|'screen'):boolean {
    return !this.mutedSet.has(pub)&&this.hasPermission(pub,permission);
  }
  private clampVoice(pub:string,voice:VoiceFlags):VoiceFlags {
    return {inVoice:voice.inVoice&&this.canPublish(pub,'speak'),sharing:voice.sharing&&this.canPublish(pub,'screen')};
  }

  async createRole(name: string, permissions: P2PPermission[]): Promise<void> {
    const clean = name.trim().slice(0, 32);
    if (!clean) throw new Error('Укажите название роли.');
    const allowed = permissions.filter((item, index) => (P2P_PERMISSIONS as readonly string[]).includes(item) && permissions.indexOf(item) === index);
    if (!allowed.length) throw new Error('Выберите хотя бы одно право для роли.');
    if (this.roleDefs.length >= P2P_LIMITS.maxRoles) throw new Error('Достигнут лимит ролей.');
    if (this.roleDefs.some((role) => role.name.toLowerCase() === clean.toLowerCase())) throw new Error('Роль с таким названием уже есть.');
    const role: RoleDef = { id: 'r-' + randomId().slice(0, 8), name: clean, permissions: allowed };
    if (this.role === 'host') { this.roleDefs = [...this.roleDefs, role]; await this.publishRoster(); }
    else await this.sendSignal({ t: 'admin', action: 'createRole', role });
  }

  private applyRoles(pub: string, roleIds: string[]): void {
    const valid = roleIds.filter((id) => id !== 'owner' && this.roleDefs.some((role) => role.id === id));
    const unique = Array.from(new Set(valid));
    this.memberRoles.set(pub, unique.length ? unique : ['member']);
    const voice=this.voiceState.get(pub);if(voice)this.voiceState.set(pub,this.clampVoice(pub,voice));
  }

  async setMemberRoles(pub: string, roleIds: string[]): Promise<void> {
    if (pub === this.invite.hostPub) throw new Error('Роли владельца изменить нельзя.');
    if (this.role === 'host') { if (!this.memberRoles.has(pub)) throw new Error("Unknown community member."); this.applyRoles(pub, roleIds); await this.publishRoster(); }
    else await this.sendSignal({ t: 'admin', action: 'setRoles', pub, roles: roleIds });
  }

  private applyMuted(pub: string, muted: boolean): void {
    if (muted) {
      this.mutedSet.add(pub);
      this.voiceState.set(pub, { inVoice: false, sharing: false });
    } else {
      this.mutedSet.delete(pub);
    }
  }

  async setMuted(pub: string, muted: boolean): Promise<void> {
    if (pub === this.invite.hostPub) throw new Error('Владельца сообщества нельзя заглушить.');
    if (this.role === 'host') { if (!this.memberRoles.has(pub)) throw new Error("Unknown community member."); this.applyMuted(pub, muted); await this.publishRoster(); }
    else await this.sendSignal({ t: 'admin', action: 'mute', pub, muted });
  }

  private async kickHost(pub: string): Promise<void> {
    const link = this.peers.get(pub);
    if (!link) return;
    this.banned.add(pub);
    const envelope = await sealEnvelope(this.identity, this.roomKey, { t: 'rtc', kind: 'kicked', to: pub, from: this.identity.pub, reason: 'Действие администратора' });
    this.seen.add(envelope.id);
    try { if (link.dc && link.channelOpen) link.dc.send(JSON.stringify(envelope)); } catch { /* closing */ }
    this.peers.delete(pub);
    this.pending.delete(pub);
    this.memberRoles.delete(pub);
    this.memberAccounts.delete(pub);
    this.mutedSet.delete(pub);
    this.voiceState.delete(pub);
    try { link.dc?.close(); link.pc.close(); } catch { /* already closed */ }
    await this.publishRoster();
  }

  async kickMember(pub: string): Promise<void> {
    if (pub === this.invite.hostPub) throw new Error('Владельца сообщества нельзя исключить.');
    if (this.role === 'host') await this.kickHost(pub);
    else await this.sendSignal({ t: 'admin', action: 'kick', pub });
  }

  private async onWire(link: PeerLink, raw: string): Promise<void> {
    if(this.closed||!this.isCurrentLink(link))return;
    let parsed: { t?: string } | null = null;
    try { parsed = JSON.parse(raw) as { t?: string }; } catch { return; }
    if (!parsed) return;
    if(parsed.t==='recorded-env'){ if(this.recorded&&link.dc)await this.recorded.receive({pub:link.pub,account:link.verifiedAccountId??(this.role==='guest'?this.expectedHostAccountId??'':''),channel:link.dc},raw);return; }
    if (parsed.t === 'roster') {
      if (this.role !== 'guest'||!link.answer) return;
      try{await link.answer.application;}catch{return;}
      if(this.closed||this.kicked||!this.isCurrentLink(link))return;
      const roster = await verifyRoster(this.identity, this.invite, raw);
      if (this.closed || this.kicked||!this.isCurrentLink(link)) return;
      if (roster && roster.epoch > this.rosterEpoch) {
        const owner = roster.members.find(member => member.pub === this.invite.hostPub);
        const self = roster.members.find(member => member.pub === this.identity.pub);
        if (!owner || !self || (this.account.id && self.accountId !== this.account.id)
          || (this.expectedHostAccountId !== undefined && owner.accountId !== this.expectedHostAccountId)){this.recorded?.cancelOpen();this.recorded?.invalidateForwards();return;}
        this.rosterEpoch = roster.epoch;
        this.roleDefs = roster.roleDefs ?? DEFAULT_ROLES;
        const myPriorRoles=this.memberRoles.get(this.identity.pub)?.slice().sort().join(',');const myNewRoles=(self.roles??['member']).slice().sort().join(',');
        if(myPriorRoles!==undefined&&(myPriorRoles!==myNewRoles||this.mutedSet.has(this.identity.pub)!==!!self.muted)){this.recorded?.cancelOpen();this.recorded?.invalidateForwards();}
        this.memberRoles.clear();
        this.mutedSet.clear();
        for (const member of roster.members) {
          this.memberRoles.set(member.pub, member.roles ?? ['member']);
          if (member.muted) this.mutedSet.add(member.pub);
        }
        this.expectedHostAccountId = owner.accountId;
        link.rosterOwnerAccountId=owner.accountId;
        if (this.authenticatedAnswerAccountId && owner.accountId === this.authenticatedAnswerAccountId) this.hostAccountVerified = true;
        this.guestRosterProof = raw;
        this.noteRoster(roster.members);
        this.events.onRoster(roster.members, this.roleDefs);
        await this.persist();
        void this.recorded?.refresh().catch(()=>{});
      } else if (!roster) {
        this.events.onError('Подпись списка участников недействительна.');
      }
      return;
    }
    if (parsed.t !== 'env') return;
    const verified = await verifyEnvelope(this.identity, this.roomKey, raw);
    if (!verified) {
      this.events.onError('Отброшено сообщение с недействительной подписью или шифрованием.');
      return;
    }
    if (this.closed || this.kicked) return;
    const sender = verified.envelope.pub;
    if (this.role === 'host') {
      // A peer may only submit its own envelopes; other peers are never trusted to impersonate a relay.
      if (sender !== link.pub || this.peers.get(sender)!==link) return;
      if (this.seen.has(verified.envelope.id)) return;
      this.seen.add(verified.envelope.id);
      const inner=verified.inner;
      if(inner.t==='ttl-request'){if(validTtlRequest(inner.request))try{await this.acceptTtl(inner.request,link);}catch{/* no ack for failed/unsafe acceptance */}return;}
      if(inner.t==='ttl-accepted')return;
      if(inner.t==='scheduled-request'){if(validScheduledRequest(inner.request))try{await this.acceptScheduled(inner.request,link);}catch{/* no ack for failed/unsafe acceptance */}return;}
      if(inner.t==='scheduled-accepted')return;
      if(inner.t==='admin'||(inner.t==='rtc'&&inner.kind==='state')){await this.handleInner(inner);return;}
      if(inner.t==='rtc'){
        // The host accepts only pairwise media signaling between admitted,
        // unmuted members. A receive-only member may answer a real share;
        // signed roster flags and receiver-side filtering authorize tracks.
        if(inner.kind!=='description'&&inner.kind!=='candidate')return;
        const target=typeof inner.to==='string'?inner.to:'';
        if(!target||target===sender||this.mutedSet.has(sender)||this.mutedSet.has(target)||!this.memberRoles.has(target))return;
        if(target===this.identity.pub)await this.handleInner(inner);
        else {const peer=this.peers.get(target);if(peer?.dc&&peer.channelOpen)try{peer.dc.send(raw);}catch{/* closing */}}
        return;
      }
      if((inner.t!=='chat'&&inner.t!=='file'&&inner.t!=='chunk')||!this.canPublish(sender,'chat'))return;
      const accepted=await this.handleInner(inner);
      if(accepted===false||!this.isCurrentLink(link)||!this.canPublish(sender,'chat'))return;
      for (const peer of this.peers.values()) {
        if (peer.pub !== sender && peer.dc && peer.channelOpen) { try { peer.dc.send(raw); } catch { /* link is closing */ } }
      }
    } else {
      if (sender !== this.invite.hostPub && !this.rosterHas(sender)) return;
      if (this.seen.has(verified.envelope.id)) return;
      this.seen.add(verified.envelope.id);
      if(verified.inner.t==='ttl-accepted'){if(sender===this.invite.hostPub)await this.receiveTtlAcceptance(verified.inner,link);return;}
      if(verified.inner.t==='ttl-request')return;
      if(verified.inner.t==='scheduled-accepted'){if(sender===this.invite.hostPub)await this.receiveScheduledAcceptance(verified.inner,link);return;}
      if(verified.inner.t==='scheduled-request')return;
      await this.handleInner(verified.inner);
    }
  }

  private rosterKnown = new Set<string>();
  private rosterHas(pub: string): boolean { return this.rosterKnown.has(pub); }
  noteRoster(members: RosterMember[]): void { this.rosterKnown = new Set(members.map((member) => member.pub)); }

  private pruneIncomingFiles():void {
    const now=Date.now();for(const [id,file] of this.files)if(file.expiresAt<=now)this.files.delete(id);
  }
  private async handleInner(inner: Record<string, unknown>): Promise<void|boolean> {
    const from = String(inner.from ?? '');
    if (!from) return;
    if (inner.t === 'rtc') {
      if (inner.kind === 'room-deleted') {
        if (this.role === 'guest' && from === this.invite.hostPub && inner.roomId === this.invite.roomId) {
          this.kicked = true;this.recorded?.invalidateForwards();
          this.events.onRemoved?.(this.invite.roomId);
          this.events.onKicked('Community was deleted by its owner.');
          this.close();
        }
        return;
      }
      if (inner.kind === 'kicked') {
        if (this.role === 'guest' && from === this.invite.hostPub && inner.to === this.identity.pub) {
          this.kicked = true;this.recorded?.invalidateForwards();
          this.events.onRemoved?.(this.invite.roomId);
          this.events.onKicked(String(inner.reason ?? ""));
          this.close();
        }
        return;
      }
      if (inner.kind === 'state' && this.role === 'host') {
        // Voice participation and screen sharing are independent permissions.
        // The signed owner roster never repeats disallowed guest claims.
        this.voiceState.set(from,this.clampVoice(from,{inVoice:inner.inVoice===true,sharing:inner.sharing===true}));
        await this.publishRoster();
        return;
      }
      this.events.onSignal(inner);
      return;
    }
    if (inner.t === 'admin') {
      if (this.role === 'host') await this.applyAdminRequest(from, inner);
      return;
    }
    if (inner.t === 'chat') {
      if(typeof inner.id==='string'&&(inner.id.startsWith(SCHEDULED_SUFFIX)||inner.id.startsWith(TTL_PREFIX)))return false;
      if (!this.canPublish(from,'chat')) return;
      const text = String(inner.text ?? '').slice(0, P2P_LIMITS.maxText);
      if (!text) return;
      const entry: ChatEntry = { id: String(inner.id ?? randomId()).slice(0, 128), from, name: cleanName(String(inner.name ?? ''), 'Участник'), ts: Number.isSafeInteger(inner.ts) && Number(inner.ts) >= 0 ? Number(inner.ts) : Date.now(), text };
      if (this.history.some((item) => item.id === entry.id)) return;
      await this.deliver(entry);
    } else if (inner.t === 'file') {
      if (!this.canPublish(from,'chat')) return false;
      this.pruneIncomingFiles();
      const id=typeof inner.id==='string'?inner.id:'';
      const size=inner.size;
      if (!id||id.length>128||typeof size!=='number'||!Number.isSafeInteger(size)||size<0||size>P2P_LIMITS.maxFileBytes)return false;
      const key=from+'\0'+id;
      // Bound incomplete transfers; duplicate metadata cannot reset a live assembly.
      if(this.files.has(key)||this.files.size>=MAX_INCOMING_FILES||[...this.files.values()].filter(item=>item.sender===from).length>=MAX_INCOMING_FILES_PER_MEMBER)return false;
      const total=Math.max(1,Math.ceil(size/P2P_LIMITS.fileChunkBytes));
      this.files.set(key,{sender:from,name:sanitizeFileName(String(inner.fileName??'file')),mime:String(inner.mime??'application/octet-stream').slice(0,100),size,parts:new Array(total),received:0,expiresAt:Date.now()+FILE_ASSEMBLY_TTL_MS});
      return true;
    } else if (inner.t === 'chunk') {
      if(!this.canPublish(from,'chat'))return false;
      this.pruneIncomingFiles();
      const id=typeof inner.id==='string'?inner.id:'';
      if(!id||id.length>128)return false;
      const key=from+'\0'+id,assembly=this.files.get(key);
      if(!assembly)return false;
      const seq=inner.seq,total=inner.total,data=inner.data;
      if(typeof seq!=='number'||!Number.isInteger(seq)||seq<0||seq>=assembly.parts.length||total!==assembly.parts.length||assembly.parts[seq]!==undefined)return false;
      const expected=Math.min(P2P_LIMITS.fileChunkBytes,assembly.size-seq*P2P_LIMITS.fileChunkBytes);
      if(typeof data!=='string'||data.length!==4*Math.ceil(expected/3))return false;
      let chunk:Uint8Array;
      try{chunk=b64ToBytes(data);}catch{return false;}
      if(chunk.length!==expected)return false;
      assembly.parts[seq]=chunk;assembly.received++;
      if(assembly.received===assembly.parts.length){
        this.files.delete(key);
        const blob=new Blob(assembly.parts as BlobPart[],{type:assembly.mime});
        if(blob.size!==assembly.size)return false;
        const url=URL.createObjectURL(blob);
        this.events.onFile({id,name:assembly.name,mime:assembly.mime,size:assembly.size,url});
      }
      return true;
    }
  }

  private async applyAdminRequest(from: string, inner: Record<string, unknown>): Promise<void> {
    const action = String(inner.action ?? '');
    const target = String(inner.pub ?? '');
    if (action === 'createRole') {
      if (!this.hasPermission(from, 'manageRoles')) return;
      const role = inner.role as RoleDef | undefined;
      if (!role || typeof role.id !== 'string' || typeof role.name !== 'string' || !Array.isArray(role.permissions)) return;
      if (this.roleDefs.some((item) => item.id === role.id)) return;
      if (this.roleDefs.length >= P2P_LIMITS.maxRoles) return;
      const permissions = Array.from(new Set(role.permissions.filter((item): item is P2PPermission => typeof item === 'string' && (P2P_PERMISSIONS as readonly string[]).includes(item))));
      this.roleDefs = [...this.roleDefs, { id: role.id.slice(0, 32), name: cleanName(role.name, 'Роль').slice(0, 32), permissions }];
      await this.publishRoster();
    } else if (action === 'setRoles') {
      if (!this.hasPermission(from, 'manageRoles')) return;
      if (!target || target === this.identity.pub || !this.peers.has(target)) return;
      const roles = Array.isArray(inner.roles) ? (inner.roles as unknown[]).map(String) : [];
      this.applyRoles(target, roles);
      await this.publishRoster();
    } else if (action === 'mute') {
      if (!this.hasPermission(from, 'mute')) return;
      if (!target || target === this.identity.pub || !this.peers.has(target)) return;
      this.applyMuted(target, !!inner.muted);
      await this.publishRoster();
    } else if (action === 'kick') {
      if (!this.hasPermission(from, 'kick')) return;
      if (!target || target === this.identity.pub || !this.peers.has(target)) return;
      await this.kickHost(target);
    }
  }

  private async deliver(entry: ChatEntry): Promise<void> {
    if (this.closed || this.kicked) return;
    this.history.push(entry);
    if (this.history.length > P2P_LIMITS.maxHistory) this.history = this.history.slice(-P2P_LIMITS.maxHistory);
    this.events.onMessage(entry);
    await this.persist();
  }

  private scheduledLive():boolean {return !this.closed&&!this.kicked&&!this.deleting&&!!this.account.id;}
  private failScheduledPending():void {
    for(const pending of this.scheduledPending.values()){clearTimeout(pending.timer);pending.reject(new Error('Scheduled community delivery is unconfirmed.'));}
    this.scheduledPending.clear();
  }
  private async loadScheduledHistory():Promise<void>{
    // Existing rooms can open normally even when a scheduler ledger is not
    // supported. Scheduling itself fails closed at the native acceptance step.
    try{
      const recent=this.events.onScheduledLoad
        ?await this.events.onScheduledLoad(this.invite.roomId)
        :await invoke<ChatEntry[]>('p2p_scheduled_load',{accountId:this.account.id,roomId:this.invite.roomId});
      if(!this.scheduledLive()||!Array.isArray(recent)||recent.length>P2P_LIMITS.maxHistory)return;
      const merged=new Map(this.history.map(e=>[e.id,e]));
      for(const entry of recent){
        const id=typeof entry?.id==='string'?entry.id.slice(SCHEDULED_SUFFIX.length):'';
        if(validScheduledId(id)&&validScheduledEntry(entry,id))merged.set(entry.id,entry);
      }
      this.history=[...merged.values()].sort((a,b)=>a.ts-b.ts).slice(-P2P_LIMITS.maxHistory);
    }catch{/* ordinary community history remains available */}
  }
  private rememberScheduled(entry:ChatEntry):void{
    if(!this.scheduledLive()||this.history.some(item=>item.id===entry.id))return;
    this.history.push({...entry});if(this.history.length>P2P_LIMITS.maxHistory)this.history=this.history.slice(-P2P_LIMITS.maxHistory);
    this.events.onMessage({...entry});
    void this.persist();
  }
  private async acceptScheduled(request:ScheduledCommunityRequest,link?:PeerLink):Promise<void>{
    if(this.role!=='host'||!this.scheduledLive()||!validScheduledRequest(request)||request.roomId!==this.invite.roomId)throw new Error('Scheduled community cannot send now.');
    const sender=request.senderPub;
    const authorized=()=>this.scheduledLive()&&this.canPublish(sender,'chat')&&!this.banned.has(sender)&&
      (link?this.isCurrentLink(link)&&this.peers.get(sender)===link&&link.channelOpen&&link.pub===sender&&
        link.verifiedAccountId===request.senderAccountId&&this.memberAccounts.get(sender)===request.senderAccountId:
        sender===this.identity.pub&&request.senderAccountId===this.account.id);
    if(!authorized()||!(await this.identity.verify(sender,scheduledPayload(request),request.signature))||!authorized()){
      if(!link)throw new Error('Scheduled community sender is not authorized.');return;
    }
    const senderName=link?.name??this.myName;
    let accepted:ScheduledCommunityAcceptance;
    try{
      accepted=this.events.onScheduledAccept
        ?await this.events.onScheduledAccept(request,senderName)
        :await invoke<ScheduledCommunityAcceptance>('p2p_scheduled_accept',{accountId:this.account.id,request,senderName});
      if(!accepted||typeof accepted.fresh!=='boolean'||!validScheduledEntry(accepted.entry,request.clientId)||
          accepted.entry.from!==sender||accepted.entry.text!==request.text)throw new Error('Invalid scheduled acceptance.');
    }catch{throw new Error('Scheduled community delivery is unconfirmed.');}
    // Acceptance is now durable. Session closure may prevent relaying it,
    // but subsequent retry still receives the same original accepted entry.
    if(!this.scheduledLive())throw new Error('Scheduled community delivery is unconfirmed.');
    if(accepted.fresh)this.rememberScheduled(accepted.entry);
    const envelope=await sealEnvelope(this.identity,this.roomKey,{t:'scheduled-accepted',roomId:this.invite.roomId,
      clientId:request.clientId,dueAt:request.dueAt,senderAccountId:request.senderAccountId,entry:accepted.entry,from:this.identity.pub});
    if(!this.scheduledLive())throw new Error('Scheduled community delivery is unconfirmed.');
    if(accepted.fresh)this.broadcast(JSON.stringify(envelope));
    else if(link&&this.isCurrentLink(link)&&link.channelOpen&&link.dc)try{link.dc.send(JSON.stringify(envelope));}catch{/* same ID retry */}
  }
  private async receiveScheduledAcceptance(inner:Record<string,unknown>,link:PeerLink):Promise<void>{
    if(this.role!=='guest'||!this.scheduledLive()||!this.hostAccountVerified||this.hostLink!==link||!link.channelOpen||
      inner.from!==this.invite.hostPub||inner.roomId!==this.invite.roomId||!validScheduledId(inner.clientId)||
      !Number.isSafeInteger(inner.dueAt)||Number(inner.dueAt)<0||typeof inner.senderAccountId!=='string'||
      !validScheduledEntry(inner.entry,inner.clientId))return;
    const entry=inner.entry, pending=this.scheduledPending.get(inner.clientId);
    if(entry.from===this.identity.pub){
      // A host receipt for our own occurrence resolves only the matching
      // request, on the same live authenticated link/account/room.
      if(inner.senderAccountId!==this.account.id||!pending||
        pending.link!==link||pending.request.dueAt!==inner.dueAt||pending.request.text!==entry.text)return;
      this.scheduledPending.delete(inner.clientId);clearTimeout(pending.timer);
      this.rememberScheduled(entry);pending.resolve();
    }else{
      // The room owner is the signed authority for accepted history. This
      // is host acceptance, not a read/delivery receipt from other peers.
      this.rememberScheduled(entry);
    }
  }
  /** Resolves only after encrypted durable host acceptance. No fallback to
   * ordinary chat for old peers, and a retry keeps the original UUID/due. */
  async sendScheduledText(text:string,clientId:string,dueAt:number):Promise<void>{
    if(!this.scheduledLive()||!this.isConnected()||!this.canPublish(this.identity.pub,'chat')||!validScheduledId(clientId)||
      !Number.isSafeInteger(dueAt)||dueAt<0||dueAt>Date.now()+120_000||!validScheduledText(text.trim()))throw new Error('Scheduled community cannot send now.');
    if(this.role==='guest'&&(!this.hostAccountVerified||!this.hostLink?.channelOpen||!this.hostLink.dc))throw new Error('Authenticated community owner is unavailable.');
    const body={roomId:this.invite.roomId,senderPub:this.identity.pub,senderAccountId:this.account.id!,clientId,dueAt,text:text.trim()};
    const request:ScheduledCommunityRequest={...body,signature:await this.identity.sign(scheduledPayload(body))};
    if(!this.scheduledLive()||!this.isConnected()||!this.canPublish(this.identity.pub,'chat'))throw new Error('Scheduled community cannot send now.');
    if(this.role==='host'){await this.acceptScheduled(request);return;}
    const link=this.hostLink;
    if(!link?.dc||!link.channelOpen||!this.hostAccountVerified||this.scheduledPending.has(clientId)||this.scheduledPending.size>=16)throw new Error('Scheduled community cannot send now.');
    const envelope=await sealEnvelope(this.identity,this.roomKey,{t:'scheduled-request',request,from:this.identity.pub});
    if(!this.scheduledLive()||this.hostLink!==link||!link.channelOpen||link.dc.readyState!=='open'||this.scheduledPending.has(clientId))throw new Error('Scheduled community cannot send now.');
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{if(this.scheduledPending.get(clientId)?.timer===timer)this.scheduledPending.delete(clientId);reject(new Error('Scheduled community delivery is unconfirmed.'));},12_000);
      this.scheduledPending.set(clientId,{request,link,timer,resolve,reject});
      try{link.dc!.send(JSON.stringify(envelope));}
      catch{clearTimeout(timer);this.scheduledPending.delete(clientId);reject(new Error('Scheduled community delivery is unconfirmed.'));}
    });
  }



  private ttlNow():number{return Math.max(Date.now(),this.ttlWallStart+Math.max(0,performance.now()-this.ttlMonoStart),this.ttlFloor);}
  private clearTtlPending():void{
    for(const pending of this.ttlPending.values()){clearTimeout(pending.timer);pending.reject(new Error('Disappearing message delivery is unconfirmed.'));}
    this.ttlPending.clear();
  }
  private pruneTtl():void{
    this.ttlFloor=Math.floor(this.ttlNow());
    const expired=this.history.filter(e=>isTtlEntry(e)&&(!validTtlEntry(e)||e.expiresAt<=this.ttlFloor)).map(e=>e.id);
    if(expired.length){const ids=new Set(expired);this.history=this.history.filter(e=>!ids.has(e.id));this.events.onExpired?.(expired);}
    if(this.ttlTimer!==null){clearTimeout(this.ttlTimer);this.ttlTimer=null;}
    if(this.closed||this.kicked||this.deleting)return;
    const soonest=this.history.reduce((min,e)=>validTtlEntry(e)?Math.min(min,e.expiresAt):min,Infinity);
    if(Number.isFinite(soonest)){
      this.ttlTimer=setTimeout(()=>{
        this.ttlTimer=null;this.pruneTtl();void this.persist();
        if(this.role==='host')void this.loadTtlHistory(false);
      },Math.max(1,Math.min(60_000,soonest-this.ttlFloor)));
    }
  }
  private async loadTtlHistory(merge:boolean):Promise<void>{
    try{
      const latest=this.events.onTtlLoad?await this.events.onTtlLoad(this.invite.roomId):
        await invoke<TtlEntry[]>('p2p_ttl_load',{accountId:this.account.id,roomId:this.invite.roomId});
      if(!merge||!this.scheduledLive()||!Array.isArray(latest)||latest.length>P2P_LIMITS.maxHistory)return;
      const merged=new Map(this.history.map(e=>[e.id,e]));
      for(const entry of latest)if(await verifyTtlEntry(this.identity,this.invite.roomId,this.invite.hostPub,entry,this.ttlNow())&&this.scheduledLive())merged.set(entry.id,entry);
      if(!this.scheduledLive())return;
      this.history=[...merged.values()].sort((a,b)=>a.ts-b.ts).slice(-P2P_LIMITS.maxHistory);
      this.ttlTouched=this.ttlTouched||this.history.some(isTtlEntry);this.pruneTtl();
    }catch{/* ordinary community chat does not depend on TTL ledger support */}
  }
  private rememberTtl(entry:TtlEntry):void{
    this.ttlTouched=true;this.pruneTtl();
    if(!this.scheduledLive()||entry.expiresAt<=this.ttlNow()||this.history.some(e=>e.id===entry.id))return;
    this.history.push({...entry});if(this.history.length>P2P_LIMITS.maxHistory)this.history=this.history.slice(-P2P_LIMITS.maxHistory);
    this.events.onMessage({...entry});this.pruneTtl();void this.persist();
  }
  private async acceptTtl(request:TtlRequest,link?:PeerLink):Promise<void>{
    if(this.role!=='host'||!this.scheduledLive()||!validTtlRequest(request)||request.roomId!==this.invite.roomId)throw new Error('Disappearing message cannot send now.');
    const sender=request.senderPub;
    const authorized=()=>this.scheduledLive()&&this.canPublish(sender,'chat')&&!this.banned.has(sender)&&
      (link?this.isCurrentLink(link)&&this.peers.get(sender)===link&&link.channelOpen&&link.pub===sender&&
        link.verifiedAccountId===request.senderAccountId&&this.memberAccounts.get(sender)===request.senderAccountId:
        sender===this.identity.pub&&request.senderAccountId===this.account.id);
    if(!authorized()||!(await this.identity.verify(sender,ttlRequestPayload(request),request.signature))||!authorized())throw new Error('Disappearing message sender not authorized.');
    let accepted:TtlAcceptance;
    try{
      accepted=this.events.onTtlAccept?await this.events.onTtlAccept(request,link?.name??this.myName):
        await invoke<TtlAcceptance>('p2p_ttl_accept',{accountId:this.account.id,request,senderName:link?.name??this.myName});
      const e=accepted?.entry;
      if(!accepted||typeof accepted.fresh!=='boolean'||!validTtlEntry(e)||e.id!==TTL_PREFIX+request.clientId||e.from!==sender||
          e.senderAccountId!==request.senderAccountId||e.text!==request.text||e.ttlSeconds!==request.ttlSeconds||
          !(await verifyTtlEntry(this.identity,this.invite.roomId,this.identity.pub,e,this.ttlNow())))throw new Error('Invalid disappearing acceptance.');
    }catch{throw new Error('Disappearing message delivery is unconfirmed.');}
    if(!this.scheduledLive()||accepted.entry.expiresAt<=this.ttlNow())throw new Error('Disappearing message expired.');
    if(accepted.fresh)this.rememberTtl(accepted.entry);
    const envelope=await sealEnvelope(this.identity,this.roomKey,{t:'ttl-accepted',roomId:this.invite.roomId,clientId:request.clientId,requestedAt:request.requestedAt,entry:accepted.entry,from:this.identity.pub});
    if(!this.scheduledLive()||accepted.entry.expiresAt<=this.ttlNow())throw new Error('Disappearing message expired.');
    if(accepted.fresh)this.broadcast(JSON.stringify(envelope));
    else if(link&&this.isCurrentLink(link)&&link.channelOpen&&link.dc)try{link.dc.send(JSON.stringify(envelope));}catch{/* same ID retry */}
  }
  private async receiveTtlAcceptance(inner:Record<string,unknown>,link:PeerLink):Promise<void>{
    if(this.role!=='guest'||!this.scheduledLive()||!this.hostAccountVerified||this.hostLink!==link||!link.channelOpen||
      inner.from!==this.invite.hostPub||inner.roomId!==this.invite.roomId||!validScheduledId(inner.clientId)||!Number.isSafeInteger(inner.requestedAt)||
      !validTtlEntry(inner.entry)||inner.entry.id!==TTL_PREFIX+inner.clientId||
      !(await verifyTtlEntry(this.identity,this.invite.roomId,this.invite.hostPub,inner.entry,this.ttlNow()))||
      !this.scheduledLive()||this.hostLink!==link||!link.channelOpen)return;
    const entry=inner.entry,pending=this.ttlPending.get(inner.clientId);
    if(entry.from===this.identity.pub){
      if(entry.senderAccountId!==this.account.id||!pending||pending.link!==link||pending.request.requestedAt!==inner.requestedAt||
        pending.request.text!==entry.text||pending.request.ttlSeconds!==entry.ttlSeconds)return;
      this.ttlPending.delete(inner.clientId);clearTimeout(pending.timer);this.rememberTtl(entry);pending.resolve();
    }else this.rememberTtl(entry);
  }
  async sendDisappearingText(text:string,ttlSeconds:number,clientId:string=crypto.randomUUID(),requestedAt:number=Date.now()):Promise<void>{
    if(!this.scheduledLive()||!this.isConnected()||!this.canPublish(this.identity.pub,'chat')||!validScheduledId(clientId)||
      !validTtlSeconds(ttlSeconds)||!Number.isSafeInteger(requestedAt)||requestedAt<0||!validScheduledText(text.trim()))throw new Error('Disappearing message cannot send now.');
    if(this.role==='guest'&&(!this.hostAccountVerified||!this.hostLink?.channelOpen||!this.hostLink.dc))throw new Error('Authenticated community owner is unavailable.');
    const body={roomId:this.invite.roomId,senderPub:this.identity.pub,senderAccountId:this.account.id!,clientId,requestedAt,ttlSeconds,text:text.trim()};
    const request:TtlRequest={...body,signature:await this.identity.sign(ttlRequestPayload(body))};
    if(!this.scheduledLive()||!this.isConnected()||!this.canPublish(this.identity.pub,'chat'))throw new Error('Disappearing message cannot send now.');
    if(this.role==='host'){await this.acceptTtl(request);return;}
    const link=this.hostLink;
    if(!link?.dc||!link.channelOpen||!this.hostAccountVerified||this.ttlPending.has(clientId)||this.ttlPending.size>=16)throw new Error('Disappearing message cannot send now.');
    const envelope=await sealEnvelope(this.identity,this.roomKey,{t:'ttl-request',request,from:this.identity.pub});
    if(!this.scheduledLive()||this.hostLink!==link||!link.channelOpen||link.dc.readyState!=='open'||this.ttlPending.has(clientId))throw new Error('Disappearing message cannot send now.');
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{if(this.ttlPending.get(clientId)?.timer===timer)this.ttlPending.delete(clientId);reject(new Error('Disappearing message delivery is unconfirmed.'));},12_000);
      this.ttlPending.set(clientId,{request,link,timer,resolve,reject});
      try{link.dc!.send(JSON.stringify(envelope));}catch{clearTimeout(timer);this.ttlPending.delete(clientId);reject(new Error('Disappearing message delivery is unconfirmed.'));}
    });
  }

  async sendText(text: string): Promise<void> {
    if (this.closed || this.kicked || !this.isConnected()) throw new Error("Community is not connected.");
    if (!this.canPublish(this.identity.pub,'chat')) throw new Error('Community role or mute does not permit chat.');
    const value = text.trim();
    if (!value) return;
    if (value.length > P2P_LIMITS.maxText) throw new Error('Сообщение длиннее ' + P2P_LIMITS.maxText + ' символов.');
    const entry: ChatEntry = { id: randomId(), from: this.identity.pub, name: this.myName, ts: Date.now(), text: value };
    const envelope = await sealEnvelope(this.identity, this.roomKey, { t: 'chat', id: entry.id, from: entry.from, name: entry.name, ts: entry.ts, text: entry.text });
    if(this.closed||!this.canPublish(this.identity.pub,'chat'))throw new Error('Community chat permission revoked.');
    this.seen.add(envelope.id);
    await this.deliver(entry);
    if(!this.closed&&this.canPublish(this.identity.pub,'chat'))this.broadcast(JSON.stringify(envelope));
  }

  async sendFile(file: File): Promise<void> {
    if (this.closed || this.kicked || !this.isConnected()) throw new Error("Community is not connected.");
    if (!this.canPublish(this.identity.pub,'chat')) throw new Error('Community role or mute does not permit files.');
    if (file.size > P2P_LIMITS.maxFileBytes) throw new Error('Файл больше ' + Math.round(P2P_LIMITS.maxFileBytes / 1024 / 1024) + ' МБ.');
    const id = randomId();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const meta = await sealEnvelope(this.identity, this.roomKey, { t: 'file', id, from: this.identity.pub, name: this.myName, ts: Date.now(), fileName: sanitizeFileName(file.name), mime: file.type || 'application/octet-stream', size: bytes.length });
    if(this.closed||!this.canPublish(this.identity.pub,'chat'))throw new Error('Community file permission revoked.');
    this.seen.add(meta.id);
    this.broadcast(JSON.stringify(meta));
    const total = Math.max(1, Math.ceil(bytes.length / P2P_LIMITS.fileChunkBytes));
    for (let seq = 0; seq < total; seq += 1) {
      if (this.closed || !this.canPublish(this.identity.pub,'chat')) return;
      const chunk = bytes.subarray(seq * P2P_LIMITS.fileChunkBytes, (seq + 1) * P2P_LIMITS.fileChunkBytes);
      const envelope = await sealEnvelope(this.identity, this.roomKey, { t: 'chunk', id, from: this.identity.pub, seq, total, data: bytesToB64(chunk) });
      if(this.closed||!this.canPublish(this.identity.pub,'chat'))return;
      this.seen.add(envelope.id);
      this.broadcast(JSON.stringify(envelope));
    }
  }

  /** Explicit owner deletion: connected guests get an authenticated room
   * deletion signal. Offline guests can't receive a live P2P notification. */
  async deleteOwnedCommunity(): Promise<void> {
    if (this.closed || this.deleting || this.role !== 'host') throw new Error('Community is closed or not owned by this device.');
    this.deleting = true;this.recorded?.invalidateForwards();
    try {
      const envelope = await sealEnvelope(this.identity, this.roomKey, {
        t: 'rtc', kind: 'room-deleted', roomId: this.invite.roomId, from: this.identity.pub,
      });
      if (this.closed) return;
      this.broadcast(JSON.stringify(envelope));
      // Let reliable DataChannels flush their queued notification before
      // closing; this is best-effort, not an offline delivery guarantee.
      for (let i = 0; i < 20 && [...this.peers.values()].some(peer => (peer.dc?.bufferedAmount ?? 0) > 0); i++)
        await new Promise(resolve => setTimeout(resolve, 25));
      this.events.onRemoved?.(this.invite.roomId);
    } finally { this.close(); }
  }
  supportsRecordedMedia():boolean{return !!this.recorded&&this.scheduledLive()&&(this.role==='host'||this.hostAccountVerified&&!!this.hostLink?.channelOpen);}
  async sendRecordedMedia(blob:Blob,kind:RecordedMediaKind,durationMs:number,viewOnce:boolean):Promise<void>{if(!this.recorded||!this.supportsRecordedMedia()||!this.canPublish(this.identity.pub,'chat'))throw Error('Recorded media unavailable.');await this.recorded.send(blob,kind,durationMs,viewOnce);}
  invalidatePreparedRecordedForwards():void{this.recorded?.invalidateForwards();}
  async prepareForwardedRecordedMedia(mediaId:string,includeSender:boolean):Promise<PreparedRecordedForward>{if(!this.recorded||!this.supportsRecordedMedia())throw Error('Recorded media unavailable.');return this.recorded.prepareForward(mediaId,includeSender);}
  async sendForwardedRecordedMedia(cap:PreparedRecordedForward,clientId:string,requestedAt:number):Promise<void>{if(!this.recorded||!this.supportsRecordedMedia()||!this.canPublish(this.identity.pub,'chat'))throw Error('Recorded media unavailable.');await this.recorded.sendPreparedForward(cap,clientId,requestedAt);}
  cancelRecordedMediaOpen(mediaId?:string):void{this.recorded?.cancelOpen(mediaId);}
  async openRecordedMedia(mediaId:string):Promise<Blob>{if(!this.recorded||!this.supportsRecordedMedia())throw Error('Recorded media unavailable.');return this.recorded.open(mediaId);}
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.recorded?.close();
    if(this.ttlTimer!==null){clearTimeout(this.ttlTimer);this.ttlTimer=null;}
    this.failScheduledPending();this.clearTtlPending();this.recorded?.cancelOpen();
    for (const peer of this.peers.values()) { try { peer.dc?.close(); peer.pc.close(); } catch { /* already closed */ } }
    for (const pending of this.pending.values()) { try { pending.pc.close(); } catch { /* already closed */ } }
    if (this.hostLink) { try { this.hostLink.dc?.close(); this.hostLink.pc.close(); } catch { /* already closed */ } }
    this.peers.clear();
    this.pending.clear();
    this.files.clear();
  }
}
