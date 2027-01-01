import { useState, type ReactNode } from 'react';
import { ArrowLeft, Ban, Check, LoaderCircle, MessageCircle, Search, UserCheck, UserMinus, UserPlus, Users, X, QrCode, ScanLine } from 'lucide-react';
import { Avatar, StatusIndicator } from '../ui';
import { DevBadge } from '../ui/DevBadge';
import { t, useLocale } from '../../localization';
import { FriendQr } from '../../features/friend-qr/FriendQr';
import type { FriendUser, FriendsOverview } from '../modals/AppModals';

export type FriendsViewProps = {
  overview: FriendsOverview | null;
  ownUsername?: string;
  query: string;
  results: FriendUser[];
  error: string;
  loading: boolean;
  onQuery: (value: string) => void;
  onSearch: () => void;
  onAction: (command: string, userId: string) => void;
  onQrUsername: (username:string)=>void;
  onClose: () => void;
  avatarFor?: (userId: string) => string | undefined;
};

type FriendsTab = 'all' | 'online' | 'requests' | 'blocked';
type FriendStatus = 'online' | 'playing' | 'do-not-disturb' | 'offline';
const FRIEND_STATUS_LABEL_KEYS = {
  online: 'peer.online', playing: 'peer.playing', 'do-not-disturb': 'peer.dnd', offline: 'peer.offline',
} as const;

const EMPTY_OVERVIEW: FriendsOverview = { friends: [], incoming: [], outgoing: [], blocked: [] };

function friendStatus(status: string): FriendStatus {
  if (status === 'online') return 'online';
  if (status === 'playing') return 'playing';
  if (status === 'busy' || status === 'dnd') return 'do-not-disturb';
  return 'offline';
}

function FriendCard({ user, avatarUrl, children }: { user: FriendUser; avatarUrl?: string; children: ReactNode }) {
  const status = friendStatus(user.status);
  return <div className="friend-card">
    <Avatar src={avatarUrl} name={user.displayName} size="md" status={status} showStatus={false} />
    <div className="friend-card-info">
      <strong>{user.displayName}</strong><DevBadge username={user.username} />
      <small className="friend-card-presence"><StatusIndicator status={status} label={t(FRIEND_STATUS_LABEL_KEYS[status])} />@{user.username}</small>
    </div>
    <div className="friend-card-actions">{children}</div>
  </div>;
}

