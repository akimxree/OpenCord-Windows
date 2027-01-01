// P2P community protocol (no OpenCord backend involved).
// - invite: signed by the host device key, carries room id, limits, expiry, secret
// - offer/answer: manually exchanged SDP codes, each signed by the sender key
// - envelope: AES-GCM(room secret) + Ed25519 signature, relayed host-to-peers
// - roster: host-signed list of members with roles and voice flags
import { b64ToBytes, bytesToB64, bytesToB64Url, b64UrlToBytes, randomBytes, randomId, utf8, type P2PIdentity } from './crypto';

export const P2P_LIMITS = {
  minParticipants: 2,
  maxParticipants: 10,
  maxTitle: 64,
  maxName: 48,
  maxText: 4000,
  maxFileBytes: 2 * 1024 * 1024,
  fileChunkBytes: 12 * 1024,
  maxHistory: 200,
  maxRoles: 16,
  maxSavedMembers: 256,
  inviteTtlMinutes: 60,
};

export const P2P_PERMISSIONS = ['manageRoles', 'kick', 'mute', 'chat', 'speak', 'screen'] as const;
export type P2PPermission = (typeof P2P_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<P2PPermission, string> = {
  manageRoles: 'Управлять ролями',
  kick: 'Исключать участников',
  mute: 'Заглушать участников',
  chat: 'Писать в чат',
  speak: 'Говорить в голосе',
  screen: 'Показывать экран',
};

export type RoleDef = { id: string; name: string; permissions: P2PPermission[] };

export const DEFAULT_ROLES: RoleDef[] = [
  { id: 'owner', name: 'Владелец', permissions: ['manageRoles', 'kick', 'mute', 'chat', 'speak', 'screen'] },
  { id: 'admin', name: 'Администратор', permissions: ['manageRoles', 'kick', 'mute', 'chat', 'speak', 'screen'] },
  { id: 'moderator', name: 'Модератор', permissions: ['kick', 'mute', 'chat', 'speak', 'screen'] },
  { id: 'member', name: 'Участник', permissions: ['chat', 'speak', 'screen'] },
];

export type Invite = {
  v: 1;
  roomId: string;
  title: string;
  hostPub: string;
  hostName: string;
  max: number;
  createdAt: number;
  expiresAt: number;
  secret: string;
  sig: string;
};

export type RosterMember = { pub: string; name: string; username?: string; accountId?: string; roles: string[]; muted?: boolean; inVoice?: boolean; sharing?: boolean };
export type Roster = { t: 'roster'; roomId: string; epoch: number; members: RosterMember[]; roleDefs?: RoleDef[]; sig: string };

export type ChatEntry = { id: string; from: string; name: string; ts: number; text: string; expiresAt?:number; ttlSeconds?:number; senderAccountId?:string; ttlHostProof?:string };
/** Only locally authenticated/encrypted records may enter restore(); never
 * deserialize a bearer invitation as this type. */
export type SavedHostState = {
  roleDefs: RoleDef[];
  memberRoles: [string, string[]][];
  memberAccounts: [string, string][];
  banned: string[];
  muted: string[];
  rosterEpoch: number;
};
export type SavedCommunity = {
  v: 1;
  accountId: string;
  devicePub: string;
  roomId: string;
  title: string;
  role: 'host' | 'guest';
  invite: Invite;
  updatedAt: number;
  history: ChatEntry[];
  ttlPrunedAt?:number;
  hostAccountId?: string;
  /** Present only after authenticated encrypted direct-message answer. */
  hostAccountVerified?: true;
  hostState?: SavedHostState;
  guestRosterProof?: string;
};

// Scheduled request proof signs an ordered array (not object property order).
// Envelope encryption/signatures also bind the request to its admitted peer.
export type ScheduledCommunityRequest = {roomId:string;senderPub:string;senderAccountId:string;clientId:string;dueAt:number;text:string;signature:string};
export type ScheduledCommunityAcceptance = {entry:ChatEntry;fresh:boolean};
export const SCHEDULED_SUFFIX='scheduled:';
export function validScheduledId(value:unknown):value is string {
  return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)&&value!=='00000000-0000-0000-0000-000000000000';
}
export function scheduledPayload(r:Omit<ScheduledCommunityRequest,'signature'>):string {
  return JSON.stringify(['opencord-p2p-scheduled-v1',r.roomId,r.senderPub,r.senderAccountId,r.clientId,r.dueAt,r.text]);
}
export function validScheduledText(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.trim()===value&&value.length<=P2P_LIMITS.maxText&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value);
}
export function validScheduledRequest(value:unknown):value is ScheduledCommunityRequest {
  if(!value||typeof value!=='object')return false;
  const r=value as ScheduledCommunityRequest;
  return Object.keys(r).length===7&&typeof r.roomId==='string'&&/^[a-f0-9]{24}$/.test(r.roomId)
    &&typeof r.senderPub==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(r.senderPub)
    &&typeof r.senderAccountId==='string'&&r.senderAccountId.length>0&&r.senderAccountId.length<=128&&!/\s/.test(r.senderAccountId)
    &&validScheduledId(r.clientId)&&safeEpoch(r.dueAt)&&validScheduledText(r.text)
    &&typeof r.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(r.signature);
}
export function validScheduledEntry(value:unknown,clientId:string):value is ChatEntry {
  if(!value||typeof value!=='object')return false;
  const e=value as ChatEntry;
  return Object.keys(e).length===5&&e.id===SCHEDULED_SUFFIX+clientId&&typeof e.from==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(e.from)
    &&typeof e.name==='string'&&e.name.length>0&&e.name.length<=P2P_LIMITS.maxName&&!/[\u0000-\u001f\u007f-\u009f]/.test(e.name)
    &&safeEpoch(e.ts)&&validScheduledText(e.text);
}


