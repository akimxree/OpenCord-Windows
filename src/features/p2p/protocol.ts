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

export type ChatEntry = { id: string; from: string; name: string; ts: number; text: string };
export type IncomingFile = { id: string; name: string; mime: string; size: number; url: string };

export type Envelope = { t: 'env'; id: string; pub: string; sealed: string; sig: string };

type CodeBase = { v: 1; roomId: string; from: string; name: string; nonce: string; sdp: string; username?: string; accountId?: string };
export type OfferCode = CodeBase & { kind: 'offer'; sig: string };
export type AnswerCode = CodeBase & { kind: 'answer'; to: string; sig: string };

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

export async function decodeInvite(code: string, identity: P2PIdentity): Promise<Invite> {
  const trimmed = code.trim();
  if (!trimmed.startsWith('ocp2p1:')) throw new Error('Это не код приглашения в сообщество (ожидается префикс ocp2p1:).');
  let invite: Invite;
  try {
    invite = JSON.parse(new TextDecoder().decode(b64UrlToBytes(trimmed.slice(7)))) as Invite;
  } catch {
    throw new Error('Код приглашения повреждён.');
  }
  if (!invite || invite.v !== 1 || typeof invite.hostPub !== 'string' || typeof invite.secret !== 'string') throw new Error('Код приглашения повреждён.');
  if (invite.hostPub === identity.pub) throw new Error('Это ваше собственное приглашение.');
  if (invite.max < P2P_LIMITS.minParticipants || invite.max > P2P_LIMITS.maxParticipants) throw new Error('Недопустимый лимит участников в приглашении.');
  if (Date.now() > invite.expiresAt) throw new Error('Срок действия приглашения истёк.');
  if (b64ToBytes(invite.secret).length !== 32) throw new Error('Некорректный секрет комнаты.');
  const { sig, ...body } = invite;
  if (!(await identity.verify(invite.hostPub, invitePayload(body), sig))) throw new Error('Подпись приглашения недействительна.');
  return invite;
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

export async function createOfferCode(identity: P2PIdentity, invite: Invite, name: string, sdp: string, account?: { username?: string; id?: string }): Promise<string> {
  const body = { v: 1 as const, kind: 'offer' as const, roomId: invite.roomId, from: identity.pub, name: cleanName(name, 'Гость'), nonce: randomId(), sdp, username: account?.username, accountId: account?.id };
  const signed = await signCode(identity, body);
  return 'ocp2p1:' + bytesToB64Url(utf8(JSON.stringify(signed)));
}

export async function createAnswerCode(identity: P2PIdentity, invite: Invite, name: string, to: string, sdp: string, account?: { username?: string; id?: string }): Promise<string> {
  const body = { v: 1 as const, kind: 'answer' as const, roomId: invite.roomId, from: identity.pub, to, name: cleanName(name, 'Владелец'), nonce: randomId(), sdp, username: account?.username, accountId: account?.id };
  const signed = await signCode(identity, body);
  return 'ocp2p1:' + bytesToB64Url(utf8(JSON.stringify(signed)));
}

function decodeCode(code: string): unknown {
  const trimmed = code.trim();
  if (!trimmed.startsWith('ocp2p1:')) throw new Error('Это не код подключения (ожидается префикс ocp2p1:).');
  try {
    return JSON.parse(new TextDecoder().decode(b64UrlToBytes(trimmed.slice(7))));
  } catch {
    throw new Error('Код подключения повреждён.');
  }
}

export async function verifyOfferCode(identity: P2PIdentity, invite: Invite, code: string): Promise<OfferCode> {
  const parsed = decodeCode(code) as OfferCode;
  if (!parsed || parsed.v !== 1 || parsed.kind !== 'offer' || typeof parsed.sdp !== 'string' || typeof parsed.from !== 'string') throw new Error('Код не является offer-кодом участника.');
  if (parsed.roomId !== invite.roomId) throw new Error('Код относится к другой комнате.');
  if (parsed.from === identity.pub) throw new Error('Нельзя подключить собственный код.');
  if (Date.now() > invite.expiresAt) throw new Error('Срок действия приглашения истёк.');
  if (!(await verifyCode(identity, parsed, parsed.from))) throw new Error('Подпись offer-кода недействительна.');
  return parsed;
}

export async function verifyAnswerCode(identity: P2PIdentity, invite: Invite, code: string): Promise<AnswerCode> {
  const parsed = decodeCode(code) as AnswerCode;
  if (!parsed || parsed.v !== 1 || parsed.kind !== 'answer' || typeof parsed.sdp !== 'string' || typeof parsed.from !== 'string') throw new Error('Код не является answer-кодом.');
  if (parsed.roomId !== invite.roomId) throw new Error('Код относится к другой комнате.');
  if (parsed.from !== invite.hostPub) throw new Error('Ответ подписан не хозяином комнаты.');
  if (parsed.to !== identity.pub) throw new Error('Этот ответ предназначен другому участнику.');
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
    const roster = JSON.parse(raw) as Roster;
    if (!roster || roster.t !== 'roster' || roster.roomId !== invite.roomId || !Array.isArray(roster.members)) return null;
    if (roster.members.length > invite.max) return null;
    for (const member of roster.members) {
      if (!member || typeof member.pub !== 'string' || typeof member.name !== 'string' || !Array.isArray(member.roles)) return null;
    }
    const { sig, ...body } = roster;
    if (!(await identity.verify(invite.hostPub, JSON.stringify(body), sig))) return null;
    return { ...roster, roleDefs: cleanRoleDefs(roster.roleDefs) };
  } catch {
    return null;
  }
}
