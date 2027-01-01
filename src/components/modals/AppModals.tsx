import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AtSign, Trash2 } from 'lucide-react';
import { Avatar, Modal, StatusIndicator } from '../ui';
import { DevBadge } from '../ui/DevBadge';
import { t, useLocale, localizeError, type MessageKey } from '../../localization';

export type FriendUser = { id: string; username: string; displayName: string; status: string };
export type FriendsOverview = { friends: FriendUser[]; incoming: FriendUser[]; outgoing: FriendUser[]; blocked: FriendUser[] };
export type RemoteAuditEntry = { id: string; actorId: string; peerId: string; callId: string; conversationId: string; signalType: string; payload: string; createdAt: string };
export type UpdateCheck = { available: boolean; currentVersion: string; latestVersion: string; notes: string; url: string; sha256: string; pubDate: string };
export type PeerProfile = { id: string; username: string; displayName: string; status: string; bio: string; lastSeenAt?: string | null };

function formatDateTime(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

/* ------------------------------------------------------------------ */
/* Audit log                                                           */
/* ------------------------------------------------------------------ */
export function AuditModal({ entries, loading, error, currentUserId, onClose }: {
  entries: RemoteAuditEntry[]; loading: boolean; error: string; currentUserId: string; onClose: () => void;
}) {
  const locale = useLocale();
  return <Modal title={t('audit.title')} eyebrow="OPENCORD / AUDIT" description={t('audit.hint')} closeLabel={t('settings.close')} onClose={onClose} size="lg">
    {loading && <p className="oc-hint">{t('common.loading')}</p>}
    {error && <p className="oc-error">{error}</p>}
    {!loading && !error && entries.length === 0 && <p className="oc-hint">{t('audit.empty')}</p>}
    {entries.length > 0 && <div className="audit-list">{entries.map((entry) => <div className="audit-row" key={entry.id}>
      <strong>{entry.signalType}</strong>
      <small>{formatDateTime(entry.createdAt, locale)}</small>
      <small>{entry.actorId === currentUserId ? t('audit.you') : t('audit.peer')} · {entry.payload.slice(0, 220)}</small>
    </div>)}</div>}
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Password & recovery codes                                           */
/* ------------------------------------------------------------------ */
export function PasswordModal({ current, next, saving, error, done, busy, recoveryError, recoveryCodes, onCurrent, onNext, onSubmit, onGenerate, onClose }: {
  current: string; next: string; saving: boolean; error: string; done: boolean; busy: boolean;
  recoveryError: string; recoveryCodes: string[];
  onCurrent: (value: string) => void; onNext: (value: string) => void; onSubmit: () => void; onGenerate: () => void; onClose: () => void;
}) {
  useLocale();
  return <Modal title={t('password.title')} eyebrow="OPENCORD / SECURITY" closeLabel={t('settings.close')} onClose={onClose} size="md">
    <form className="password-form" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <label className="oc-field-label" htmlFor="password-current">{t('password.current')}</label>
      <input id="password-current" type="password" autoComplete="current-password" value={current} onChange={(event) => onCurrent(event.target.value)} placeholder={t('password.current')} />
      <label className="oc-field-label" htmlFor="password-new">{t('password.new')}</label>
      <input id="password-new" type="password" autoComplete="new-password" maxLength={128} value={next} onChange={(event) => onNext(event.target.value)} placeholder={t('password.new')} />
      <button type="submit" className="oc-btn oc-btn--primary" disabled={saving || !current || next.length < 8}>{saving ? t('common.loading') : t('password.save')}</button>
    </form>
    {error && <p className="oc-error">{error}</p>}
    {done && <p className="oc-success">{t('password.done')}</p>}
    <div className="oc-btn-row">
      <button type="button" className="oc-btn" disabled={busy} onClick={onGenerate}>{busy ? t('common.loading') : t('recovery.generate')}</button>
    </div>
    {recoveryError && <p className="oc-error">{recoveryError}</p>}
    {recoveryCodes.length > 0 && <>
      <p className="oc-hint">{t('recovery.saveHint')}</p>
      <pre className="recovery-codes">{recoveryCodes.join('\n')}</pre>
    </>}
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */
function FriendRow({ user, children }: { user: FriendUser; children: React.ReactNode }) {
  return <div className="friend-row">
    <div><strong>{user.displayName}</strong><DevBadge username={user.username} /><small>@{user.username}</small></div>
    {children}
  </div>;
}

export function FriendsModal({ overview, query, results, error, loading, onQuery, onSearch, onAction, onClose }: {
  overview: FriendsOverview | null; query: string; results: FriendUser[]; error: string; loading: boolean;
  onQuery: (value: string) => void; onSearch: () => void; onAction: (command: string, userId: string) => void; onClose: () => void;
}) {
  useLocale();
  const action = (command: string, userId: string) => () => onAction(command, userId);
  return <Modal title={t('friends.title')} eyebrow="OPENCORD / FRIENDS" closeLabel={t('settings.close')} onClose={onClose} size="md">
    <form className="friends-search" onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
      <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t('friends.search')} aria-label={t('friends.search')} />
      <button type="submit" className="oc-btn">{t('friends.find')}</button>
    </form>
    {loading && <p className="oc-hint">{t('common.loading')}</p>}
    {error && <p className="oc-error">{error}</p>}
    {results.length > 0 && <>
      <h4 className="friends-section-title">{t('friends.searchResults')}</h4>
      <div className="friends-list">{results.map((user) => <FriendRow key={user.id} user={user}>
        <button type="button" className="oc-btn" onClick={action('friends_request', user.id)}>{t('friends.add')}</button>
      </FriendRow>)}</div>
    </>}
    {overview && <>
      <h4 className="friends-section-title">{t('friends.incoming')}</h4>
      <div className="friends-list">{overview.incoming.length === 0 ? <p className="oc-hint">{t('friends.empty')}</p> : overview.incoming.map((user) => <FriendRow key={user.id} user={user}>
        <button type="button" className="oc-btn oc-btn--primary" onClick={action('friends_accept', user.id)}>{t('friends.accept')}</button>
        <button type="button" className="oc-btn" onClick={action('friends_decline', user.id)}>{t('friends.decline')}</button>
      </FriendRow>)}</div>
      <h4 className="friends-section-title">{t('friends.outgoing')}</h4>
      <div className="friends-list">{overview.outgoing.length === 0 ? <p className="oc-hint">{t('friends.empty')}</p> : overview.outgoing.map((user) => <FriendRow key={user.id} user={user}>
        <button type="button" className="oc-btn" onClick={action('friends_cancel', user.id)}>{t('friends.cancel')}</button>
        <button type="button" className="oc-btn" onClick={action('friends_block', user.id)}>{t('friends.block')}</button>
      </FriendRow>)}</div>
      <h4 className="friends-section-title">{t('friends.list')}</h4>
      <div className="friends-list">{overview.friends.length === 0 ? <p className="oc-hint">{t('friends.empty')}</p> : overview.friends.map((user) => <FriendRow key={user.id} user={user}>
        <button type="button" className="oc-btn" onClick={action('friends_remove', user.id)}>{t('friends.remove')}</button>
        <button type="button" className="oc-btn" onClick={action('friends_block', user.id)}>{t('friends.block')}</button>
      </FriendRow>)}</div>
    </>}
    {overview && overview.blocked.length > 0 && <>
      <h4 className="friends-section-title">{t('friends.blocked')}</h4>
      <div className="friends-list">{overview.blocked.map((user) => <FriendRow key={user.id} user={user}>
        <button type="button" className="oc-btn" onClick={action('friends_unblock', user.id)}>{t('friends.unblock')}</button>
      </FriendRow>)}</div>
    </>}
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Updates                                                             */
/* ------------------------------------------------------------------ */
export function UpdatesModal({ loading, error, check, downloading, downloadPath, downloadError, onCheck, onDownload, onLaunch, onClose }: {
  loading: boolean; error: string; check: UpdateCheck | null; downloading: boolean; downloadPath: string; downloadError: string;
  onCheck: () => void; onDownload: () => void; onLaunch: () => void; onClose: () => void;
}) {
  useLocale();
  return <Modal title={t('updates.title')} eyebrow="OPENCORD / UPDATES" description={t('updates.hint')} closeLabel={t('settings.close')} onClose={onClose} size="md">
    {loading && <p className="oc-hint">{t('common.loading')}</p>}
    {error && <p className="oc-error">{error}</p>}
    {!loading && !error && check && (check.available ? <>
      <p className="update-version">{t('updates.available')} <b>{check.latestVersion}</b></p>
      {check.notes && <p className="oc-hint">{check.notes}</p>}
      <div className="update-meta">
        <p className="oc-hint">SHA-256</p>
        <code>{check.sha256}</code>
        <p className="oc-hint">URL</p>
        <code>{check.url}</code>
      </div>
      <div className="oc-btn-row">
        <button type="button" className="oc-btn oc-btn--primary" disabled={downloading} onClick={onDownload}>{downloading ? t('updates.downloading') : t('updates.download')}</button>
      </div>
      {downloadError && <p className="oc-error">{downloadError}</p>}
      {downloadPath && <>
        <p className="oc-success">{t('updates.downloaded')} {downloadPath}</p>
        <div className="oc-btn-row">
          <button type="button" className="oc-btn oc-btn--primary" onClick={onLaunch}>{t('updates.runInstaller')}</button>
        </div>
      </>}
    </> : <p className="oc-success">{t('updates.upToDate')} {check.currentVersion}</p>)}
    <div className="oc-btn-row">
      <button type="button" className="oc-btn" disabled={loading} onClick={onCheck}>{t('updates.check')}</button>
    </div>
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Safety number                                                       */
/* ------------------------------------------------------------------ */
export function SafetyModal({ loading, error, code, protocol, onReset, onRecoverDevice, onClose }: {
  loading: boolean; error: string; code: string; protocol: string; onReset: () => void; onRecoverDevice?: () => void; onClose: () => void;
}) {
  useLocale();
  return <Modal title={t('safety.title')} eyebrow="OPENCORD / SAFETY NUMBER" description={t('safety.hint')} closeLabel={t('settings.close')} onClose={onClose} size="md">
    {loading ? <p className="oc-hint">{t('common.loading')}</p> : error ? <p className="oc-error">{error}</p> : <div className="safety-code">{code}</div>}
    <p className="oc-hint">{t('safety.protocol')} {t(('safety.protocol.' + (protocol || 'none')) as MessageKey)}</p>
    <p className="oc-hint">{t('safety.note')}</p>
    <div className="oc-btn-row">
      <button type="button" className="oc-btn" onClick={onReset}>{t('safety.reset')}</button>
      {onRecoverDevice&&<button type="button" className="oc-btn oc-btn--primary" onClick={onRecoverDevice}>{t('deviceRecovery.action')}</button>}
    </div>
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Peer profile                                                        */
/* ------------------------------------------------------------------ */
export function PeerProfileModal({ profile, avatarUrl, bannerUrl, error, onClose }: {
  profile: PeerProfile; avatarUrl: string | null; bannerUrl: string | null; error: string; onClose: () => void;
}) {
  useLocale();
  const statusKey = profile.status === 'dnd' || profile.status === 'busy' ? 'dnd' : profile.status === 'playing' ? 'playing' : profile.status === 'online' ? 'online' : 'offline';
    const indicatorStatus = statusKey === 'dnd' ? 'do-not-disturb' as const : statusKey;
  const statusLabel = t(('peer.' + statusKey) as MessageKey);
  const fallbackLetter = profile.displayName.trim().charAt(0).toLocaleUpperCase() || '@';
  return <Modal title={t('profile.peerTitle')} eyebrow="OPENCORD / PROFILE" closeLabel={t('settings.close')} onClose={onClose} size="md" className="oc-dialog--peer" titleDot={false}>
    <div className="peer-profile">
      <div className={`peer-cover${bannerUrl ? ' peer-cover--image' : ''}`} style={bannerUrl ? { backgroundImage: `url(${bannerUrl})` } : undefined}>
        {!bannerUrl && <span className="peer-cover-mark" aria-hidden="true">{fallbackLetter}</span>}
      </div>
      <div className="peer-profile-hero">
        <span className={`peer-profile-avatar peer-profile-avatar--${statusKey}`}>
          <Avatar src={avatarUrl ?? undefined} name={profile.displayName} size="xl" />
        </span>
        <div className="peer-profile-title">
          <h3>{profile.displayName} <DevBadge username={profile.username} /></h3>
          <p><AtSign size={13} aria-hidden="true" />{profile.username}</p>
        </div>
        <span className={`peer-profile-status peer-profile-status--${statusKey}`}><StatusIndicator status={indicatorStatus} label={statusLabel} />{statusLabel}</span>
      </div>
      <div className="peer-profile-body">
        {error && <p className="oc-error">{error}</p>}
        <section className="peer-about-card">
          <span className="peer-section-label">{t('profile.about')}</span>
          <p className={profile.bio ? '' : 'peer-about-empty'}>{profile.bio || t('profile.noBio')}</p>
        </section>
        <dl className="peer-facts">
          <div><dt>{t('profile.username')}</dt><dd>@{profile.username}</dd></div>
          <div><dt>{t('profile.status')}</dt><dd><span className={`peer-inline-status peer-profile-status--${statusKey}`}><StatusIndicator status={indicatorStatus} label={statusLabel} />{statusLabel}</span></dd></div>
          {profile.status !== 'online' && profile.lastSeenAt && <div><dt>{t('profile.lastSeen')}</dt><dd>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(profile.lastSeenAt))}</dd></div>}
        </dl>
      </div>
    </div>
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Destructive confirmation                                            */
/* ------------------------------------------------------------------ */
export function ConfirmDeleteModal({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  useLocale();
  return <Modal
    title={t('chat.deleteConfirmTitle')}
    description={t('chat.deleteConfirmText')}
    icon={<Trash2 size={19} />}
    titleDot={false}
    className="oc-dialog--danger"
    closeLabel={t('common.close')}
    onClose={onCancel}
    size="sm"
    footer={<>
      <button type="button" className="oc-btn" onClick={onCancel}>{t('common.cancel')}</button>
      <button type="button" className="oc-btn oc-btn--danger" onClick={onConfirm}>{t('chat.delete')}</button>
    </>}
  >
    {null}
  </Modal>;
}

/* ------------------------------------------------------------------ */
/* Linked-device history transfer                                      */
/* ------------------------------------------------------------------ */
type TransferDevice = { id: string; name: string; createdAt?: string; lastSeenAt?: string; revokedAt?: string | null; current?: boolean };
type TransferStart = { id: string; code: string; expiresAt: string; sourceDeviceId: string; targetDeviceId: string; targetDeviceName: string };
type TransferClaim = { id: string; sourceDeviceId: string; sourceDeviceName: string; sourcePublicKey: string; expiresAt: string };
type TransferImport = { importedMessages: number; importedSessions: number; serverAcknowledged: boolean };

/**
 * Linked-device transfer: the source device encrypts its decrypted history and
 * ratchet sessions for one confirmed target device. Only ciphertext transits
 * the server; the one-time code is shown on the source and typed on the target.
 */
export function HistoryTransferModal({ onClose, onImported }: { onClose: () => void; onImported?: () => void }) {
  useLocale();
  const [devices, setDevices] = useState<TransferDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState<TransferStart | null>(null);
  const [code, setCode] = useState('');
  const [imported, setImported] = useState<TransferImport | null>(null);
  const [revoked, setRevoked] = useState(false);

  useEffect(() => {
    let active = true;
    invoke<TransferDevice[]>('devices_list')
      .then((list) => { if (active) setDevices((list || []).filter((item) => !item.revokedAt && !item.current)); })
      .catch((err) => { if (active) setError(localizeError(String(err))); })
      .finally(() => { if (active) setLoadingDevices(false); });
    return () => { active = false; };
  }, []);

  const startTransfer = async (target: TransferDevice) => {
    setBusy(true); setError(''); setRevoked(false);
    try {
      setStarted(await invoke<TransferStart>('history_transfer_start', { targetDeviceId: target.id }));
    } catch (err) { setError(localizeError(String(err))); }
    finally { setBusy(false); }
  };

  const revoke = async () => {
    if (!started) return;
    setError('');
    try { await invoke('history_transfer_revoke', { transferId: started.id }); setStarted(null); setRevoked(true); }
    catch (err) { setError(localizeError(String(err))); }
  };

  const claimAndImport = async () => {
    const normalized = code.replace(/\D/g, '');
    if (normalized.length !== 8) { setError(t('transfer.codeInvalid')); return; }
    setBusy(true); setError('');
    try {
      const claim = await invoke<TransferClaim>('history_transfer_claim', { code: normalized });
      const result = await invoke<TransferImport>('history_transfer_import', { transferId: claim.id, code: normalized, sourcePublicKey: claim.sourcePublicKey });
      setImported(result);
      setCode('');
      onImported?.();
    } catch (err) { setError(localizeError(String(err))); }
    finally { setBusy(false); }
  };

  return <Modal title={t('transfer.title')} eyebrow="OPENCORD / HISTORY TRANSFER" description={t('transfer.hint')} closeLabel={t('settings.close')} onClose={onClose} size="md">
    <p className="oc-hint">{t('transfer.note')}</p>
    {loadingDevices && <p className="oc-hint">{t('common.loading')}</p>}
    {!loadingDevices && devices.length === 0 && <p className="oc-hint">{t('transfer.noDevices')}</p>}
    {devices.length > 0 && !started && <div className="transfer-devices">
      {devices.map((device) => <div className="transfer-device" key={device.id}>
        <div><strong>{device.name}</strong><small>{device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : ''}</small></div>
        <button type="button" className="oc-btn oc-btn--primary" disabled={busy} onClick={() => void startTransfer(device)}>{t('transfer.start')}</button>
      </div>)}
    </div>}
    {started && <div className="transfer-code">
      <p className="oc-hint">{t('transfer.started', { name: started.targetDeviceName })}</p>
      <div className="transfer-code-value" aria-label={t('transfer.codeLabel')}>{started.code}</div>
      <p className="oc-hint">{t('transfer.codeLabel')}: <b>{started.code}</b></p>
      <p className="oc-hint">{t('transfer.expires', { time: new Date(started.expiresAt).toLocaleTimeString() })}</p>
      <div className="oc-btn-row">
        <button type="button" className="oc-btn" onClick={() => void revoke()}>{t('transfer.revoke')}</button>
      </div>
    </div>}
    {revoked && <p className="oc-hint">{t('transfer.revoked')}</p>}
    <div className="transfer-block">
      <h3>{t('transfer.targetTitle')}</h3>
      <p className="oc-hint">{t('transfer.targetHint')}</p>
      <label className="account-field"><span>{t('transfer.codeLabel')}</span>
        <input value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={12} placeholder={t('transfer.codePlaceholder')} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))} />
      </label>
      <div className="oc-btn-row">
        <button type="button" className="oc-btn oc-btn--primary" disabled={busy || code.replace(/\D/g, '').length !== 8} onClick={() => void claimAndImport()}>{busy ? t('transfer.importing') : t('transfer.import')}</button>
      </div>
      {imported && <p className="oc-success">{t('transfer.imported', { messages: imported.importedMessages, sessions: imported.importedSessions })}</p>}
    </div>
    {error && <p className="oc-error">{error}</p>}
  </Modal>;
}
