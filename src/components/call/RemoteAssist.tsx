import {
  FolderUp, Hand, Keyboard, LoaderCircle, Monitor, MonitorUp,
  MousePointer2, ShieldCheck, X,
} from 'lucide-react';
import { t, type MessageKey } from '../../localization';

export const REMOTE_PERMISSIONS = ['view', 'mouse', 'keyboard', 'files'] as const;
export type RemotePermissionKey = typeof REMOTE_PERMISSIONS[number];
export type RemotePermissions = Record<RemotePermissionKey, boolean>;
export type RemotePhase = 'idle' | 'requesting' | 'active-controller' | 'active-owner';
export type RemoteIncoming = { fromUserId: string; permissions: RemotePermissions } | null;

const PERMISSION_ICON = {
  view: Monitor,
  mouse: MousePointer2,
  keyboard: Keyboard,
  files: FolderUp,
} satisfies Record<RemotePermissionKey, typeof Monitor>;

const PERMISSION_LABEL: Record<RemotePermissionKey, MessageKey> = {
  view: 'remote.perm.view',
  mouse: 'remote.perm.mouse',
  keyboard: 'remote.perm.keyboard',
  files: 'remote.perm.files',
};

const PERMISSION_HINT: Record<RemotePermissionKey, MessageKey> = {
  view: 'remote.perm.viewHint',
  mouse: 'remote.perm.mouseHint',
  keyboard: 'remote.perm.keyboardHint',
  files: 'remote.perm.filesHint',
};

interface RemoteAssistStripProps {
  phase: RemotePhase;
  granted: RemotePermissions | null;
  incoming: RemoteIncoming;
  uploading: boolean;
  canRequest: boolean;
  onRequest: () => void;
  onStop: () => void;
  onSendFile: () => void;
}

export function RemoteAssistStrip({ phase, granted, incoming, uploading, canRequest, onRequest, onStop, onSendFile }: RemoteAssistStripProps) {
  if (incoming) return null;
  // A control request only makes sense while the owner is already sharing a
  // screen.  Keep the strip completely hidden during ordinary calls/camera.
  if (phase === 'idle' && !canRequest) return null;
  const active = phase === 'active-controller' || phase === 'active-owner';
  const title = phase === 'requesting'
    ? t('remote.requesting')
    : phase === 'active-controller'
      ? t('call.remoteControllerActive')
      : phase === 'active-owner'
        ? t('call.remoteOwnerActive')
        : t('call.remoteAssist');
  const hint = phase === 'requesting'
    ? t('call.remoteWaitingHint')
    : active
      ? t('call.remoteActiveHint')
      : t('call.remoteAssistHint');
  const selected = REMOTE_PERMISSIONS.filter((key) => granted?.[key]);
  return <section className={`call-remote-strip is-${phase}`} data-testid="remote-assist-strip" aria-live="polite" aria-label={t('call.remoteAssist')}>
    <div className="call-remote-copy">
      <span className="call-remote-icon" aria-hidden="true">{phase === 'active-owner' ? <Hand size={17} /> : phase === 'active-controller' ? <MonitorUp size={17} /> : phase === 'requesting' ? <LoaderCircle className="is-spinning" size={17} /> : <MonitorUp size={17} />}</span>
      <span className="call-remote-text"><strong>{title}</strong><small>{hint}</small></span>
    </div>
    <div className="call-remote-actions">
      {phase === 'idle' && <button type="button" className="remote-control-btn remote-control-btn--primary" onClick={onRequest}><MonitorUp size={14} />{t('remote.request')}</button>}
      {phase === 'requesting' && <button type="button" className="remote-control-btn" onClick={onStop}>{t('remote.cancel')}</button>}
      {active && phase === 'active-controller' && granted?.files && <button type="button" className="remote-control-btn" disabled={uploading} onClick={onSendFile}><FolderUp size={14} />{uploading ? t('common.loading') : t('remote.sendFile')}</button>}
      {active && <button type="button" className="remote-control-btn remote-control-btn--danger" onClick={onStop}>{t('remote.stop')}</button>}
    </div>
    {active && <div className="call-remote-permissions" data-testid="remote-permissions" aria-label={t('remote.grantedPermissions')}>{selected.map((key) => { const Icon = PERMISSION_ICON[key]; return <span key={key}><Icon size={12} />{t(PERMISSION_LABEL[key])}</span>; })}</div>}
  </section>;
}

interface RemoteConsentDialogProps {
  incoming: RemoteIncoming;
  selection: RemotePermissions;
  onToggle: (key: RemotePermissionKey, enabled: boolean) => void;
  onAllow: () => void;
  onDeny: () => void;
}

export function RemoteConsentDialog({ incoming, selection, onToggle, onAllow, onDeny }: RemoteConsentDialogProps) {
  if (!incoming) return null;
  const hasSelection = REMOTE_PERMISSIONS.some((key) => selection[key]);
  return <div className="remote-consent-overlay" role="dialog" aria-modal="true" aria-labelledby="remote-consent-title">
    <div className="remote-consent">
      <button type="button" className="remote-consent-close" aria-label={t('remote.deny')} onClick={onDeny}><X size={17} /></button>
      <span className="remote-consent-mark" aria-hidden="true"><MonitorUp size={23} /></span>
      <div className="remote-consent-heading">
        <span>{t('remote.consentEyebrow')}</span>
        <h3 id="remote-consent-title">{t('remote.consentTitle')}</h3>
        <p>{t('remote.consentHint')}</p>
      </div>
      <div className="remote-consent-permissions">
        {REMOTE_PERMISSIONS.map((key) => {
          const Icon = PERMISSION_ICON[key];
          const unavailable = !incoming.permissions[key];
          return <label key={key} className={`${selection[key] ? 'is-selected' : ''}${unavailable ? ' is-unavailable' : ''}`}>
            <span className="remote-permission-icon"><Icon size={17} /></span>
            <span className="remote-permission-copy"><strong>{t(PERMISSION_LABEL[key])}</strong><small>{t(PERMISSION_HINT[key])}</small></span>
            <input type="checkbox" disabled={unavailable} checked={selection[key]} onChange={(event) => onToggle(key, event.target.checked)} />
          </label>;
        })}
      </div>
      <div className="remote-consent-security"><ShieldCheck size={15} /><span>{t('remote.securityNote')}{(!incoming.permissions.mouse || !incoming.permissions.keyboard) && <><br/>{t('remote.captureRestricted')}</>}</span></div>
      <div className="remote-consent-actions">
        <button type="button" className="remote-control-btn" onClick={onDeny}>{t('remote.deny')}</button>
        <button type="button" className="remote-control-btn remote-control-btn--primary" onClick={onAllow} disabled={!hasSelection}><ShieldCheck size={15} />{t('remote.allow')}</button>
      </div>
    </div>
  </div>;
}
