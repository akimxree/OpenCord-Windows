import type { CSSProperties } from 'react';
import { ArrowLeft, Bell, BellRing, Check, Phone, Volume2, UserPlus, Download } from 'lucide-react';
import { t, useLocale, type MessageKey, e2eeDisplayText } from '../../localization';
import { formatMessageTime, type InboxNotification } from '../../features/chat/types';
import type { UiSoundCategory, UiSoundPreferences } from '../../features/sounds/uiSounds';

export type NotificationsViewProps = {
  notifications: InboxNotification[];
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifySounds: boolean;
  soundPreferences: UiSoundPreferences;
  onUpdateNotification: (key: 'messages' | 'calls' | 'sounds', value: boolean) => void;
  onVolume: (value: number) => void;
  onCategory: (category: UiSoundCategory, value: boolean) => void;
  onMarkRead: () => void;
  onOpen?: (item:InboxNotification) => void;
  onClose: () => void;
};

const SOUND_CATEGORIES: UiSoundCategory[] = ['messages', 'notifications', 'files', 'errors'];

function NotificationSwitch({ checked, label, disabled = false, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`notif-switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
}

export function NotificationsView({ notifications, notifyMessages, notifyCalls, notifySounds, soundPreferences, onUpdateNotification, onVolume, onCategory, onMarkRead, onOpen, onClose }: NotificationsViewProps) {
  useLocale();
  const hasUnread = notifications.some((item) => !item.read);
  const soundLabel = (category: UiSoundCategory) => t(`sound.${category}` as MessageKey);

  return <div className="feature-view notifications-view">
    <header className="feature-head">
      <div className="feature-head-icon"><BellRing size={22} /></div>
      <div className="feature-head-text">
        <span className="feature-eyebrow">OPENCORD / {t('brand.notifications')}</span>
        <h2>{t('notifications.title')}</h2>
        <p>{t('notifications.subtitle')}</p>
      </div>
      <button type="button" className="feature-close" onClick={onClose} aria-label={t('notifications.backToChat')} title={t('notifications.backToChat')}>
        <ArrowLeft size={17} /><span>{t('notifications.backToChat')}</span>
      </button>
    </header>

    <div className="notifications-layout">
      <section className="notif-panel notif-activity" aria-label={t('notifications.feed')}>
        <header className="notif-panel-head">
          <div><h3>{t('notifications.feed')}</h3><p>{t('notifications.feedHint')}</p></div>
          <button type="button" className="notif-mark-read" disabled={!hasUnread} onClick={onMarkRead}><Check size={14} />{t('notifications.markRead')}</button>
        </header>
        {notifications.length === 0
          ? <div className="notif-empty"><span><BellRing size={24} /></span><strong>{t('notifications.quiet')}</strong><p>{t('notifications.quietHint')}</p></div>
          : <div className="notif-feed">{notifications.map((item) => <button type="button" onClick={()=>onOpen?.(item)} key={item.id} className={`notif-item${item.read ? '' : ' notif-item--unread'}`}>
            <span className="notif-item-icon">{item.kind==='friend'?<UserPlus size={16}/>:item.kind==='call'?<Phone size={16}/>:item.kind==='update'?<Download size={16}/>:<Bell size={16}/>}</span>
            <div className="notif-item-body"><strong>{item.senderNameKey?t(item.senderNameKey):item.senderName}</strong><p>{item.previewLabel?t(item.previewLabel.key,item.previewLabel.vars):e2eeDisplayText(item.preview)}</p></div>
            <time>{formatMessageTime(item.createdAt)}</time>
            {!item.read && <i className="notif-unread-dot" aria-hidden="true" />}
          </button>)}</div>}
      </section>

      <div className="notif-side">
        <section className="notif-panel" aria-label={t('notifications.delivery')}>
          <header className="notif-panel-head"><div><h3>{t('notifications.delivery')}</h3><p>{t('notifications.deliveryHint')}</p></div></header>
          <div className="notif-rows">
            <div className="notif-row">
              <span className="notif-row-icon"><Bell size={17} /></span>
              <div className="notif-row-copy"><strong>{t('notifications.messages')}</strong><small>{t('notifications.messagesHint')}</small></div>
              <NotificationSwitch checked={notifyMessages} label={t('notifications.messages')} onChange={(value) => onUpdateNotification('messages', value)} />
            </div>
            <div className="notif-row">
              <span className="notif-row-icon"><Phone size={17} /></span>
              <div className="notif-row-copy"><strong>{t('notifications.calls')}</strong><small>{t('notifications.callsHint')}</small></div>
              <NotificationSwitch checked={notifyCalls} label={t('notifications.calls')} onChange={(value) => onUpdateNotification('calls', value)} />
            </div>
            <div className="notif-row">
              <span className="notif-row-icon"><Volume2 size={17} /></span>
              <div className="notif-row-copy"><strong>{t('notifications.sounds')}</strong><small>{t('notifications.soundsHint')}</small></div>
              <NotificationSwitch checked={notifySounds} label={t('notifications.sounds')} onChange={(value) => onUpdateNotification('sounds', value)} />
            </div>
          </div>
        </section>

        <section className="notif-panel" aria-label={t('notifications.uiSounds')}>
          <header className="notif-panel-head"><div><h3>{t('notifications.uiSounds')}</h3><p>{t('notifications.uiSoundsHint')}</p></div></header>
          <label className="notif-volume">
            <span>{t('notifications.volume')}<output>{Math.round(soundPreferences.volume * 100)}%</output></span>
            <input type="range" min="0" max="1" step="0.01" value={soundPreferences.volume} style={{'--oc-range-progress': String(soundPreferences.volume * 100)+'%'} as CSSProperties} disabled={!notifySounds} onChange={(event) => onVolume(Number(event.target.value))} />
          </label>
          <div className="notif-categories">
            {SOUND_CATEGORIES.map((category) => <button type="button" key={category} role="switch" aria-checked={soundPreferences.categories[category]} aria-label={soundLabel(category)} disabled={!notifySounds} className={`notif-category${soundPreferences.categories[category] ? ' is-on' : ''}`} onClick={() => onCategory(category, !soundPreferences.categories[category])}>
              <span>{soundLabel(category)}</span><i aria-hidden="true" />
            </button>)}
          </div>
        </section>
      </div>
    </div>
  </div>;
}