export function FriendsView({ ownUsername = '', overview, query, results, error, loading, onQuery, onSearch, onAction, onQrUsername, onClose, avatarFor }: FriendsViewProps) {
  useLocale();
  const [tab, setTab] = useState<FriendsTab>('all');
  const [qrMode,setQrMode] = useState<'show'|'scan'|null>(null);
  const data = overview ?? EMPTY_OVERVIEW;
  const online = data.friends.filter((user) => user.status === 'online' || user.status === 'playing');
  const requestCount = data.incoming.length + data.outgoing.length;
  const action = (command: string, userId: string) => () => onAction(command, userId);
  const tabs: { id: FriendsTab; label: string; count: number }[] = [
    { id: 'all', label: t('friends.tabAll'), count: data.friends.length + requestCount + data.blocked.length },
    { id: 'online', label: t('friends.tabOnline'), count: online.length },
    { id: 'requests', label: t('friends.tabRequests'), count: requestCount },
    { id: 'blocked', label: t('friends.tabBlocked'), count: data.blocked.length },
  ];

  const incomingList = (list: FriendUser[]) => <div className="friends-list">{list.length === 0
    ? <p className="friends-empty"><span><Check size={18} /></span>{t('friends.empty')}</p>
    : list.map((user) => <FriendCard key={user.id} user={user} avatarUrl={avatarFor?.(user.id)}>
      <button type="button" className="friend-action friend-action--primary" onClick={action('friends_accept', user.id)}><Check size={14} />{t('friends.accept')}</button>
      <button type="button" className="friend-action" onClick={action('friends_decline', user.id)}><X size={14} />{t('friends.decline')}</button>
    </FriendCard>)}</div>;

  const outgoingList = (list: FriendUser[]) => <div className="friends-list">{list.length === 0
    ? <p className="friends-empty"><span><Check size={18} /></span>{t('friends.empty')}</p>
    : list.map((user) => <FriendCard key={user.id} user={user} avatarUrl={avatarFor?.(user.id)}>
      <button type="button" className="friend-action" onClick={action('friends_cancel', user.id)}><X size={14} />{t('friends.cancel')}</button>
      <button type="button" className="friend-action friend-action--danger" onClick={action('friends_block', user.id)}><Ban size={14} />{t('friends.block')}</button>
    </FriendCard>)}</div>;

  const friendsList = (list: FriendUser[]) => <div className="friends-list">{list.length === 0
    ? <p className="friends-empty"><span><Users size={18} /></span>{t('friends.empty')}</p>
    : list.map((user) => <FriendCard key={user.id} user={user} avatarUrl={avatarFor?.(user.id)}>
      <button type="button" className="friend-action friend-action--primary" onClick={action('open_direct', user.id)}><MessageCircle size={14} />{t('friends.message')}</button>
      <button type="button" className="friend-action" onClick={action('friends_remove', user.id)}><UserMinus size={14} />{t('friends.remove')}</button>
      <button type="button" className="friend-action friend-action--danger" onClick={action('friends_block', user.id)}><Ban size={14} />{t('friends.block')}</button>
    </FriendCard>)}</div>;

  const blockedList = (list: FriendUser[]) => <div className="friends-list">{list.length === 0
    ? <p className="friends-empty"><span><Ban size={18} /></span>{t('friends.empty')}</p>
    : list.map((user) => <FriendCard key={user.id} user={user} avatarUrl={avatarFor?.(user.id)}>
      <button type="button" className="friend-action" onClick={action('friends_unblock', user.id)}><UserCheck size={14} />{t('friends.unblock')}</button>
    </FriendCard>)}</div>;

  const section = (title: string, count: number, body: ReactNode, extraClass = '') => <section className={`friends-group ${extraClass}`}>
    <div className="friends-group-heading"><h3>{title}</h3><span className="friends-count">{count}</span></div>
    {body}
  </section>;

  return <div className="feature-view friends-view">
    <header className="feature-head">
      <div className="feature-head-icon"><Users size={22} /></div>
      <div className="feature-head-text">
        <span className="feature-eyebrow">OPENCORD / {t('brand.friends')}</span>
        <h2>{t('friends.title')}</h2>
        <p>{t('friends.subtitle')}</p>
      </div>
      <button type="button" className="feature-close" onClick={onClose} aria-label={t('friends.backToChat')} title={t('friends.backToChat')}>
        <ArrowLeft size={17} /><span>{t('friends.backToChat')}</span>
      </button>
    </header>

    <form className="friends-search-panel" onSubmit={(event) => { event.preventDefault(); onSearch(); }}>
      <span className="friends-search-icon"><Search size={17} /></span>
      <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t('friends.search')} aria-label={t('friends.search')} />
      <button type="submit" className="oc-btn oc-btn--primary" disabled={loading || !query.trim()}>{t('friends.find')}</button>
    </form>

    <div className="friends-qr-actions"><button type="button" className="friend-action" disabled={!ownUsername} onClick={()=>setQrMode('show')}><QrCode size={16}/>{t('qr.myQr')}</button><button type="button" className="friend-action friend-action--primary" disabled={loading} onClick={()=>setQrMode('scan')}><ScanLine size={16}/>{t('qr.scan')}</button></div>
    {qrMode&&<FriendQr mode={qrMode} username={ownUsername} onClose={()=>setQrMode(null)} onUsername={onQrUsername}/>}
    {error && <p className="friends-alert" role="alert">{error}</p>}

    {results.length > 0 && <section className="friends-group friends-results">
      <div className="friends-group-heading"><h3>{t('friends.searchResults')}</h3><span className="friends-count">{results.length}</span></div>
      <div className="friends-list">{results.map((user) => <FriendCard key={user.id} user={user} avatarUrl={avatarFor?.(user.id)}>
        <button type="button" className="friend-action friend-action--primary" onClick={action('friends_request', user.id)}><UserPlus size={14} />{t('friends.add')}</button>
      </FriendCard>)}</div>
    </section>}

    <div className="friends-tabs" role="tablist" aria-label={t('friends.title')}>
      {tabs.map((item) => <button type="button" key={item.id} role="tab" aria-selected={tab === item.id} className={`friends-tab${tab === item.id ? ' friends-tab--active' : ''}`} onClick={() => setTab(item.id)}>
        <span>{item.label}</span><b>{item.count}</b>
      </button>)}
    </div>

    {loading && !overview
      ? <div className="friends-loading" role="status"><LoaderCircle size={18} className="friends-spinner" />{t('common.loading')}</div>
      : <div className="friends-panel" key={tab} role="tabpanel">
        {tab === 'all' && <>
          {data.incoming.length > 0 && section(t('friends.incoming'), data.incoming.length, incomingList(data.incoming), 'friends-group--accent')}
          {data.outgoing.length > 0 && section(t('friends.outgoing'), data.outgoing.length, outgoingList(data.outgoing))}
          {section(t('friends.list'), data.friends.length, friendsList(data.friends), 'friends-group--wide')}
          {data.blocked.length > 0 && section(t('friends.blocked'), data.blocked.length, blockedList(data.blocked))}
        </>}
        {tab === 'online' && section(t('friends.tabOnline'), online.length, friendsList(online), 'friends-group--wide')}
        {tab === 'requests' && <>
          {section(t('friends.incoming'), data.incoming.length, incomingList(data.incoming), 'friends-group--accent')}
          {section(t('friends.outgoing'), data.outgoing.length, outgoingList(data.outgoing))}
        </>}
        {tab === 'blocked' && section(t('friends.blocked'), data.blocked.length, blockedList(data.blocked), 'friends-group--wide')}
      </div>}
  </div>;
}