export const TTL_PREFIX='ttl:';
export const TTL_MIN_SECONDS=5, TTL_MAX_SECONDS=2_592_000;
export type TtlRequest={roomId:string;senderPub:string;senderAccountId:string;clientId:string;requestedAt:number;ttlSeconds:number;text:string;signature:string};
export type TtlEntry=ChatEntry&{expiresAt:number;ttlSeconds:number;senderAccountId:string;ttlHostProof:string};
export type TtlAcceptance={entry:TtlEntry;fresh:boolean};
export const validTtlSeconds=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=TTL_MIN_SECONDS&&n<=TTL_MAX_SECONDS;
export const isTtlEntry=(e:ChatEntry):boolean=>e.id.startsWith(TTL_PREFIX)||e.expiresAt!==undefined||e.ttlSeconds!==undefined||e.ttlHostProof!==undefined;
export function ttlRequestPayload(r:Omit<TtlRequest,'signature'>):string{return JSON.stringify(['opencord-p2p-ttl-request-v1',r.roomId,r.senderPub,r.senderAccountId,r.clientId,r.requestedAt,r.ttlSeconds,r.text]);}
export function ttlEntryPayload(roomId:string,e:TtlEntry):string{return JSON.stringify(['opencord-p2p-ttl-accepted-v1',roomId,e.id,e.from,e.senderAccountId,e.name,e.ts,e.expiresAt,e.ttlSeconds,e.text]);}
const pubKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(v);
const sigKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(v);
const actor=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[\s\u0000-\u001f\u007f-\u009f]/.test(v);
export function validTtlRequest(value:unknown):value is TtlRequest{
  if(!value||typeof value!=='object')return false;
  const r=value as TtlRequest;
  return Object.keys(r).length===8&&typeof r.roomId==='string'&&/^[a-f0-9]{24}$/.test(r.roomId)&&pubKey(r.senderPub)&&actor(r.senderAccountId)&&validScheduledId(r.clientId)
    &&safeEpoch(r.requestedAt)&&validTtlSeconds(r.ttlSeconds)&&validScheduledText(r.text)&&sigKey(r.signature);
}
export function validTtlEntry(value:unknown):value is TtlEntry{
  if(!value||typeof value!=='object')return false;
  const e=value as TtlEntry;
  return Object.keys(e).length===9&&typeof e.id==='string'&&e.id.startsWith(TTL_PREFIX)&&validScheduledId(e.id.slice(TTL_PREFIX.length))&&pubKey(e.from)
    &&typeof e.name==='string'&&e.name.length>0&&e.name.length<=P2P_LIMITS.maxName&&!/[\u0000-\u001f\u007f-\u009f]/.test(e.name)&&safeEpoch(e.ts)
    &&validScheduledText(e.text)&&safeEpoch(e.expiresAt)&&validTtlSeconds(e.ttlSeconds)&&e.expiresAt===e.ts+e.ttlSeconds*1000&&actor(e.senderAccountId)&&sigKey(e.ttlHostProof);
}
export async function verifyTtlEntry(identity:P2PIdentity,roomId:string,hostPub:string,value:unknown,now=Date.now()):Promise<boolean>{
  return validTtlEntry(value)&&value.expiresAt>now&&value.ts<=now+120_000&&await identity.verify(hostPub,ttlEntryPayload(roomId,value),value.ttlHostProof);
}


// Recorded-media protocol is intentionally distinct from generic file/chat
// traffic. Receipts carry metadata only; bytes require a targeted host grant.
export const RECORDED_CHUNK_BYTES=24*1024;
export const RECORDED_AUDIO_BYTES=8*1024*1024,RECORDED_VIDEO_BYTES=50*1024*1024;
export const RECORDED_PHOTO_BYTES=8*1024*1024;
export type RecordedMediaKind='audio'|'video'|'photo';
export type RecordedForwardMetadata={senderDisplayName:string|null};
export function validRecordedForward(value:unknown):value is RecordedForwardMetadata{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1)return false;const name=(value as RecordedForwardMetadata).senderDisplayName;return name===null||typeof name==='string'&&name.trim()===name&&name.length>0&&name.length<=48&&!/[\u0000-\u001f\u007f-\u009f]/.test(name);}
export type RecordedMediaRequest={roomId:string;clientId:string;senderPub:string;senderAccountId:string;requestedAt:number;kind:RecordedMediaKind;mime:string;size:number;durationMs:number;viewOnce:boolean;sha256:string;forwarded?:RecordedForwardMetadata;signature:string};
export type RecordedMediaEntry={id:string;roomId:string;from:string;senderAccountId:string;name:string;kind:RecordedMediaKind;mime:string;size:number;durationMs:number;viewOnce:boolean;ts:number;expiresAt:number;hostProof:string;sha256:string;forwarded?:RecordedForwardMetadata};
export type RecordedMediaRecipient={pubKey:string;accountId:string};
export type RecordedMediaOffer={entry:RecordedMediaEntry;recipients:RecordedMediaRecipient[];claimedAccounts:string[]};
export type RecordedMediaClaim={roomId:string;mediaId:string;recipientPub:string;recipientAccountId:string;claimId:string;requestedAt:number;signature:string};
export type RecordedMediaBegin={uploadId:string|null;offer:RecordedMediaOffer|null;chunkBytes:number};
export type RecordedMediaGrant={streamId:string;entry:RecordedMediaEntry;consumed:boolean;chunkBytes:number};
export function validRecordedMedia(kind:unknown,mime:unknown,size:unknown,duration:unknown,viewOnce:unknown=false):boolean{
  if(typeof mime!=='string'||mime.length>128||!(/^[\x20-\x7e]+$/).test(mime)||typeof size!=='number'||!Number.isSafeInteger(size)||size<=0||
    typeof duration!=='number'||!Number.isSafeInteger(duration)||duration<0)return false;
  if(kind==='photo')return viewOnce===true&&duration===0&&size<=RECORDED_PHOTO_BYTES&&['image/png','image/jpeg','image/webp'].includes(mime);
  if(duration===0)return false;
  const container=mime.split(';')[0];
  return kind==='audio'?size<=RECORDED_AUDIO_BYTES&&duration<=600_000&&['audio/webm','audio/mp4','audio/ogg'].includes(container):
    kind==='video'&&size<=RECORDED_VIDEO_BYTES&&duration<=90_000&&['video/webm','video/mp4'].includes(container);
}
const roomKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function recordedRequestPayload(r:Omit<RecordedMediaRequest,'signature'>):string{return JSON.stringify([r.forwarded?'opencord-p2p-recorded-forward-request-v2':'opencord-p2p-recorded-request-v1',r.roomId,r.clientId,r.senderPub,r.senderAccountId,r.requestedAt,r.kind,r.mime,r.size,r.durationMs,r.viewOnce,r.sha256,...(r.forwarded?[r.forwarded.senderDisplayName]:[])]);}
export function recordedOfferPayload(e:RecordedMediaEntry):string{return JSON.stringify([e.forwarded?'opencord-p2p-recorded-forward-offer-v2':'opencord-p2p-recorded-offer-v1',e.id,e.roomId,e.from,e.senderAccountId,e.name,e.kind,e.mime,e.size,e.durationMs,e.viewOnce,e.ts,e.expiresAt,e.sha256,...(e.forwarded?[e.forwarded.senderDisplayName]:[])]);}
export function recordedClaimPayload(c:Omit<RecordedMediaClaim,'signature'>):string{return JSON.stringify(['opencord-p2p-recorded-claim-v1',c.roomId,c.mediaId,c.recipientPub,c.recipientAccountId,c.claimId,c.requestedAt]);}
export function validRecordedRequest(value:unknown):value is RecordedMediaRequest{
  if(!value||typeof value!=='object')return false;const r=value as RecordedMediaRequest;
  return Object.keys(r).length===(r.forwarded===undefined?12:13)&&(r.forwarded===undefined||validRecordedForward(r.forwarded)&&!r.viewOnce&&r.kind!=='photo')&&roomKey(r.roomId)&&validScheduledId(r.clientId)&&pubKey(r.senderPub)&&actor(r.senderAccountId)&&safeEpoch(r.requestedAt)&&validRecordedMedia(r.kind,r.mime,r.size,r.durationMs,r.viewOnce)&&typeof r.viewOnce==='boolean'&&hash(r.sha256)&&sigKey(r.signature);
}
export function validRecordedEntry(value:unknown):value is RecordedMediaEntry{
  if(!value||typeof value!=='object')return false;const e=value as RecordedMediaEntry;
  return Object.keys(e).length===(e.forwarded===undefined?14:15)&&(e.forwarded===undefined||validRecordedForward(e.forwarded)&&!e.viewOnce&&e.kind!=='photo')&&validScheduledId(e.id)&&roomKey(e.roomId)&&pubKey(e.from)&&actor(e.senderAccountId)&&typeof e.name==='string'&&e.name.length>0&&e.name.length<=48&&!/[\u0000-\u001f\u007f-\u009f]/.test(e.name)&&validRecordedMedia(e.kind,e.mime,e.size,e.durationMs,e.viewOnce)&&typeof e.viewOnce==='boolean'&&safeEpoch(e.ts)&&safeEpoch(e.expiresAt)&&(e.viewOnce?e.expiresAt-e.ts===86_400_000:e.expiresAt===253_402_300_799_999)&&hash(e.sha256)&&sigKey(e.hostProof);
}
export function validRecordedClaim(value:unknown):value is RecordedMediaClaim{
  if(!value||typeof value!=='object')return false;const c=value as RecordedMediaClaim;
  return Object.keys(c).length===7&&roomKey(c.roomId)&&validScheduledId(c.mediaId)&&pubKey(c.recipientPub)&&actor(c.recipientAccountId)&&validScheduledId(c.claimId)&&safeEpoch(c.requestedAt)&&sigKey(c.signature);
}
export async function verifyRecordedEntry(identity:P2PIdentity,roomId:string,hostPub:string,e:unknown,now=Date.now()):Promise<boolean>{
  return validRecordedEntry(e)&&e.roomId===roomId&&e.expiresAt>now&&e.ts<=now+120_000&&await identity.verify(hostPub,recordedOfferPayload(e),e.hostProof);
}

export type IncomingFile = { id: string; name: string; mime: string; size: number; url: string };

export type Envelope = { t: 'env'; id: string; pub: string; sealed: string; sig: string };

type CodeBase = { v: 1; roomId: string; from: string; name: string; nonce: string; sdp: string; username?: string; accountId?: string };
export type OfferCode = CodeBase & { kind: 'offer'; sig: string; createdAt?: number; reconnect?: boolean; proof?: string; inviteAuth?: Pick<Invite, "hostName" | "createdAt" | "expiresAt" | "sig"> };
export type AnswerCode = CodeBase & { kind: 'answer'; to: string; sig: string; offerNonce?: string };

export function cleanName(raw: string, fallback: string): string {
  const bs = String.fromCharCode(92);
  const value = raw.replace(new RegExp("[" + bs + "u0000-" + bs + "u001f" + bs + "u007f]", "g"), "").trim().slice(0, P2P_LIMITS.maxName);
  return value || fallback;
}

function cleanRoleDefs(raw: unknown): RoleDef[] {
  if (!Array.isArray(raw)) return DEFAULT_ROLES;
  const out: RoleDef[] = [];
  for (const item of raw.slice(0, P2P_LIMITS.maxRoles)) {
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    if (typeof value.id !== 'string' || typeof value.name !== 'string') continue;
    const permissions = Array.isArray(value.permissions)
      ? (value.permissions as unknown[]).filter((p): p is P2PPermission => typeof p === 'string' && (P2P_PERMISSIONS as readonly string[]).includes(p))
      : [];
    out.push({ id: value.id.slice(0, 32), name: value.name.slice(0, 32), permissions });
  }
  return out.length ? out : DEFAULT_ROLES;
}

export function invitePayload(invite: Omit<Invite, 'sig'>): string {
  return JSON.stringify([invite.v, invite.roomId, invite.title, invite.hostPub, invite.hostName, invite.max, invite.createdAt, invite.expiresAt, invite.secret]);
}

export async function createInvite(identity: P2PIdentity, hostName: string, title: string, max: number, ttlMinutes = P2P_LIMITS.inviteTtlMinutes): Promise<Invite> {
  if (max < P2P_LIMITS.minParticipants || max > P2P_LIMITS.maxParticipants) throw new Error('Участников: от ' + P2P_LIMITS.minParticipants + ' до ' + P2P_LIMITS.maxParticipants + '.');
  const now = Date.now();
  const body = {
    v: 1 as const,
    roomId: randomId(),
    title: (title.trim() || 'P2P-сообщество').slice(0, P2P_LIMITS.maxTitle),
    hostPub: identity.pub,
    hostName: cleanName(hostName, 'Владелец'),
    max,
    createdAt: now,
    expiresAt: now + Math.max(1, Math.min(ttlMinutes, 24 * 60)) * 60_000,
    secret: bytesToB64(randomBytes(32)),
  };
  const sig = await identity.sign(invitePayload(body));
  return { ...body, sig };
}

export function encodeInvite(invite: Invite): string {
  return 'ocp2p1:' + bytesToB64Url(utf8(JSON.stringify(invite)));
}

function keyString(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 32 && value.length <= 256 && !/\s/.test(value);
}
function boundedString(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit;
}
function safeEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

async function verifyInviteRecord(value: unknown, identity: P2PIdentity, allowExpired: boolean): Promise<Invite> {
  const invite = value as Invite;
  if (!invite || invite.v !== 1 || typeof invite.roomId !== 'string' || !/^[a-f0-9]{24}$/.test(invite.roomId)
    || !keyString(invite.hostPub) || !boundedString(invite.title, P2P_LIMITS.maxTitle)
    || !boundedString(invite.hostName, P2P_LIMITS.maxName) || !boundedString(invite.sig, 256)
    || !Number.isInteger(invite.max) || invite.max < P2P_LIMITS.minParticipants || invite.max > P2P_LIMITS.maxParticipants
    || !safeEpoch(invite.createdAt) || !safeEpoch(invite.expiresAt) || invite.expiresAt <= invite.createdAt
    || invite.expiresAt - invite.createdAt > 24 * 60 * 60_000 || invite.createdAt > Date.now() + 5 * 60_000
    || typeof invite.secret !== 'string' || invite.secret.length > 64) throw new Error('Некорректное приглашение сообщества.');
  try { if (b64ToBytes(invite.secret).length !== 32) throw new Error(); } catch { throw new Error('Некорректный секрет сообщества.'); }
  if (!allowExpired && Date.now() > invite.expiresAt) throw new Error('Срок действия приглашения истёк.');
  const { sig, ...body } = invite;
  if (!(await identity.verify(invite.hostPub, invitePayload(body), sig))) throw new Error('Некорректная подпись приглашения.');
  return invite;
}

export async function decodeInvite(code: string, identity: P2PIdentity, allowOwner = false): Promise<Invite> {
  const trimmed = code.trim();
  if (!trimmed.startsWith('ocp2p1:') || trimmed.length > 8192) throw new Error('Код приглашения повреждён.');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(b64UrlToBytes(trimmed.slice(7)))); }
  catch { throw new Error('Код приглашения повреждён.'); }
  const invite = await verifyInviteRecord(value, identity, false);
  if (!allowOwner && invite.hostPub === identity.pub) throw new Error('Cannot join your own invitation.');
  return invite;
}

/** Refresh only the owner's verified, same-room invitation. Do not change
 * room ID, room secret, limits or host key. */
export async function renewHostInvite(identity: P2PIdentity, invite: Invite, hostName: string): Promise<Invite> {
  await verifyInviteRecord(invite, identity, true);
  if (invite.hostPub !== identity.pub) throw new Error('Only the community owner may renew an invitation.');
  const now = Date.now();
  const { sig: _sig, ...old } = invite;
  const body = { ...old, hostName: cleanName(hostName, invite.hostName), createdAt: now, expiresAt: now + P2P_LIMITS.inviteTtlMinutes * 60_000 };
  return { ...body, sig: await identity.sign(invitePayload(body)) };
}

function validRoles(value: unknown): value is RoleDef[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= P2P_LIMITS.maxRoles
    && value.every(role => role && boundedString(role.id, 32) && boundedString(role.name, 32)
      && Array.isArray(role.permissions) && role.permissions.length <= P2P_PERMISSIONS.length
      && role.permissions.every((p: unknown) => (P2P_PERMISSIONS as readonly unknown[]).includes(p)))
    && new Set(value.map(role => role.id)).size === value.length
    && value.some(role => role.id === 'owner') && value.some(role => role.id === 'member');
}
function validHistory(value: unknown): value is ChatEntry[] {
  return Array.isArray(value) && value.length <= P2P_LIMITS.maxHistory
    && value.every(item => item && boundedString(item.id, 128) && keyString(item.from)
      && boundedString(item.name, P2P_LIMITS.maxName) && safeEpoch(item.ts) && boundedString(item.text, P2P_LIMITS.maxText))
    && new Set(value.map(item => item.id)).size === value.length;
}

/** Restores only an authenticated local store record. Guest expiry is relaxed
 * only when a host-signed roster proves that this device was admitted. A raw
 * expired invite still fails decodeInvite and cannot create this record. */
export async function validateSavedCommunity(value: unknown, identity: P2PIdentity, accountId: string): Promise<SavedCommunity> {
  const record = value as SavedCommunity;
  if (!record || record.v !== 1 || !boundedString(accountId, 128) || record.accountId !== accountId
    || record.devicePub !== identity.pub || (record.role !== 'host' && record.role !== 'guest')
    || !safeEpoch(record.updatedAt) || !validHistory(record.history)) throw new Error('Invalid saved community or account.');
  const invite = await verifyInviteRecord(record.invite, identity, true);
  if (record.roomId !== invite.roomId || record.title !== invite.title) throw new Error('Saved community identity mismatch.');
  if (record.role === 'host') {
    if (invite.hostPub !== identity.pub || record.hostAccountId !== accountId || record.hostAccountVerified !== undefined || record.guestRosterProof !== undefined) throw new Error('Saved community owner mismatch.');
    const state = record.hostState;
    if (!state || !validRoles(state.roleDefs) || !safeEpoch(state.rosterEpoch)
      || !Array.isArray(state.memberRoles) || state.memberRoles.length > P2P_LIMITS.maxSavedMembers
      || !Array.isArray(state.memberAccounts) || state.memberAccounts.length > P2P_LIMITS.maxSavedMembers
      || !Array.isArray(state.banned) || state.banned.length > P2P_LIMITS.maxSavedMembers
      || !Array.isArray(state.muted) || state.muted.length > P2P_LIMITS.maxSavedMembers
      || !state.banned.every(keyString) || !state.muted.every(keyString)
      || state.banned.includes(identity.pub) || state.muted.includes(identity.pub)) throw new Error('Invalid saved community state.');
    const roles = new Set(state.roleDefs.map(role => role.id));
    if (!state.memberRoles.every(entry => Array.isArray(entry) && entry.length === 2 && keyString(entry[0])
      && Array.isArray(entry[1]) && entry[1].length > 0 && entry[1].length <= roles.size && entry[1].every(role => roles.has(role))
      && (entry[0] === identity.pub ? entry[1].length === 1 && entry[1][0] === 'owner' : !entry[1].includes('owner')))
      || new Set(state.memberRoles.map(entry => entry[0])).size !== state.memberRoles.length
      || !state.memberRoles.some(([pub]) => pub === identity.pub)
      || new Set([...state.memberRoles.map(([pub]) => pub), ...state.banned]).size > P2P_LIMITS.maxSavedMembers
      || state.muted.some(pub => !state.memberRoles.some(([member]) => member === pub))
      || !state.memberAccounts.every(entry => Array.isArray(entry) && entry.length === 2 && keyString(entry[0]) && boundedString(entry[1], 128)
        && state.memberRoles.some(([member]) => member === entry[0]) && !state.banned.includes(entry[0]))
      || new Set(state.memberAccounts.map(([pub]) => pub)).size !== state.memberAccounts.length
      || !state.memberAccounts.some(([pub,id]) => pub === identity.pub && id === accountId)) throw new Error('Invalid saved member roles.');
  } else {
    if (invite.hostPub === identity.pub || record.hostState !== undefined || (record.hostAccountVerified !== undefined && (record.hostAccountVerified !== true || !boundedString(record.hostAccountId,128))) || !boundedString(record.guestRosterProof, 131072)) throw new Error('Invalid saved guest community.');
    const roster = await verifyRoster(identity, invite, record.guestRosterProof!);
    const host = roster?.members.find(member => member.pub === invite.hostPub);
    const guest = roster?.members.find(member => member.pub === identity.pub);
    if (!roster || !host || !guest || guest.accountId !== accountId || (record.hostAccountId !== undefined && host.accountId !== record.hostAccountId))
      throw new Error('Saved community membership is not verified.');
  }
  const cutoff=Math.max(Date.now(),safeEpoch(record.ttlPrunedAt)?record.ttlPrunedAt!:0);
  const history:ChatEntry[]=[];let ttlSeen=record.ttlPrunedAt!==undefined;
  for(const entry of record.history){if(!isTtlEntry(entry)){history.push(entry);continue;}ttlSeen=true;if(await verifyTtlEntry(identity,invite.roomId,invite.hostPub,entry,cutoff))history.push(entry);}
  return {...record,history,...(ttlSeen?{ttlPrunedAt:cutoff}:{})};
}
export async function roomKeyFromInvite(invite: Invite): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', utf8('opencord-p2p-room-v1|' + invite.secret) as BufferSource);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, value: unknown): Promise<string> {
  const iv = randomBytes(12);
  const plain = utf8(JSON.stringify(value));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain as BufferSource));
  return bytesToB64(iv) + '.' + bytesToB64(cipher);
}

export async function openSealed<T>(key: CryptoKey, sealed: string): Promise<T> {
  const [ivB64, dataB64] = sealed.split('.');
  if (!ivB64 || !dataB64) throw new Error('Повреждённый конверт.');
  const iv = b64ToBytes(ivB64);
  if (iv.length !== 12) throw new Error('Повреждённый конверт.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, b64ToBytes(dataB64) as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

async function signCode<T extends object>(identity: P2PIdentity, body: T): Promise<T & { sig: string }> {
  const sig = await identity.sign(JSON.stringify(body));
  return { ...body, sig };
}

async function verifyCode<T extends { sig: string }>(identity: P2PIdentity, code: T, pub: string): Promise<boolean> {
  const { sig, ...body } = code;
  return identity.verify(pub, JSON.stringify(body), sig);
}

async function offerProof(invite: Invite, body: object): Promise<string> {
  const key = await crypto.subtle.importKey('raw', b64ToBytes(invite.secret) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToB64(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(JSON.stringify(body)) as BufferSource)));
}

export async function createOfferCode(identity: P2PIdentity, invite: Invite, name: string, sdp: string, account?: { username?: string; id?: string }, reconnect = false, offerNonce = randomId()): Promise<string> {
  const body = { v: 1 as const, kind: 'offer' as const, roomId: invite.roomId, from: identity.pub, name: cleanName(name, 'Гость'), nonce: offerNonce, sdp, username: account?.username, accountId: account?.id, createdAt: Date.now(), reconnect, inviteAuth: { hostName: invite.hostName, createdAt: invite.createdAt, expiresAt: invite.expiresAt, sig: invite.sig } };
  const signed = await signCode(identity, { ...body, proof: await offerProof(invite, body) });
  return 'ocp2p1:' + bytesToB64Url(utf8(JSON.stringify(signed)));
}

export async function createAnswerCode(identity: P2PIdentity, invite: Invite, name: string, to: string, sdp: string, account?: { username?: string; id?: string }, offerNonce?: string): Promise<string> {
  const body = { v: 1 as const, kind: 'answer' as const, roomId: invite.roomId, from: identity.pub, to, name: cleanName(name, 'Владелец'), nonce: randomId(), sdp, username: account?.username, accountId: account?.id, ...(offerNonce===undefined?{}:{offerNonce}) };
  const signed = await signCode(identity, body);
  return 'ocp2p1:' + bytesToB64Url(utf8(JSON.stringify(signed)));
}

function decodeCode(code: string): unknown {
  const trimmed = code.trim();
  if (!trimmed.startsWith('ocp2p1:') || trimmed.length > 200000) throw new Error('Это не код подключения (ожидается префикс ocp2p1:).');
  try {
    return JSON.parse(new TextDecoder().decode(b64UrlToBytes(trimmed.slice(7))));
  } catch {
    throw new Error('Код подключения повреждён.');
  }
}

export async function verifyOfferCode(identity: P2PIdentity, invite: Invite, code: string): Promise<OfferCode> {
  const parsed = decodeCode(code) as OfferCode;
  if (!parsed || parsed.v !== 1 || parsed.kind !== 'offer' || !boundedString(parsed.sdp, 131072) || !keyString(parsed.from) || !boundedString(parsed.name, P2P_LIMITS.maxName) || !boundedString(parsed.nonce, 128)) throw new Error('Код не является offer-кодом участника.');
  if (parsed.roomId !== invite.roomId) throw new Error('Код относится к другой комнате.');
  if (parsed.from === identity.pub) throw new Error('Нельзя подключить собственный код.');
  if (Date.now() > invite.expiresAt) throw new Error('Срок действия приглашения истёк.');
  if (!(await verifyCode(identity, parsed, parsed.from))) throw new Error('Подпись offer-кода недействительна.');
  if (parsed.createdAt !== undefined || parsed.proof !== undefined || parsed.reconnect !== undefined) {
    if (!safeEpoch(parsed.createdAt) || parsed.createdAt > Date.now() + 5 * 60_000 || Date.now() - parsed.createdAt > P2P_LIMITS.inviteTtlMinutes * 60_000
      || typeof parsed.reconnect !== 'boolean' || typeof parsed.proof !== 'string') throw new Error('Invalid or expired community connection code.');
    const { sig: _sig, proof, ...proofBody } = parsed;
    if (proof !== await offerProof(invite, proofBody)) throw new Error('Invalid community connection secret proof.');
    // Bind new offers to the original owner's signed invitation validity,
    // not the owner's newly renewed TTL. Only a known admitted device may
    // reconnect using an older signed invitation; session enforces that.
    if (!parsed.inviteAuth) throw new Error('Missing community invitation authorization.');
    const auth = parsed.inviteAuth;
    await verifyInviteRecord({ ...invite, hostName: auth.hostName, createdAt: auth.createdAt, expiresAt: auth.expiresAt, sig: auth.sig }, identity, parsed.reconnect);
  }
  return parsed;
}

export async function verifyAnswerCode(identity: P2PIdentity, invite: Invite, code: string): Promise<AnswerCode> {
  const parsed = decodeCode(code) as AnswerCode;
  if (!parsed || parsed.v !== 1 || parsed.kind !== 'answer' || !boundedString(parsed.sdp, 131072) || !keyString(parsed.from) || !boundedString(parsed.name, P2P_LIMITS.maxName) || !boundedString(parsed.nonce, 128)) throw new Error('Код не является answer-кодом.');
  if (parsed.roomId !== invite.roomId) throw new Error('Код относится к другой комнате.');
  if (parsed.from !== invite.hostPub) throw new Error('Ответ подписан не хозяином комнаты.');
  if (parsed.to !== identity.pub) throw new Error('Этот ответ предназначен другому участнику.');
  if (parsed.offerNonce !== undefined && !boundedString(parsed.offerNonce, 128)) throw new Error('Invalid answer offer nonce.');
  if (!(await verifyCode(identity, parsed, parsed.from))) throw new Error('Подпись answer-кода недействительна.');
  return parsed;
}

export async function sealEnvelope(identity: P2PIdentity, roomKey: CryptoKey, inner: unknown): Promise<Envelope> {
  const id = randomId();
  const sealed = await seal(roomKey, { id, ...(inner as object) });
  const sig = await identity.sign(sealed);
  return { t: 'env', id, pub: identity.pub, sealed, sig };
}

export async function verifyEnvelope(identity: P2PIdentity, roomKey: CryptoKey, raw: string): Promise<{ envelope: Envelope; inner: Record<string, unknown> } | null> {
  try {
    const envelope = JSON.parse(raw) as Envelope;
    if (!envelope || envelope.t !== 'env' || typeof envelope.sealed !== 'string' || typeof envelope.sig !== 'string' || typeof envelope.pub !== 'string') return null;
    if (!(await identity.verify(envelope.pub, envelope.sealed, envelope.sig))) return null;
    const inner = await openSealed<Record<string, unknown>>(roomKey, envelope.sealed);
    if (!inner || inner.from !== envelope.pub) return null;
    return { envelope, inner };
  } catch {
    return null;
  }
}

export async function signRoster(identity: P2PIdentity, roomId: string, epoch: number, members: RosterMember[], roleDefs: RoleDef[]): Promise<Roster> {
  const body = { t: 'roster' as const, roomId, epoch, members, roleDefs };
  const sig = await identity.sign(JSON.stringify(body));
  return { ...body, sig };
}

export async function verifyRoster(identity: P2PIdentity, invite: Invite, raw: string): Promise<Roster | null> {
  try {
    if (typeof raw !== "string" || raw.length > 131072) return null;
    const roster = JSON.parse(raw) as Roster;
    if (!roster || roster.t !== 'roster' || roster.roomId !== invite.roomId || !safeEpoch(roster.epoch) || !Array.isArray(roster.members)) return null;
    if (roster.members.length > invite.max) return null;
    for (const member of roster.members) {
      if (!member || !keyString(member.pub) || !boundedString(member.name, P2P_LIMITS.maxName) || !Array.isArray(member.roles) || member.roles.length > P2P_LIMITS.maxRoles || !member.roles.every(role => boundedString(role, 32))) return null;
    }
    if (new Set(roster.members.map(member => member.pub)).size !== roster.members.length || !roster.members.some(member => member.pub === invite.hostPub && member.roles.includes("owner"))) return null;
    const { sig, ...body } = roster;
    if (!(await identity.verify(invite.hostPub, JSON.stringify(body), sig))) return null;
    return { ...roster, roleDefs: cleanRoleDefs(roster.roleDefs) };
  } catch {
    return null;
  }
}
