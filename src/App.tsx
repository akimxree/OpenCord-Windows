import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MessageMutationGate,useVersionedState,type MutationScope } from './features/chat/messageMutation';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ArrowLeft, Bell, Check, ChevronDown, ChevronRight, FileText, Hand, Menu,
  Image as ImageIcon, Info, MessageCircle,
  Paperclip, PanelLeft, Phone, Search, Send, Settings2, ShieldCheck, Smile, Download, File, FileImage, Film, LoaderCircle,
  X, LogOut, LockKeyhole, Pencil, Trash2, Minus, Reply,
  Users, Smartphone, Radio, Square, Copy, Pin, PinOff, Mic, Video, CalendarClock,
} from 'lucide-react';
import { ReplyComposerTransition } from './features/chat/ReplyComposerTransition';
import { Avatar, Modal, StatusIndicator } from './components/ui';
import { AttachmentLightbox } from './features/attachments/AttachmentLightbox';
import { MediaPlayer } from './components/ui/MediaPlayer';
import { useProtectedMessages } from './features/protected-message/useProtectedMessages';
import {createProtectedExpiryClock} from './features/protected-message/expiryClock';
import { protectedTextSend,protectedMediaSend } from './features/protected-message/protectedClient';
import { protectedMessageExpired,validOneViewBlob } from './features/protected-message/types';
import { TtlMessageDialog,TtlComposerChip,TtlBadge } from './features/protected-message/TtlMessageDialog';
import { OneViewCard,OneViewOpenDialog,OneViewViewer } from './features/protected-message/OneViewMedia';
import { useProtectedCapture } from './features/protected-message/useProtectedCapture';
import { DeviceRecoveryModal, type RecoveryResult } from './components/modals/DeviceRecoveryModal';
import { ForwardDialog, SelectionBar, SelectionToggle, ForwardedLabel, selectableMessage, isProtectedMessage, MAX_SELECTION, encodeForwarded, type ForwardItem } from './features/chat/forwardSelection';
import { copyableUserText, copyUserMessage } from './features/chat/copyMessage';
import { ConversationAttachments, type GalleryMode } from './features/attachments/ConversationAttachments';
import { MediaMessageRecorder, RECORDING_LIMITS, type RecordedKind } from './features/media-message/MediaMessageRecorder';
import { P2PView, type CommunityScheduleEndpoint } from './features/p2p/P2PView';
import { ScheduleMessageDialog } from './features/scheduling/ScheduleMessageDialog';
import { ScheduledMessagesView } from './features/scheduling/ScheduledMessagesView';
import { useScheduledMessages } from './features/scheduling/useScheduledMessages';
import { type ScheduledTarget, type ScheduledMessage, type ScheduledDraft, nextInitialDue } from './features/scheduling/types';
import { CommunityMessageCard } from './features/p2p/CommunityMessageCard';
import {loadCommunityControls,isCurrentControl,communityControlLabel,validControl,type CommunityReceipt} from './features/p2p/communityTransport';
import { DevBadge, rolesForUsername } from './components/ui/DevBadge';
import './App.css';
import './styles/designer-overrides.css';
import './styles/premium.css';
import './styles/desktop-mobile-chat.css';
import {
  AuditModal, ConfirmDeleteModal, PasswordModal, PeerProfileModal, SafetyModal, UpdatesModal, HistoryTransferModal,
  type FriendUser, type FriendsOverview, type RemoteAuditEntry,
} from './components/modals/AppModals';
import { CallPanel } from './components/call/CallPanel';
import { REMOTE_PERMISSIONS, type RemotePermissions, type RemotePhase } from './components/call/RemoteAssist';
import { RemoteSessionGate } from './components/call/remoteSessionGate';
import { useVoiceCall } from './hooks/useVoiceCall';
import { useArrivalMotion } from './hooks/useArrivalMotion';
import { useSurfaceEntrance } from './hooks/useSurfaceEntrance';
import { useClampedMenu } from './hooks/useClampedMenu';
import { AudioVideoSettings } from './components/call/AudioVideoSettings';
import { sequenceTracks, usePlaybackPreferences, useSequentialPlayback } from './features/chat/sequentialPlayback';
import { DeferredRecordedVideo } from './features/chat/DeferredRecordedVideo';
import { isDeferredRecordedVideo } from './features/chat/recordedVideo';
import { CallChatPanel } from './features/call-chat/CallChatPanel';
import { useMediaQuery, useSheetDrag, useSheetFocus } from './hooks/useSheet';
import { FriendsView } from './components/views/FriendsView';
import { NotificationsView } from './components/views/NotificationsView';
import { LanguageSwitch } from './localization/LanguageSwitch';
import { t, useLocale, getLocale, localizeError, localizeCallError, e2eeDisplayText, isE2eeUndecryptableText, type MessageKey } from './localization';
import {
  disposeUiSounds, loadUiSoundPreferences, playUiSound, saveUiSoundPreferences, unlockUiSounds,
  type UiSoundCategory, type UiSoundEvent, type UiSoundPreferences,
} from './features/sounds/uiSounds';
import './features/sounds/uiSounds.css';
import {
  CLIPBOARD_IMAGE_TYPES, MAX_CLIPBOARD_IMAGE_BYTES, formatBytes, formatMessageTime, formatMessageDate, messagePreviewText,
  type ApiMessage, type Attachment, type AttachmentUploadResult, type AuthUser, type ConversationSummary, type DirectConversation,
  type InboxNotification, type Message, type MessageActionEvent, type MessageCreatedEvent,
  type Peer, type PendingClipboardImage, type PresenceSnapshot, type PresenceUpdatedEvent, type Reaction, type OutboxEntry,
} from './features/chat/types';
import './components/call/CallSupport.css';
import './components/call/CallExperience.css';
import './styles/motion-050.css';
import './styles/visual-052.css';

type PresenceTone = 'online' | 'do-not-disturb' | 'playing' | 'offline';
function presenceTone(status: string | undefined): PresenceTone { return status === 'dnd' ? 'do-not-disturb' : status === 'playing' ? 'playing' : status === 'online' ? 'online' : 'offline'; }
function presenceLabel(tone: PresenceTone): string { return tone === 'do-not-disturb' ? t('peer.dnd') : tone === 'playing' ? t('peer.playing') : tone === 'online' ? t('peer.online') : t('peer.offline'); }
function isUndecryptablePlaceholder(text: string): boolean {
  return isE2eeUndecryptableText(text);
}
function conversationPreviewText(message: ApiMessage | null | undefined): string {
  if (!message) return '';
  if (message.deletedAt) return t('chat.deleted');
  if(message.messageLifecycle)return t('chat.protectedMessage');
  if(validControl(message.communityControl))return communityControlLabel(message.communityControl.kind,getLocale());
  const content = e2eeDisplayText(message.content.trim());
  if (content.startsWith('📎 ')) return t('inbox.attachSent');
  return content.length > 120 ? content.slice(0, 120) + '…' : content;
}
const EMOJI_CHOICES = ['😀', '😂', '😊', '😍', '🥳', '😎', '🤔', '😅', '😢', '😡', '👍', '👎', '👏', '🙏', '🤝', '🔥', '❤️', '💙', '✨', '🎉', '✅', '👀', '🤯', '😴'];
type CallSignalEventPayload = { event: string; callId: string; conversationId: string; fromUserId: string; signalType: string; payload: Record<string, unknown> };
type ConversationPreferences = { pinned: boolean; clearedAt: string | null; pinnedMessageIds: string[]; hiddenAt?:string|null; localCacheCleanupPending?: boolean };
const CALL_CHAT_SETTINGS = { open: 'opencord.call.chatOpen', width: 'opencord.call.chatWidth' };

/** Android gets its own Telegram-style shell; ?platform=android forces it for review. */
function detectAndroidRuntime() {
  if (typeof window === 'undefined') return false;
  const forced = new URLSearchParams(window.location.search).get('platform');
  if (forced === 'android') return true;
  if (forced === 'desktop') return false;
  return /Android/i.test(navigator.userAgent);
}

function clipboardExtension(mimeType: string) {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/gif') return 'gif';
  if (mimeType === 'image/bmp') return 'bmp';
  return 'png';
}

function readFileAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(t('toast.clipboardReadFailed')));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) reject(new Error(t('toast.clipboardBadData')));
      else resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function isOfflineError(error: unknown) {
  const text = String(error);
  return text.includes('Проверьте соединение')
    || text.includes('Не удалось связаться')
    || text.includes('Не удалось отправить сообщение')
    || text.includes('Не удалось подключиться')
    || text.includes('Network') || text.includes('network');
}

function outboxToMessage(entry: OutboxEntry): Message {
  return {
    id: entry.clientId, text: entry.content, time: formatMessageTime(entry.createdAt), mine: true,
    createdAt: entry.createdAt, replyToMessageId: entry.replyToMessageId ?? null,
    replyToAuthor: entry.replyToAuthor ?? null, replyToContent: entry.replyToContent ?? null,
    reactions: [], receipts: [], pending: true,
  };
}

function mergeOutboxMessages(current: Message[], entries: OutboxEntry[]): Message[] {
  const ids = new Set(current.map((item) => item.id));
  const missing = entries.filter((entry) => !ids.has(entry.clientId)).map(outboxToMessage);
  if (missing.length === 0) return current;
  return [...current, ...missing].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}


function WindowChrome() {
  useLocale();
  const appWindow = getCurrentWindow();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    const syncMaximized = () => { void appWindow.isMaximized().then(value => { if (!disposed) setMaximized(value); }).catch(() => undefined); };
    syncMaximized();
    void appWindow.onResized(syncMaximized).then(stop => { if (disposed) stop(); else unsubscribe = stop; }).catch(() => undefined);
    return () => { disposed = true; unsubscribe?.(); };
  }, [appWindow.label]);
  const toggleMaximized = () => { void appWindow.toggleMaximize().then(() => appWindow.isMaximized()).then(setMaximized).catch(() => undefined); };
  return <header className="oc-titlebar" aria-label={t('window.panel')}>
    <div className="oc-titlebar-drag" onMouseDown={(event) => {
      if (event.button === 0 && event.detail === 1) void appWindow.startDragging().catch(() => undefined);
    }} onDoubleClick={toggleMaximized} />
    <div className="oc-window-controls">
      <button type="button" aria-label={t('common.minimize')} title={t('common.minimize')} onMouseDown={(event) => event.stopPropagation()} onClick={() => { void appWindow.minimize().catch(() => undefined); }}><Minus size={14}/></button>
      <button type="button" aria-label={t(maximized ? 'window.restore' : 'window.maximize')} title={t(maximized ? 'window.restore' : 'window.maximize')} onMouseDown={(event) => event.stopPropagation()} onClick={toggleMaximized}>{maximized ? <Copy size={13}/> : <Square size={13}/>}</button>
      <button type="button" className="oc-window-close" aria-label={t('common.close')} title={t('window.closeToTray')} onMouseDown={(event) => event.stopPropagation()} onClick={() => { void appWindow.close().catch(() => undefined); }}><X size={15}/></button>
    </div>
  </header>;
}

// Community state stays mounted when switching away. Only its visual host is
// hidden/revealed, so the entrance is explicitly re-armed without reconnecting.
function SurfaceHost({active,children}:{active:boolean;children:ReactNode}) {
  const ref = useRef<HTMLDivElement>(null);
  useSurfaceEntrance(ref,active);
  return <div ref={ref} className="oc-feature-host" hidden={!active}>{children}</div>;
}

export default function App() {
  const locale = useLocale();
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [officialRoleOwner, setOfficialRoleOwner] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setOfficialRoleOwner(null);
    const owner = authUser?.id;
    if (owner) void invoke<{ current: string; defaultUrl: string }>('server_config_get').then(config => {
      if (active && config?.current === 'https://akimx.duckdns.org') setOfficialRoleOwner(owner);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [authUser?.id]);
  const authUserIdRef=useRef<string|null>(null); const authEpochRef=useRef(0);
  if(authUserIdRef.current!==(authUser?.id??null)){authUserIdRef.current=authUser?.id??null;authEpochRef.current++;}
  const [authLoading, setAuthLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [deviceRecoveryNotice,setDeviceRecoveryNotice]=useState('');
  const [recoveryLoginLocked,setRecoveryLoginLocked]=useState(false);
  const [recoveryCancelConfirm,setRecoveryCancelConfirm]=useState(false);
  const [deviceRecoveryTarget,setDeviceRecoveryTarget]=useState<{accountId:string;conversationId:string;epoch:number;operation:number}|null>(null);
  const authBusyRef=useRef(false);
  const authOperationRef=useRef(0);
  const initialAuthRestoreRef=useRef<Promise<AuthUser|null>|null>(null);
  const authRecheckRef=useRef<{owner:string;epoch:number;operation:number;promise:Promise<void>}|null>(null);
  const renderAuthOwner=authUserIdRef.current,renderAuthEpoch=authEpochRef.current,renderAuthOperation=authOperationRef.current;
  const revalidateAuthSession=(error:string)=>{
    // Endpoint-specific 401 must not destroy an account/session. Only an
    // authoritative native restore returning null for this same session can.
    if(!/HTTP 401|Сессия истекла|Session expired/i.test(error))return;
    const owner=renderAuthOwner,epoch=renderAuthEpoch,operation=renderAuthOperation;
    const valid=()=>Boolean(owner&&authUserIdRef.current===owner&&authEpochRef.current===epoch&&authOperationRef.current===operation&&!authBusyRef.current);
    if(!valid()||!owner)return;
    const old=authRecheckRef.current;if(old?.owner===owner&&old.epoch===epoch&&old.operation===operation)return;
    const promise=invoke<AuthUser|null>('auth_restore').then(user=>{if(valid()&&user===null)setAuthUser(null);}).catch(error=>{if(valid()&&String(error).includes('OPENCORD_DEVICE_BINDING_REQUIRED')){setMessagesError(t('deviceRecovery.bindingRequired'));setNotice(t('deviceRecovery.bindingRequired'));}/* Other network/temporary errors preserve session. */}).finally(()=>{if(authRecheckRef.current?.promise===promise)authRecheckRef.current=null;});
    authRecheckRef.current={owner,epoch,operation,promise};
  };
  const [authError, setAuthError] = useState('');
  const [authRetryAt, setAuthRetryAt] = useState(0);
  const [authRetrySeconds, setAuthRetrySeconds] = useState(0);
  useEffect(() => { const update = () => setAuthRetrySeconds(Math.max(0, Math.ceil((authRetryAt - Date.now()) / 1000))); update(); if (authRetryAt <= Date.now()) return; const timer = window.setInterval(update, 500); return () => window.clearInterval(timer); }, [authRetryAt]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'recover'>('login');
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedIds,setSelectedIds]=useState<string[]|null>(null);
  const canCopyLatest=useRef<(message:Message)=>boolean>(()=>false);
  const canForwardLatest=useRef<(message:Message)=>string|true|false>(()=>false);
  const [pendingAttachmentForward,setPendingAttachmentForward]=useState<{clientId:string;conversationId:string;sourceMessageId:string;filename:string}|null>(null);
  const pendingForwardScope=useRef<{owner:string;epoch:number}|null>(null);
  const [pendingForwardBusy,setPendingForwardBusy]=useState(false);const pendingForwardLock=useRef(false);const [discardPendingForward,setDiscardPendingForward]=useState(false);
  const [forwardJob,setForwardJob]=useState<{items:ForwardItem[];source:string;valid:()=>boolean}|null>(null);
  const [forwardCommunity,setForwardCommunity]=useState<{roomId:string;label:string;send:(text:string,clientId:string)=>Promise<void>}|null>(null);
  const [peer, setPeer] = useState<Peer | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  // Inbox list: every direct conversation of the account (null until loaded).
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [conversationPreferences, setConversationPreferences] = useState<Record<string, ConversationPreferences>>({});
  const conversationOpenSeq = useRef(0);
  const preferenceEpoch=useRef(0);
  const preferenceBusy=useRef(false);
  const listSeq=useRef(0);
  const hiddenChatKey=(account:string,id:string)=>'opencord.hiddenChat.'+account+'.'+id;
  const chatHidden=(account:string,id:string,stamp?:string)=>{try{const remote=preferencesRef.current[id]?.hiddenAt;const cutoff=remote===undefined?localStorage.getItem(hiddenChatKey(account,id)):remote;return Boolean(cutoff&&(!stamp||Date.parse(stamp)<=Date.parse(cutoff)));}catch{return false;}};
  const [chatMenu,setChatMenu]=useState<{id:string;peerName:string;x:number;y:number}|null>(null);
  const chatDraftsRef=useRef<Record<string,string>>({});
  const preferencesRef = useRef(conversationPreferences);
  const [clearConfirm, setClearConfirm] = useState<{id:string;peerName:string;mode:'choose'|'me'|'both';remove?:boolean}|null>(null);
  const [clearBusy, setClearBusy] = useState(false);
  const [pinPreviews,setPinPreviews]=useState<Record<string,ApiMessage|null>>({});
  const [pendingPinJump,setPendingPinJump]=useState<{conversationId:string;messageId:string}|null>(null);
  const [gallery,setGallery]=useState<{conversationId:string;ownerId:string;mode:GalleryMode}|null>(null);
  const [recordingKind,setRecordingKind] = useState<RecordedKind|null>(null);
  useEffect(()=>{setRecordingKind(null);setGallery(null);},[conversationId,authUser?.id]);
  const rememberPreferences = (id: string, value: ConversationPreferences | null) => {
    if (!value || !Array.isArray(value.pinnedMessageIds) || typeof value.pinned !== 'boolean') return;
    if(value.clearedAt && !Number.isFinite(Date.parse(value.clearedAt)))return;
    const previous=preferencesRef.current[id];
    if(previous?.clearedAt&&(!value.clearedAt||Date.parse(value.clearedAt)<Date.parse(previous.clearedAt))) return;
    const snapshot={...value,pinnedMessageIds:[...value.pinnedMessageIds]};
    preferencesRef.current = {...preferencesRef.current, [id]: snapshot};
    setConversationPreferences(current => ({...current,[id]: snapshot}));
    if(snapshot.hiddenAt!==undefined&&authUserIdRef.current){try{const key=hiddenChatKey(authUserIdRef.current,id);if(snapshot.hiddenAt)localStorage.setItem(key,snapshot.hiddenAt);else localStorage.removeItem(key);}catch{}}
    if(snapshot.hiddenAt&&conversationIdRef.current===id&&!messagesRef.current.some(message=>!message.pending&&!message.deletedAt&&Date.parse(message.createdAt)>Date.parse(snapshot.hiddenAt!))){conversationOpenSeq.current++;conversationIdRef.current=null;setConversationId(null);setPeer(null);setMessages([]);setMessagesLoading(false);setDraft('');delete chatDraftsRef.current[id];}
    if(value.clearedAt&&value.clearedAt!==previous?.clearedAt) {
      setGallery(value=>value?.conversationId===id?null:value);
      const cutoff=Date.parse(value.clearedAt);
      // The list and notification feed may still contain text from the old
      // history even when the cleared conversation is not currently open.
      setConversations(current=>current?.map(item=>item.conversationId===id&&item.lastMessage&&Date.parse(item.lastMessage.createdAt)<=cutoff?{...item,lastMessage:null}:item)??current);
      setNotifications(current=>current.filter(item=>item.conversationId!==id||item.kind&&item.kind!=='message'||Date.parse(item.createdAt)>cutoff));
      if(conversationIdRef.current===id){
        const removed=new Set(messagesRef.current.filter(item=>!item.pending&&Date.parse(item.createdAt)<=cutoff).map(item=>item.id));
        setMessages(items=>items.filter(item=>item.pending||Date.parse(item.createdAt)>cutoff).map(item=>item.replyToMessageId&&removed.has(item.replyToMessageId)?{...item,replyToContent:null,replyToAuthor:null}:item));
        setReplyTarget(null);setEditingMessageId(null);setMessageMenu(null);setDeleteConfirmMessageId(null);setSelectedPreview(null);setHasMoreHistory(false);
        const deletedAttachmentIds:string[]=[];
        for(const messageId of removed) {
          clearedMessageIdsRef.current.add(messageId);
          for(const attachment of attachmentsByMessageRef.current[messageId]??[])deletedAttachmentIds.push(attachment.id);
        }
        setAttachmentsByMessage(current=>Object.fromEntries(Object.entries(current).filter(([messageId])=>!removed.has(messageId))));
        if(deletedAttachmentIds.length){
          const previews={...attachmentPreviewsRef.current};
          for(const attachmentId of deletedAttachmentIds)delete previews[attachmentId];
          attachmentPreviewsRef.current=previews;setAttachmentPreviews(previews);
        }
      }
    }
  };
  const visibleAfterClear = (id: string, createdAt: string) => { const cutoff = preferencesRef.current[id]?.clearedAt; return !cutoff || Date.parse(createdAt) > Date.parse(cutoff); };
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [needsFriend, setNeedsFriend] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachmentsByMessage, setAttachmentsByMessage] = useState<Record<string, Attachment[]>>({});
  const attachmentsByMessageRef=useRef(attachmentsByMessage); attachmentsByMessageRef.current=attachmentsByMessage;
  const clearedMessageIdsRef=useRef(new Set<string>());
  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  // Live mirror of the previews for callbacks that are registered once
  // (the websocket listener effect) and would otherwise close over the
  // first-render state and re-download every preview on each refresh.
  const attachmentPreviewsRef = useRef(attachmentPreviews);
  attachmentPreviewsRef.current = attachmentPreviews;
  const attachmentPreviewInFlightRef = useRef<Set<string>>(new Set());
  const [selectedPreview, setSelectedPreview] = useState<{ url: string; name: string } | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingMessageId, setEditingMessageId,editMessageRevision] = useVersionedState<string | null>(null);
  const [editingDraft, setEditingDraft,editDraftRevision] = useVersionedState('');
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [dismissedHoverActionsFor, setDismissedHoverActionsFor] = useState<string | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ id: string; x: number; y: number; emojiOpen: boolean } | null>(null);
  const messageMenuElementRef=useRef<HTMLDivElement>(null);
  const chatMenuElementRef=useRef<HTMLDivElement>(null);
  const [deleteConfirmMessageId, setDeleteConfirmMessageId,deleteUiRevision] = useVersionedState<string | null>(null);
  // On narrow windows the details panel is an overlay drawer, so it starts
  // collapsed there and opens via the header toggle instead of covering chat.
  const [infoOpen, setInfoOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1280);
  // Narrow-window navigation: the inbox is docked on wide windows and becomes
  // an anchored, dismissible sheet below 960px.
  const [inboxOpen, setInboxOpen] = useState(false);
  const [isAndroidRuntime] = useState(detectAndroidRuntime);
  useClampedMenu(messageMenuElementRef,messageMenu,!isAndroidRuntime);
  useClampedMenu(chatMenuElementRef,chatMenu,!isAndroidRuntime);
  const [androidScreen, setAndroidScreen] = useState<'list' | 'chat'>('list');
  const [androidDrawerOpen, setAndroidDrawerOpen] = useState(false);
  const inboxModal = useMediaQuery('(max-width: 959px)');
  const detailsModal = useMediaQuery('(max-width: 1279px)');
  const detailsBottom = useMediaQuery('(max-width: 620px)');
  const compactComposer = useMediaQuery('(max-width: 620px)');
  // Android's Telegram-style chat list replaces the narrow overlay Inbox sheet.
  const inboxSheetModal = inboxModal && !isAndroidRuntime;
  const inboxTriggerRef = useRef<HTMLButtonElement>(null);
  const inboxPanelRef = useRef<HTMLElement>(null);
  const detailsTriggerRef = useRef<HTMLButtonElement>(null);
  const detailsPanelRef = useRef<HTMLElement>(null);
  const androidRailRef = useRef<HTMLElement>(null);
  const androidMenuButtonRef = useRef<HTMLButtonElement>(null);
  const longPressRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const detailsWasModalRef = useRef(detailsModal);

  useEffect(() => {
    if (inboxSheetModal) setInboxOpen(false);
  }, [inboxSheetModal]);
  useEffect(() => {
    if (detailsWasModalRef.current === detailsModal) return;
    detailsWasModalRef.current = detailsModal;
    setInfoOpen(!detailsModal);
  }, [detailsModal]);
  const voiceCall = useVoiceCall({ peerId: peer?.id, conversationId, accountId:authUser?.id });
  const [notice, setNotice] = useState('');
  useEffect(()=>{ const busy=voiceCall.busyInvite; if(busy) addActivity({id:'call-'+busy.callId,kind:'call',conversationId:busy.conversationId,senderName:t('notifications.calls'),senderNameKey:'notifications.calls',preview:t('call.busyIncoming'),previewLabel:{key:'call.busyIncoming'},createdAt:new Date().toISOString(),read:false}); },[voiceCall.busyInvite]);
  const [notifications, setNotifications] = useState<InboxNotification[]>([]);
  const addActivity = (item: InboxNotification) => setNotifications(current => current.some(existing => existing.id === item.id) ? current : [item, ...current].slice(0,50));
  useEffect(()=>{setNotifications([]);},[authUser?.id]);
  const [audioVideoSettingsOpen, setAudioVideoSettingsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [safetyResetConfirm, setSafetyResetConfirm] = useState(false);
  const [safetyResetBusy, setSafetyResetBusy] = useState(false);
  const [safetyResetDone, setSafetyResetDone] = useState(false);
  useEffect(() => { let stopped = false; let unsubscribe: (() => void) | undefined; void listen('window-hide-blocked', () => setNotice(t('window.remoteActive'))).then(fn => { if(stopped) fn(); else unsubscribe = fn; }).catch(() => undefined); return () => { stopped = true; unsubscribe?.(); }; }, []);
  const [safetyCode, setSafetyCode] = useState('');
  const [safetyError, setSafetyError] = useState('');
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [safetyProtocol, setSafetyProtocol] = useState('');
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<{ available: boolean; currentVersion: string; latestVersion: string; notes: string; url: string; sha256: string; pubDate: string } | null>(null);
  const [updateError, setUpdateError] = useState('');
  const [updateLoading, setUpdateLoading] = useState(false);
  const [activeView, setActiveView] = useState<'chat' | 'friends' | 'notifications' | 'community' | 'scheduled'>('chat');
  // Keep the P2P community mounted after the first visit so switching to
  // another rail tab does not tear down the room, its voice call or its chat.
  const [communityMounted, setCommunityMounted] = useState(false);
  const [communityInbox,setCommunityInbox]=useState<{owner:string;epoch:number;receipts:CommunityReceipt[]}|null>(null);
  const [selectedCommunityInvite,setSelectedCommunityInvite]=useState<string|null>(null);
  const communityReloadSequence=useRef(0);
  const communityReceipts=communityInbox&&communityInbox.owner===authUser?.id&&communityInbox.epoch===authEpochRef.current?communityInbox.receipts:[];
  const reloadCommunityControls=async()=>{const owner=authUserIdRef.current,epoch=authEpochRef.current,sequence=++communityReloadSequence.current;if(!owner)return;try{const receipts=await loadCommunityControls(owner);if(authUserIdRef.current!==owner||authEpochRef.current!==epoch||sequence!==communityReloadSequence.current)return;setCommunityInbox({owner,epoch,receipts});if(receipts.length)setCommunityMounted(true);}catch{if(authUserIdRef.current===owner&&authEpochRef.current===epoch&&sequence===communityReloadSequence.current)setCommunityInbox({owner,epoch,receipts:[]});}};
  useEffect(()=>{setCommunityInbox(null);setSelectedCommunityInvite(null);setCommunityMounted(false);if(authUser?.id)void reloadCommunityControls();},[authUser?.id]);
  const openCommunity=()=>{setCommunityMounted(true);setActiveView('community');setPreferencesOpen(false);setAndroidDrawerOpen(false);setInboxOpen(false);void loadFriendsRef.current();void reloadCommunityControls();};
  const openCommunityInvite=(messageId:string)=>{const receipt=communityReceipts.find(row=>row.messageId===messageId&&row.control.kind==='invite'&&row.control.targetId===authUser?.id&&isCurrentControl(row.control));if(!receipt)return;setSelectedCommunityInvite(messageId);openCommunity();};
  const renderCommunityMessage=(message:Message)=>{const receipt=communityReceipts.find(row=>row.messageId===message.id&&row.conversationId===conversationId);return receipt&&authUser&&!message.editedAt&&!message.deletedAt?<CommunityMessageCard receipt={receipt} accountId={authUser.id} onAccept={()=>openCommunityInvite(receipt.messageId)}/>:null;};
  const discoverCommunityControls=(items:ApiMessage[])=>{if(items.some(item=>validControl(item.communityControl)))void reloadCommunityControls();};
  const [windowFocused, setWindowFocused] = useState(() => document.visibilityState === 'visible' && document.hasFocus());
  const [friendsOverview, setFriendsOverview] = useState<FriendsOverview | null>(null);
  const friendsLoadSeq=useRef(0);const friendsSearchSeq=useRef(0);
  const [friendsQuery, setFriendsQuery] = useState('');
  const [friendsResults, setFriendsResults] = useState<FriendUser[]>([]);
  const [friendsError, setFriendsError] = useState('');
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateDownloadPath, setUpdateDownloadPath] = useState('');
  const [historyTransferOpen, setHistoryTransferOpen] = useState(false);
  const [conversationVersion, setConversationVersion] = useState(0);
  const [updateDownloadError, setUpdateDownloadError] = useState('');
  useEffect(() => {
    if (!authUser?.id) return;
    let active = true;
    void invoke<{ available: boolean; currentVersion: string; latestVersion: string; notes: string; url: string; sha256: string; pubDate: string }>('check_updates')
      .then((result) => { if (active && result.available) { setUpdateCheck(result); setUpdateError(''); setUpdateDownloadPath(''); setUpdateDownloadError(''); setUpdatesOpen(true); addActivity({id:'update-'+result.latestVersion,kind:'update',conversationId:'',senderName:'OpenCord',preview:t('notifications.updateAvailable')+' '+result.latestVersion,previewLabel:{key:'notifications.updateAvailableVersion',vars:{version:result.latestVersion}},createdAt:new Date().toISOString(),read:false}); } })
      .catch(() => {});
    return () => { active = false; };
  }, [authUser?.id]);
  const checkUpdates = async () => {
    setUpdatesOpen(true); setUpdateCheck(null); setUpdateError(''); setUpdateDownloadPath(''); setUpdateDownloadError(''); setUpdateLoading(true);
    try { const result = await invoke<{ available: boolean; currentVersion: string; latestVersion: string; notes: string; url: string; sha256: string; pubDate: string }>('check_updates'); setUpdateCheck(result); if(result.available) addActivity({id:'update-'+result.latestVersion,kind:'update',conversationId:'',senderName:'OpenCord',preview:t('notifications.updateAvailable')+' '+result.latestVersion,previewLabel:{key:'notifications.updateAvailableVersion',vars:{version:result.latestVersion}},createdAt:new Date().toISOString(),read:false}); }
    catch (error) { setUpdateError(localizeError(String(error))); }
    finally { setUpdateLoading(false); }
  };
  const downloadUpdate = async () => {
    setUpdateDownloading(true); setUpdateDownloadError(''); setUpdateDownloadPath('');
    try { const result = await invoke<{ path: string }>('download_update'); setUpdateDownloadPath(result.path); }
    catch (error) { setUpdateDownloadError(localizeError(String(error))); }
    finally { setUpdateDownloading(false); }
  };
  const launchUpdate = async () => {
    try {
      // The E2EE ratchet and plaintext vault use single-use message keys, so
      // they must be on disk before the installer can terminate this process.
      await invoke('local_cache_flush');
      await invoke('launch_update_installer', { path: updateDownloadPath });
      setNotice(t('updates.installerStarted'));
      await invoke('quit_for_update');
    }
    catch (error) { setUpdateDownloadError(localizeError(String(error))); }
  };
  const showSafetyNumber = async () => {
    if (!conversationId) return;
    setSafetyOpen(true); setSafetyCode(''); setSafetyProtocol(''); setSafetyError(''); setSafetyLoading(true);
    try { const result = await invoke<{ code: string }>('conversation_safety_number', { conversationId }); setSafetyCode(result.code); try { const status = await invoke<{ protocol: string }>('e2ee_session_status', { conversationId }); setSafetyProtocol(status.protocol); } catch { setSafetyProtocol('none'); } }
    catch (error) { setSafetyError(localizeError(String(error))); }
    finally { setSafetyLoading(false); }
  };
  const resetE2eeSession = async () => {
    if (!conversationId || safetyResetBusy) return;
    setSafetyResetBusy(true);
    try { await invoke('e2ee_reset_session', { conversationId }); setSafetyResetDone(true); }
    catch (error) { setSafetyError(localizeError(String(error))); setSafetyOpen(true); }
    finally { setSafetyResetBusy(false); setSafetyResetConfirm(false); }
  };
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileBioDraft, setProfileBioDraft] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordCurrent, setPasswordCurrent] = useState('');
  const [passwordNew, setPasswordNew] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordDone, setPasswordDone] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState<RemoteAuditEntry[]>([]);
  const [auditError, setAuditError] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [showBioDraft, setShowBioDraft] = useState(true);
  const [showAvatarDraft, setShowAvatarDraft] = useState(true);
  const [showBannerDraft, setShowBannerDraft] = useState(true);
  const [showLastSeenDraft, setShowLastSeenDraft] = useState(true);
  const [ownAvatarUrl, setOwnAvatarUrl] = useState<string | null>(null);
  const [peerAvatarUrl, setPeerAvatarUrl] = useState<string | null>(null);
  // Avatars for every peer shown in the inbox and the Friends view (the
  // single peerAvatarUrl above only covered the open chat).
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const avatarsRef = useRef<Record<string, string | null>>({});
  const avatarPendingRef = useRef<Set<string>>(new Set());
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [ownBannerUrl, setOwnBannerUrl] = useState<string | null>(null);
  const [peerBannerUrl, setPeerBannerUrl] = useState<string | null>(null);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [peerProfile, setPeerProfile] = useState<{ id: string; username: string; displayName: string; status: string; bio: string; lastSeenAt?: string | null } | null>(null);
  const [peerProfileError, setPeerProfileError] = useState('');
  const peerProfileRequestRef=useRef(0);
  const closePeerProfile=()=>{peerProfileRequestRef.current++;setPeerProfile(null);setPeerProfileError('');};
  useEffect(()=>{closePeerProfile();},[authUser?.id,peer?.id]);
  useEffect(() => { setProfileDraft(authUser?.displayName ?? ''); setProfileBioDraft(authUser?.bio ?? ''); setShowBioDraft(authUser?.showBio ?? true); setShowAvatarDraft(authUser?.showAvatar ?? true); setShowBannerDraft(authUser?.showBanner ?? true); setShowLastSeenDraft(authUser?.showLastSeen ?? true); setProfileError(''); }, [authUser?.displayName, authUser?.bio, authUser?.showBio, authUser?.showAvatar, authUser?.showBanner, authUser?.showLastSeen]);
  useEffect(() => { if (!authUser?.id) { setOwnAvatarUrl(null); return; } let active = true; void invoke<string | null>('profile_avatar_get', { userId: authUser.id }).then((url) => { if (active) setOwnAvatarUrl(url); }).catch(() => {}); return () => { active = false; }; }, [authUser?.id]);
  useEffect(() => { if (!peer?.id) { setPeerAvatarUrl(null); return; } let active = true; void invoke<string | null>('profile_avatar_get', { userId: peer.id }).then((url) => { if (active) setPeerAvatarUrl(url); }).catch(() => {}); return () => { active = false; }; }, [peer?.id, conversationId]);
  // Load avatars for every peer visible in the inbox and the Friends view
  // once per session and keep them in a map, so switching chats no longer
  // drops the picture of the peer that was just opened.
  useEffect(() => {
    const ids: string[] = [];
    if (peer?.id) ids.push(peer.id);
    for (const item of conversations ?? []) ids.push(item.peer.id);
    if (friendsOverview) {
      for (const list of [friendsOverview.friends, friendsOverview.incoming, friendsOverview.outgoing, friendsOverview.blocked]) {
        for (const user of list) ids.push(user.id);
      }
    }
    for (const user of friendsResults) ids.push(user.id);
    for (const id of ids) {
      if (!id || id in avatarsRef.current || avatarPendingRef.current.has(id)) continue;
      avatarPendingRef.current.add(id);
      void invoke<string | null>('profile_avatar_get', { userId: id }).then((url) => {
        const value = url ?? null;
        avatarsRef.current[id] = value;
        setAvatars((current) => (current[id] === value ? current : { ...current, [id]: value }));
      }).catch(() => { /* retried when the lists change again */ }).finally(() => { avatarPendingRef.current.delete(id); });
    }
  }, [conversations, friendsOverview, friendsResults, peer?.id]);
  useEffect(() => { if (!authUser?.id) { setOwnBannerUrl(null); return; } let active = true; void invoke<string | null>('profile_banner_get', { userId: authUser.id }).then((url) => { if (active) setOwnBannerUrl(url); }).catch(() => {}); return () => { active = false; }; }, [authUser?.id]);
  useEffect(() => { if (!peer?.id) { setPeerBannerUrl(null); return; } let active = true; void invoke<string | null>('profile_banner_get', { userId: peer.id }).then((url) => { if (active) setPeerBannerUrl(url); }).catch(() => {}); return () => { active = false; }; }, [peer?.id, conversationId]);
  const notificationsOpen = activeView === 'notifications';
  const [notifyPromptDismissed, setNotifyPromptDismissed] = useState(() => {
    try { return localStorage.getItem('opencord.notifyPromptDismissed') === '1'; } catch { return true; }
  });
  const [presence, setPresence] = useState(() => localStorage.getItem('opencord-presence') || 'online');
  const [notifyMessages, setNotifyMessages] = useState(() => localStorage.getItem('opencord-notify-messages') !== 'false');
  const [notifyCalls, setNotifyCalls] = useState(() => localStorage.getItem('opencord-notify-calls') !== 'false');
  const [notifySounds, setNotifySounds] = useState(() => localStorage.getItem('opencord-notify-sounds') !== 'false');
  const [uiSoundPreferences, setUiSoundPreferences] = useState<UiSoundPreferences>(loadUiSoundPreferences);
  const [query, setQuery] = useState('');
  const [callChatOpen, setCallChatOpen] = useState(() => localStorage.getItem(CALL_CHAT_SETTINGS.open) === 'true');
  const [callChatWidth, setCallChatWidth] = useState(() => {
    const saved = Number(localStorage.getItem(CALL_CHAT_SETTINGS.width));
    return Number.isFinite(saved) && saved >= 280 && saved <= 640 ? saved : 360;
  });
  const [callChatUnread, setCallChatUnread] = useState(0);
  const [callChatResizing, setCallChatResizing] = useState(false);
  const callChatVisible = callChatOpen && voiceCall.call.status !== 'idle';
  const featureViewOpen = activeView !== 'chat' && voiceCall.call.status === 'idle';
  useEffect(()=>{if(featureViewOpen||(voiceCall.call.status!=='idle'&&!callChatVisible))setRecordingKind(null);},[featureViewOpen,voiceCall.call.status,callChatVisible]);
  const androidSurface = voiceCall.call.status !== 'idle' ? 'chat' : activeView !== 'chat' ? activeView : androidScreen;
  const arrivalScope = authUser?.id && conversationId && !featureViewOpen && (!isAndroidRuntime || androidSurface === 'chat') && (voiceCall.call.status === 'idle' || callChatOpen)
    ? authUser.id + '|' + conversationId + '|' + (voiceCall.call.status === 'idle' ? 'direct' : 'call') : null;
  const { preferences: playbackPreferences, sequencePreferences, update: updatePlaybackPreference } = usePlaybackPreferences(authUser?.id);
  const playbackTracks = useMemo(()=>sequenceTracks(messages,attachmentsByMessage),[messages,attachmentsByMessage]);
  const playbackScope = arrivalScope ? JSON.stringify([authUser!.id,conversationId,callChatVisible?'call':'direct']) : null;
  const bindPlayback = useSequentialPlayback(playbackScope,playbackTracks,sequencePreferences);
  const [protectedCapabilityState,setProtectedCapabilityState]=useState<{scope:string;ready:boolean}|null>(null),[ttlSeconds,setTtlSeconds]=useState<number|null>(null),[deliveryOptions,setDeliveryOptions]=useState(false),[ttlDialog,setTtlDialog]=useState(false),[oneViewOpen,setOneViewOpen]=useState<string|null>(null),[directViewLease,setDirectViewLease]=useState(false),[communityProtected,setCommunityProtected]=useState(false),[communityCapture,setCommunityCapture]=useState(false),[recordingProtected,setRecordingProtected]=useState(false);
  const [photo,setPhoto]=useState<{blob:Blob;url:string;clientId:string}|null>(null),[protectedSending,setProtectedSending]=useState(false);const protectedBusy=useRef(false),protectedAttempt=useRef<{key:string;id:string}|null>(null);
  const protectedScope=JSON.stringify([authUser?.id,authEpochRef.current,conversationId,callChatVisible]);
  const capabilityOwnerScope=authUser?.id?JSON.stringify([authUser.id,authEpochRef.current]):null;
  const protectedCapability=Boolean(capabilityOwnerScope&&protectedCapabilityState?.scope===capabilityOwnerScope&&protectedCapabilityState.ready);
  const capabilityRequest=useRef<{scope:string;connected:boolean;pending:boolean;promise:Promise<{supported:boolean;ready:boolean}>}|null>(null);
  useEffect(()=>{const owner=authUser?.id,scope=capabilityOwnerScope;if(!owner||!scope){capabilityRequest.current=null;setProtectedCapabilityState(null);return;}let request=capabilityRequest.current;if(request?.scope===scope&&!wsConnected&&!request.pending)return;if(!request||request.scope!==scope||request.connected!==wsConnected||!request.pending){const next={scope,connected:wsConnected,pending:true,promise:invoke<{supported:boolean;ready:boolean}>('protected_capabilities',{ownerId:owner})};next.promise=next.promise.finally(()=>{next.pending=false;});capabilityRequest.current=request=next;}let active=true;const exact=request;void exact.promise.then(v=>{if(active&&capabilityRequest.current===exact)setProtectedCapabilityState({scope,ready:v?.supported===true&&v?.ready===true});}).catch(()=>{if(active&&capabilityRequest.current===exact)setProtectedCapabilityState({scope,ready:false});});return()=>{active=false;};},[capabilityOwnerScope,wsConnected]);
  useEffect(()=>{setTtlSeconds(null);setDeliveryOptions(false);setTtlDialog(false);setOneViewOpen(null);setDirectViewLease(false);setPhoto(null);protectedAttempt.current=null;},[protectedScope]);
  useEffect(()=>()=>{if(photo)URL.revokeObjectURL(photo.url);},[photo?.url]);
  const protectedVisible=Boolean(protectedCapability&&arrivalScope&&!voiceCall.screenSharing);
  const protectedExpiryClock=useMemo(createProtectedExpiryClock,[]);
  const captureNeeded=Boolean(protectedVisible&&(directViewLease||messages.some(m=>m.messageLifecycle?.kind==='ttl'&&!m.deletedAt&&!protectedMessageExpired(m.messageLifecycle,protectedExpiryClock())))||communityProtected||Boolean(photo)||recordingProtected);
  const [directCapturePending,setDirectCapturePending]=useState(false);
  const captureReady=useProtectedCapture(captureNeeded&&!voiceCall.screenSharing&&!directCapturePending&&!communityCapture);
  const protectedState=useProtectedMessages({ownerId:authUser?.id??null,conversationId,scopeKey:protectedScope,messages,visible:protectedVisible,exposureReady:captureReady,clock:protectedExpiryClock});
  const directViewerWasOpen=useRef(false),directLeaseWasReady=useRef(false);
  useEffect(()=>{if(!directViewLease){directLeaseWasReady.current=false;directViewerWasOpen.current=false;return;}if(captureReady)directLeaseWasReady.current=true;else if(directLeaseWasReady.current){setOneViewOpen(null);setDirectViewLease(false);protectedState.closeViewer();return;}if(protectedState.viewer)directViewerWasOpen.current=true;else if(directViewerWasOpen.current){setDirectViewLease(false);directViewerWasOpen.current=false;}},[directViewLease,captureReady,protectedState.viewer]);
  const visibleMessages=messages.filter(m=>m.messageLifecycle?.kind!=='ttl'||!protectedMessageExpired(m.messageLifecycle,protectedState.now));
  const renderProtected=(m:Message)=>{if(!m.messageLifecycle)return null;const life=m.messageLifecycle;const ru=locale==='ru';if(m.deletedAt)return <div className="stream-bubble">{t('chat.deleted')}</div>;if(life.kind==='ttl'){const state=protectedState.texts[m.id];return <div className="stream-bubble oc-protected-text" onContextMenu={e=>e.preventDefault()}><TtlBadge expiresAt={life.expiresAt} now={protectedState.now}/><span>{captureReady&&state?.state==='ready'?state.text:(ru?'Защищённое сообщение':'Protected message')}</span></div>;}const kind=life.mediaKind;if(!kind)return <div className="stream-bubble">{ru?'Защищённое сообщение':'Protected message'}</div>;const meta=protectedState.metadata[m.id];return <OneViewCard kind={kind} mine={m.mine} consumed={Boolean(life.consumedAt||meta?.messageLifecycle.consumedAt)} expired={protectedMessageExpired(life,protectedState.now)||protectedMessageExpired(meta?.messageLifecycle,protectedState.now)&&!meta?.messageLifecycle.consumedAt} available={Boolean(meta?.availableOnDevice&&meta.readyToOpen)} busy={protectedState.busy===m.id} onOpen={()=>{setDirectViewLease(true);setOneViewOpen(m.id);}}/>;};
  const arrivalMotion = useArrivalMotion(arrivalScope, conversationId);
  const messageStreamEntranceRef=useRef<HTMLDivElement>(null);
  const callStageEntranceRef=useRef<HTMLDivElement>(null);
  useSurfaceEntrance(messageStreamEntranceRef,!!authUser&&!isAndroidRuntime&&!featureViewOpen&&voiceCall.call.status==='idle');
  useSurfaceEntrance(callStageEntranceRef,!isAndroidRuntime&&voiceCall.call.status!=='idle');
  useSurfaceEntrance(detailsPanelRef,!!authUser&&!isAndroidRuntime&&infoOpen&&!callChatVisible&&!featureViewOpen);
  const dialogIsActive = Boolean(conversationId && windowFocused && activeView === 'chat' && (!isAndroidRuntime || androidScreen === 'chat') && (voiceCall.call.status === 'idle' || callChatOpen));
  const inboxDrawerOpen = inboxSheetModal && inboxOpen;
  const detailsDrawerOpen = detailsModal && infoOpen && !callChatVisible && !featureViewOpen;
  // Modal sheet behavior only applies while the panel is an overlay; on wide
  // windows both panels stay docked and the conversation keeps its own focus flow.
  useSheetFocus({ open: inboxDrawerOpen, modal: inboxSheetModal, onClose: () => setInboxOpen(false), panelRef: inboxPanelRef, triggerRef: inboxTriggerRef });
  useSheetFocus({ open: detailsDrawerOpen, modal: detailsModal, onClose: () => setInfoOpen(false), panelRef: detailsPanelRef, triggerRef: detailsTriggerRef });
  useSheetFocus({ open: isAndroidRuntime && androidDrawerOpen, modal: isAndroidRuntime && androidDrawerOpen, onClose: () => setAndroidDrawerOpen(false), panelRef: androidRailRef, triggerRef: androidMenuButtonRef });
  const inboxDrag = useSheetDrag({ panelRef: inboxPanelRef, axis: 'x', sign: -1, onDismiss: () => setInboxOpen(false) });
  const detailsDrag = useSheetDrag({ panelRef: detailsPanelRef, axis: detailsBottom ? 'y' : 'x', sign: 1, onDismiss: () => setInfoOpen(false) });
  useEffect(() => { if (inboxDrawerOpen) inboxPanelRef.current?.style.removeProperty('--oc-drag'); }, [inboxDrawerOpen]);
  useEffect(() => { if (detailsDrawerOpen) detailsPanelRef.current?.style.removeProperty('--oc-drag'); }, [detailsDrawerOpen]);
  useEffect(() => {
    if (!androidDrawerOpen && !messageMenu && !chatMenu) return;
    const onKeyDown = (event: { key: string }) => {
      if (event.key !== 'Escape') return;
      if (androidDrawerOpen) setAndroidDrawerOpen(false);
      if (messageMenu) setMessageMenu(null);if(chatMenu)setChatMenu(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [androidDrawerOpen, messageMenu, chatMenu]);
  useEffect(() => () => { if (longPressRef.current !== null) window.clearTimeout(longPressRef.current); }, []);
  const [clipboardImage, setClipboardImage] = useState<PendingClipboardImage | null>(null);
  const [sendingClipboardImage, setSendingClipboardImage] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The long placeholder ("… Ctrl+V вставит изображение") slips under the
  // send button in narrow windows; fall back to the short text whenever the
  // textarea is narrower than the full placeholder.
  const [compactPlaceholder, setCompactPlaceholder] = useState(compactComposer);
  useEffect(() => {
    const textarea = inputRef.current;
    if (!textarea || typeof ResizeObserver === 'undefined') { setCompactPlaceholder(compactComposer); return; }
    const check = () => {
      const style = window.getComputedStyle(textarea);
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (!context) return;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const needed = context.measureText(t('composer.placeholder')).width;
      const available = textarea.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0');
      setCompactPlaceholder(compactComposer || available < needed + 4);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [compactComposer, locale, conversationId, detailsModal, activeView]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const scrollContextRef = useRef('');
  const scrollCountRef = useRef(0);
  const callChatScrollRef = useRef<HTMLDivElement>(null);
  const messageIdsRef = useRef<Set<string>>(new Set());
  const readReportedRef = useRef<Set<string>>(new Set());
  const conversationIdRef = useRef<string | null>(null);
  useEffect(() => { conversationIdRef.current = conversationId; }, [conversationId]);
  const pendingSendRef = useRef<{ key: string; clientId: string } | null>(null);
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const outboxRef = useRef<OutboxEntry[]>([]);
  const outboxLoadedRef = useRef(false);
  const outboxBusyRef = useRef(false);
  const flushOutboxRef = useRef<() => void>(() => {});
  const wsConnectedRef = useRef(wsConnected);
  const messagesRef = useRef<Message[]>([]);
  const reconcileActionsRef = useRef<() => void>(() => {});
  const loadOlderHistoryRef = useRef<() => void>(() => {});
  const loadFriendsRef = useRef<() => Promise<void>>(async () => {});
  const conversationsRef = useRef<ConversationSummary[] | null>(null);
  const loadConversationsRef = useRef<() => Promise<void>>(async () => {});
  const [remoteScreenSharing, setRemoteScreenSharing] = useState(false);
  const [remotePhase, setRemotePhase] = useState<RemotePhase>('idle');
  const [remoteGranted, setRemoteGranted] = useState<RemotePermissions | null>(null);
  const [remoteIncoming, setRemoteIncoming] = useState<{ fromUserId: string; permissions: RemotePermissions } | null>(null);
  const [remoteSelection, setRemoteSelection] = useState<RemotePermissions>({ view: false, mouse: false, keyboard: false, files: false });
  const remoteSeqRef = useRef(0);
  const remoteInputQueueRef = useRef<Array<Record<string, unknown>>>([]);
  const remoteInputBusyRef = useRef(false);
  const remoteInputEpochRef = useRef(0);
  const remoteSessionGate=useRef(new RemoteSessionGate());
  const remoteNativeGeneration=useRef<number|undefined>(undefined);
  const remoteReceiveChain=useRef<Promise<void>>(Promise.resolve());
  const remoteReceiveCount=useRef(0);
  const remotePhaseRef = useRef<RemotePhase>('idle');
  remotePhaseRef.current = remotePhase;
  const activeCallRef = useRef(voiceCall.call); activeCallRef.current = voiceCall.call;
  const recoverySessionCurrent=(target:NonNullable<typeof deviceRecoveryTarget>)=>authUserIdRef.current===target.accountId&&authEpochRef.current===target.epoch&&authOperationRef.current===target.operation;
  const currentDeviceRecovery=(target:NonNullable<typeof deviceRecoveryTarget>)=>recoverySessionCurrent(target)&&conversationIdRef.current===target.conversationId&&activeCallRef.current.status==='idle'&&!authBusyRef.current;
  const openDeviceRecovery=()=>{const accountId=authUserIdRef.current,conversation=conversationIdRef.current;if(!accountId||!conversation||activeCallRef.current.status!=='idle'||authBusyRef.current)return;setSafetyOpen(false);setAudioVideoSettingsOpen(false);setInfoOpen(false);setDeviceRecoveryTarget({accountId,conversationId:conversation,epoch:authEpochRef.current,operation:authOperationRef.current});};
  const finishDeviceRecovery=(target:NonNullable<typeof deviceRecoveryTarget>,result:RecoveryResult)=>{
    if(!recoverySessionCurrent(target))return;
    // Native has prepared the selected old registration. Never revoke, reset, or call logout here.
    authOperationRef.current++;authBusyRef.current=false;setAuthBusy(false);setDeviceRecoveryTarget(null);setSafetyOpen(false);setAudioVideoSettingsOpen(false);setMessagesError('');setAuthError('');setAuthMode('login');setPassword('');setUsername(authUser?.username??'');setRecoveryLoginLocked(true);setRecoveryCancelConfirm(false);setDeviceRecoveryNotice(t(result.credentialRemoved?'deviceRecovery.loginNotice':'deviceRecovery.loginNoticeCredential'));setAuthUser(null);
  };
  useEffect(()=>{setDeviceRecoveryTarget(null);},[authUser?.id]);
  useEffect(()=>{if(deviceRecoveryTarget&&!currentDeviceRecovery(deviceRecoveryTarget))setDeviceRecoveryTarget(null);},[deviceRecoveryTarget,conversationId,voiceCall.call.status,authBusy]);
  const localShareRef = useRef(voiceCall.screenSharing); localShareRef.current = voiceCall.screenSharing;
  const fullMonitorRef=useRef(voiceCall.hasFullMonitorCapture); fullMonitorRef.current=voiceCall.hasFullMonitorCapture;
  const hideMediaRef=useRef(()=>{}); hideMediaRef.current=()=>{void remoteStopRef.current(); void (async()=>{if(voiceCall.screenSharing)await voiceCall.stopScreenShare().catch(()=>undefined);if(voiceCall.cameraEnabled)await voiceCall.toggleCamera().catch(()=>undefined);})();};
  const remoteIncomingRef = useRef(remoteIncoming);
  const remoteStopRef = useRef<() => Promise<void>>(async () => {});
  const remoteNoticeAtRef = useRef(0);
  const sendRemoteSignalRef = useRef<((signalType: string, payload: Record<string, unknown>) => Promise<boolean>) | null>(null);
  const peerRef = useRef<Peer | null>(peer);
  const presenceSnapshotRef = useRef<Record<string, PresenceSnapshot>>({});
  const presenceRevisionsRef=useRef(new Map<string,number>());
  const presenceClockRef=useRef(0);
  const presenceRefreshSeq=useRef(0);
  const presenceOwnerEpoch=useRef(authEpochRef.current);
  if(presenceOwnerEpoch.current!==authEpochRef.current){
    presenceOwnerEpoch.current=authEpochRef.current;presenceSnapshotRef.current={};presenceRevisionsRef.current.clear();presenceClockRef.current++;presenceRefreshSeq.current++;peerProfileRequestRef.current++;
  }
  // A known null is an authoritative privacy value, not missing data. Cached
  // history cannot establish a current peer's last-seen visibility offline.
  const withKnownPresence=<T extends Peer,>(person:T,cached=false):T=>{
    const known=presenceSnapshotRef.current[person.id];
    return {...person,status:known?.status??person.status,lastSeenAt:known?known.lastSeenAt??null:cached?null:person.lastSeenAt??null};
  };
  const knownFriendPresence=(person:FriendUser):FriendUser=>{
    const known=presenceSnapshotRef.current[person.id];return known?{...person,status:known.status}:person;
  };
  const acceptPresence=(item:PresenceSnapshot)=>{
    const snapshot={...item,lastSeenAt:item.lastSeenAt??null};
    presenceSnapshotRef.current[item.userId]=snapshot;presenceRevisionsRef.current.set(item.userId,++presenceClockRef.current);
    applyPresenceToLists(item.userId,snapshot.status,snapshot.lastSeenAt);
  };
  const reconcileRestPresence=<T extends Peer,>(person:T,started:number):T=>{
    const known=presenceSnapshotRef.current[person.id];
    // An explicit server null also wins over an older non-null cache. A
    // response that began before a newer visible event cannot undo it.
    if(person.lastSeenAt===null&&(presenceRevisionsRef.current.get(person.id)??0)<=started){
      const status=known?.status==='offline'&&known.lastSeenAt==null?known.status:person.status;
      if(!known||known.status!==status||known.lastSeenAt!==null)acceptPresence({userId:person.id,status,lastSeenAt:null});
    }
    return withKnownPresence(person);
  };
  const notificationPrefsRef = useRef({ notifyMessages, presence, notifySounds });
  const uiSoundPreferencesRef = useRef(uiSoundPreferences);
  const callChatOpenRef = useRef(callChatOpen);
  const callStatusRef = useRef(voiceCall.call.status);
  const activeViewRef = useRef(activeView);
  const androidScreenRef = useRef(androidScreen);

  useEffect(() => { peerRef.current = peer; }, [peer]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const unloadedPins=conversationId?(conversationPreferences[conversationId]?.pinnedMessageIds??[]).filter(id=>!messages.some(message=>message.id===id&&!message.deletedAt)):[];
  const unloadedPinKey=JSON.stringify(unloadedPins);
  useEffect(()=>{const ownerId=authUser?.id;const epoch=authEpochRef.current;const id=conversationId;let alive=true;setPinPreviews({});if(!id||!ownerId)return;const valid=()=>alive&&authUserIdRef.current===ownerId&&authEpochRef.current===epoch&&conversationIdRef.current===id;
    void (async()=>{for(const messageId of JSON.parse(unloadedPinKey) as string[]){if(!valid())return;try{const message=await invoke<ApiMessage>('message_get',{conversationId:id,messageId,ownerId});if(valid()&&message.id===messageId)setPinPreviews(current=>({...current,[messageId]:message}));}catch{if(valid())setPinPreviews(current=>({...current,[messageId]:null}));}}})();return()=>{alive=false;};},[conversationId,authUser?.id,unloadedPinKey,conversationId?conversationPreferences[conversationId]?.clearedAt:null]);
  useEffect(()=>{if(!pendingPinJump)return;if(pendingPinJump.conversationId!==conversationId){setPendingPinJump(null);return;}if(messages.some(message=>message.id===pendingPinJump.messageId)){document.getElementById('message-'+pendingPinJump.messageId)?.scrollIntoView({block:'center',behavior:'smooth'});setPendingPinJump(null);}},[messages,pendingPinJump,conversationId]);
  useEffect(() => {
    setMessages((current) => current.map((item) => ({ ...item, time: formatMessageTime(item.createdAt) })));
  }, [locale]);
  useEffect(() => {
    const userId = authUser?.id;
    if (!userId || !peer || !conversationId) return;
    const epoch=authEpochRef.current;const cachePeer = peer;
    const cacheConversationId = conversationId;
    const cacheMessages = messages;
    const timer = window.setTimeout(() => {
      const cache: DirectConversation = {
        conversationId: cacheConversationId,
        peer: {...cachePeer,lastSeenAt:null},
        messages: cacheMessages.filter((item) => !item.pending).map((item) => ({
          id: item.id,
          senderId: item.mine ? userId : cachePeer.id,
          forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,content:item.messageLifecycle?'[Protected message]':item.text,
          createdAt: item.createdAt,
          editedAt: item.editedAt ?? null,
          deletedAt: item.deletedAt ?? null,
          replyToMessageId: item.replyToMessageId ?? null,
          replyToAuthor: item.replyToAuthor ?? null,
          replyToContent: item.messageLifecycle?null:item.replyToContent ?? null,
        })),
      };
      if(authUserIdRef.current===userId&&authEpochRef.current===epoch)void invoke('local_history_save', { cache, ownerId:userId }).catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [authUser?.id, peer, conversationId, messages]);
  useEffect(() => { notificationPrefsRef.current = { notifyMessages, presence, notifySounds }; }, [notifyMessages, presence, notifySounds]);
  useEffect(() => { uiSoundPreferencesRef.current = uiSoundPreferences; }, [uiSoundPreferences]);
  useEffect(() => {
    const unlock = () => unlockUiSounds();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); disposeUiSounds(); };
  }, []);
  useEffect(() => {
    // «Входящие звонки» off also silences the existing call ringtone loop.
    if (!notifyCalls && voiceCall.callSoundsEnabled) voiceCall.setCallSoundsEnabled(false);
  }, [notifyCalls, voiceCall.callSoundsEnabled, voiceCall.setCallSoundsEnabled]);
  useEffect(() => { wsConnectedRef.current = wsConnected; if (wsConnected) flushOutboxRef.current(); }, [wsConnected]);
  // Remote control belongs to the call, not to a single WebRTC tick: a transient
  // "connecting" (ICE restart, heavy load) must not tear down the session or hide
  // the Delete hint. Only a really ended or failed call resets remote state.
  useEffect(() => { if (voiceCall.call.status !== 'connected' && voiceCall.call.status !== 'connecting') { if (remotePhase !== 'idle' || remoteIncoming) { void invoke('remote_input_call_ended', voiceCall.call.callId ? { callId: voiceCall.call.callId } : {}).catch(() => {}); void invoke('remote_control_log', { event: 'auto_stop', peerId: peer?.id ?? '', permissions: [] }).catch(() => {}); } remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0; remoteSessionGate.current.clear();remotePhaseRef.current='idle';remoteIncomingRef.current=null;setRemoteScreenSharing(false); setRemotePhase('idle'); setRemoteGranted(null); setRemoteIncoming(null); } }, [voiceCall.call.status, remotePhase, remoteIncoming, voiceCall.call.callId]);
  useEffect(() => {
    if ((voiceCall.call.status !== 'connected' && voiceCall.call.status !== 'connecting') || (remotePhase === 'idle' && !remoteIncoming)) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.repeat || (event.code !== 'Delete' && event.key !== 'Delete')) return;
      event.preventDefault();
      event.stopPropagation();
      void remoteStopRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [voiceCall.call.status, remotePhase, remoteIncoming]);
  useEffect(() => {
    if (!authUser) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<CallSignalEventPayload>('call-event', ({ payload }) => {
      if (!active || payload.event !== 'call.signal') return;
      const matchesCall = () => { const call = activeCallRef.current; return Boolean(call.callId && call.callId === payload.callId && call.conversationId === payload.conversationId && call.peerId === payload.fromUserId && (call.status === 'connected' || call.status === 'connecting')); };
      if (!matchesCall()) return;
      if (payload.signalType === 'screen_state') {
        // The owner reports share start/stop as a soft signal: the controller
        // auto-stops when the shared screen disappears (call ends are handled
        // by the call status effect and by the owner's remote_stop signal).
        const sharing = (payload.payload as { sharing?: unknown } | null)?.sharing === true;
        setRemoteScreenSharing(sharing);
        if (!sharing && (remotePhaseRef.current === 'active-controller' || remotePhaseRef.current === 'requesting')) {
          void sendRemoteSignalRef.current?.('remote_stop', remoteSessionGate.current.payload(payload.callId));
          remoteSessionGate.current.clear(payload.callId);remotePhaseRef.current='idle';remoteIncomingRef.current=null;
          if (payload.callId) void invoke('remote_input_call_ended', { callId: payload.callId }).catch(() => {});
          remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0;
          setRemotePhase('idle'); setRemoteGranted(null); setRemoteIncoming(null);
          logRemoteEvent('auto_stop', remoteGranted);
          notifyRemoteThrottled('call.err.shareEnded');
        }
        return;
      }
      if (payload.signalType.startsWith('remote_')) {
        const signalEpoch=remoteInputEpochRef.current;
        const process=async()=>{if(signalEpoch!==remoteInputEpochRef.current)return;
          const envelope = payload.payload ?? {};
          const body = typeof envelope.body === 'string' ? envelope.body : '';
          const signature = typeof envelope.signature === 'string' ? envelope.signature : '';
          if (!body || !signature) return;
          const canonical = `opencord-remote-v1|${payload.callId}|${payload.conversationId}|${payload.fromUserId}|${payload.signalType}|${body}`;
          const valid = await invoke<boolean>('remote_verify_peer_signal', { conversationId: payload.conversationId, payload: canonical, signature }).catch(() => false);
          if (!valid) { notifyRemoteThrottled('call.err.remoteSignature'); return; }
          if (!active || !matchesCall() || signalEpoch!==remoteInputEpochRef.current) return;
          let data: Record<string, unknown>;
          try { data = JSON.parse(body) as Record<string, unknown>; } catch { return; }
        if (payload.signalType !== 'remote_request'&&!remoteSessionGate.current.matches(payload.callId,data.sessionId,payload.signalType==='remote_consent'))return;
        if (payload.signalType === 'remote_request') {
          if (activeCallRef.current.status !== 'connected' || !localShareRef.current || remotePhaseRef.current !== 'idle' || remoteIncomingRef.current) return;
          const requested = data.permissions as Partial<RemotePermissions> | undefined;
          if (!requested) return;
          const permissions: RemotePermissions = { view: requested.view === true, mouse: requested.mouse === true, keyboard: requested.keyboard === true, files: requested.files === true };
          if (!REMOTE_PERMISSIONS.some((key) => permissions[key])||!remoteSessionGate.current.accept(payload.callId,data.sessionId)) return;
          const requestEpoch=++remoteInputEpochRef.current;remoteNativeGeneration.current=requestEpoch;
          const fullMonitorVerified = fullMonitorRef.current();
          // The native layer independently checks display count and returns
          // only permissions it is safe to offer the local user.
          const pending = { fromUserId: payload.fromUserId, permissions };
          remoteIncomingRef.current = pending;
          let safe: RemotePermissions;
          try {
            const result = await invoke<RemotePermissions>('remote_input_begin', { id: payload.callId, requesterId: payload.fromUserId, permissions, fullMonitorVerified,generation:requestEpoch });
            safe = {view:result?.view===true,files:result?.files===true,mouse:fullMonitorVerified && result?.mouse===true,keyboard:fullMonitorVerified && result?.keyboard===true};
          } catch { if(requestEpoch!==remoteInputEpochRef.current)return;remoteIncomingRef.current = null; void sendRemoteSignalRef.current?.('remote_consent',{accepted:false,permissions:{view:false,mouse:false,keyboard:false,files:false}});remoteSessionGate.current.clear(payload.callId);return; }
          if (!active || !matchesCall() || !localShareRef.current || requestEpoch!==remoteInputEpochRef.current || remoteIncomingRef.current!==pending) { if(requestEpoch===remoteInputEpochRef.current){remoteIncomingRef.current = null;remoteSessionGate.current.clear(payload.callId);}void invoke('remote_input_stop', {callId: payload.callId,generation:requestEpoch}).catch(() => {}); return; }
          const limited = {...pending,permissions:safe};
          if(!REMOTE_PERMISSIONS.some(key=>safe[key])) {remoteIncomingRef.current=null;void invoke('remote_input_stop',{callId:payload.callId,generation:requestEpoch}).catch(()=>{});void sendRemoteSignalRef.current?.('remote_consent',{accepted:false,permissions:safe});remoteSessionGate.current.clear(payload.callId);return;}
          if ((permissions.mouse&&!safe.mouse)||(permissions.keyboard&&!safe.keyboard)) notifyRemoteThrottled('remote.captureRestricted');
          remoteIncomingRef.current=limited; setRemoteIncoming(limited);
          // Start with every permission the peer actually requested selected.
          // The owner can still uncheck anything before granting; the Allow
          // button must not look broken merely because all boxes start empty.
          setRemoteSelection(safe);
        } else if (payload.signalType === 'remote_consent') {
          if (remotePhaseRef.current !== 'requesting') return;
          const raw = data.permissions as Partial<RemotePermissions> | undefined;
          const granted: RemotePermissions = { view: raw?.view === true, mouse: raw?.mouse === true, keyboard: raw?.keyboard === true, files: raw?.files === true };
          if (data.accepted === true && REMOTE_PERMISSIONS.some((key) => granted[key])) {
            remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0; remotePhaseRef.current = 'active-controller'; setRemotePhase('active-controller'); setRemoteGranted(granted); announce(t('call.remoteActiveHint'));
          } else { remoteSessionGate.current.clear(payload.callId);remotePhaseRef.current = 'idle'; setRemotePhase('idle'); setRemoteGranted(null); }
        } else if (payload.signalType === 'remote_stop') {
          if (remotePhaseRef.current !== 'idle') logRemoteEvent('auto_stop', remoteGranted);
          remoteSessionGate.current.clear(payload.callId);remotePhaseRef.current='idle';remoteIncomingRef.current=null;
          void invoke('remote_input_stop', { callId: payload.callId,generation:remoteNativeGeneration.current }).catch(() => {});
          remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0;
          setRemotePhase('idle'); setRemoteGranted(null); setRemoteIncoming(null);
        } else if (payload.signalType === 'remote_input_drop') {
          // The owner dropped an input event (rate limit or rejected command);
          // tell the controller once per burst instead of spamming.
          notifyRemoteThrottled('remote.dropFeedback');
        } else if (payload.signalType === 'remote_input') {
          if (remotePhaseRef.current !== 'active-owner' || !localShareRef.current) return;
          if(!fullMonitorRef.current()){void remoteStopRef.current();return;}
          const seq = typeof data.seq === 'number' && Number.isSafeInteger(data.seq) && data.seq >= 0 ? data.seq : null;
          const action = data.action as Record<string, unknown> | undefined;
          const ignore = (reason: string) => {
            void sendRemoteSignalRef.current?.('remote_input_drop', { reason });
            void invoke('remote_control_log', { event: 'input_ignored', peerId: payload.fromUserId, permissions: [] }).catch(() => {});
          };
          if (seq !== null && action) await invoke<boolean>('remote_input_execute', { callId: payload.callId, seq, action, fullMonitorVerified: fullMonitorRef.current(),generation:remoteNativeGeneration.current }).then((executed) => { if (!executed) ignore('rate'); }).catch((error) => {
            const text = String(error);
            if (text.includes('UNSAFE_CAPTURE')) {void remoteStopRef.current();return;}
            if (text.includes('не по порядку')) ignore('sequence');
            else if (text.includes('не разрешено')) ignore('permission');
            else ignore('inactive');
          });
        }
        };
        if(payload.signalType==='remote_input'){if(remoteReceiveCount.current>=128){void remoteStopRef.current();return;}remoteReceiveCount.current++;remoteReceiveChain.current=remoteReceiveChain.current.then(process).catch(()=>undefined).finally(()=>{remoteReceiveCount.current--;});}else void process();
        return;
      }
      return;
    }).then((stop) => { if (active) unlisten = stop; else stop(); }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [authUser?.id]);
  useEffect(() => { if (!voiceCall.screenSharing && (remotePhase === 'active-owner' || remoteIncoming)) void remoteStopRef.current(); }, [voiceCall.screenSharing, remotePhase, remoteIncoming]);
  useEffect(() => { let stopped = false; let unsubscribe: (() => void) | undefined; void listen('window-remote-revoked', () => hideMediaRef.current()).then(fn => { if (stopped) fn(); else unsubscribe = fn; }).catch(() => undefined); return () => { stopped = true; unsubscribe?.(); }; }, []);
  useEffect(() => {
    const retry = () => flushOutboxRef.current();
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => { window.removeEventListener('online', retry); window.removeEventListener('focus', retry); };
  }, []);
  useEffect(() => {
    outboxLoadedRef.current = false;
    if (!authUser) { outboxRef.current = []; setOutbox([]); return; }
    let active = true;
    const account=authUser.id,epoch=authEpochRef.current;
    invoke<OutboxEntry[]>('local_outbox_load',{ownerId:account})
      .then((entries) => {
        if (!active||authUserIdRef.current!==account||authEpochRef.current!==epoch) return;
        const valid = (entries ?? []).filter((entry) => entry && entry.clientId && entry.content && entry.conversationId);
        outboxRef.current = valid;
        outboxLoadedRef.current = true;
        setOutbox(valid);
        if (valid.length) setMessages((current) => mergeOutboxMessages(current, valid.filter(entry => entry.conversationId === conversationIdRef.current)));
        if (wsConnectedRef.current) flushOutboxRef.current();
      })
      .catch(() => { if(active&&authUserIdRef.current===account&&authEpochRef.current===epoch)outboxLoadedRef.current=false; });
    return () => { active = false; };
  }, [authUser?.id]);
  useEffect(() => {
    if (!authUser || !outboxLoadedRef.current) return;
    const ownerId=authUser.id,epoch=authEpochRef.current;
    const timer = window.setTimeout(() => {
      if(authUserIdRef.current===ownerId&&authEpochRef.current===epoch)void invoke('local_outbox_save', { entries: outbox, ownerId }).catch(() => {});
    }, 200);
    return () => window.clearTimeout(timer);
  }, [outbox, authUser?.id]);
  useEffect(() => {
    if (!authUser || outbox.length === 0) return;
    // While the app is open, keep retrying the local queue in the background.
    const timer = window.setInterval(() => flushOutboxRef.current(), 15_000);
    return () => window.clearInterval(timer);
  }, [authUser?.id, outbox.length]);
  useEffect(() => { callChatOpenRef.current = callChatOpen; }, [callChatOpen]);
  useEffect(() => { activeViewRef.current = activeView; }, [activeView]);
  useEffect(() => { androidScreenRef.current = androidScreen; }, [androidScreen]);
  useEffect(() => {
    const syncFocus = () => setWindowFocused(document.visibilityState === 'visible' && document.hasFocus());
    window.addEventListener('focus', syncFocus);
    window.addEventListener('blur', syncFocus);
    document.addEventListener('visibilitychange', syncFocus);
    return () => {
      window.removeEventListener('focus', syncFocus);
      window.removeEventListener('blur', syncFocus);
      document.removeEventListener('visibilitychange', syncFocus);
    };
  }, []);
  useEffect(() => {
    if (!authUser) return;
    if (!dialogIsActive || !conversationId) {
      void invoke('presence_activity', { conversationId: null, active: false }).catch(() => {});
      return;
    }
    const heartbeat = () => { void invoke('presence_activity', { conversationId, active: true }).catch(() => {}); };
    heartbeat();
    const timer = window.setInterval(heartbeat, 30_000);
    return () => {
      window.clearInterval(timer);
      void invoke('presence_activity', { conversationId: null, active: false }).catch(() => {});
    };
  }, [authUser?.id, conversationId, dialogIsActive]);
  useEffect(() => { if (callChatOpen && voiceCall.call.status !== 'idle') setCallChatUnread(0); }, [callChatOpen, voiceCall.call.status]);
  useEffect(() => {
    callStatusRef.current = voiceCall.call.status;
    if (voiceCall.call.status === 'idle') { setCallChatOpen(false); setCallChatUnread(0); }
  }, [voiceCall.call.status]);
  useEffect(() => { try { localStorage.setItem(CALL_CHAT_SETTINGS.width, String(callChatWidth)); } catch { /* Layout preference stays in memory. */ } }, [callChatWidth]);
  useEffect(() => { try { localStorage.setItem(CALL_CHAT_SETTINGS.open, String(callChatOpen)); } catch { /* Layout preference stays in memory. */ } }, [callChatOpen]);
  useEffect(() => () => { if (clipboardImage) URL.revokeObjectURL(clipboardImage.previewUrl); }, [clipboardImage]);

  const playSound = (event: UiSoundEvent) => playUiSound(event, uiSoundPreferencesRef.current, notificationPrefsRef.current.notifySounds);
  const setUiSoundCategory = (category: UiSoundCategory, value: boolean) => {
    setUiSoundPreferences((current) => {
      const next = { ...current, categories: { ...current.categories, [category]: value } };
      saveUiSoundPreferences(next);
      return next;
    });
  };
  const setUiSoundVolume = (volume: number) => {
    setUiSoundPreferences((current) => {
      const next = { ...current, volume: Math.max(0, Math.min(1, volume)) };
      saveUiSoundPreferences(next);
      return next;
    });
  };

  const loadAttachmentsForMessage = async (messageId: string) => {
    const account=authUserIdRef.current; if(clearedMessageIdsRef.current.has(messageId))return;
    try {
      const attachments = await invoke<Attachment[]>('attachments_list', { messageId });
      if(authUserIdRef.current!==account||clearedMessageIdsRef.current.has(messageId))return;
      setAttachmentsByMessage((current) => ({ ...current, [messageId]: attachments }));
      await Promise.all(attachments.filter((item) =>
        (item.mimeType.startsWith('image/') || item.mimeType.startsWith('video/') || item.mimeType.startsWith('audio/')) && item.sizeBytes <= 20 * 1024 * 1024
      ).map(async (item) => {
        if (attachmentPreviewsRef.current[item.id] || attachmentPreviewInFlightRef.current.has(item.id)) return;
        attachmentPreviewInFlightRef.current.add(item.id);
        try {
          const preview = await invoke<string>('attachments_preview', { attachmentId: item.id, mimeType: item.mimeType });
          if(authUserIdRef.current!==account||clearedMessageIdsRef.current.has(messageId))return;
          attachmentPreviewsRef.current = { ...attachmentPreviewsRef.current, [item.id]: preview };
          setAttachmentPreviews((current) => ({ ...current, [item.id]: preview }));
        } catch {
          // Large or unsupported media stays available as a regular downloadable file card.
        } finally {
          attachmentPreviewInFlightRef.current.delete(item.id);
        }
      }));
    } catch (error) {
      setMessagesError(String(error));
    }
  };

  useEffect(() => {
    let active = true;
    // StrictMode effect replay must not start a second native restore.
    const restore=initialAuthRestoreRef.current??=invoke<AuthUser|null>('auth_restore');
    restore.then((user) => { if (active) { setAuthUser(user); if (user) setPresence(user.status === 'dnd' ? 'busy' : user.status === 'offline' ? 'offline' : 'online'); } })
      .catch((error) => { if(active){const raw=String(error),pending=/OPENCORD_DEVICE_RECOVERY_PENDING:([^\r\n]{1,64})$/.exec(raw);if(pending){setUsername(pending[1]);setAuthMode('login');setRecoveryLoginLocked(true);setDeviceRecoveryNotice(t('deviceRecovery.loginNotice'));setAuthError('');}else setAuthError(raw);} })
      .finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authUser) {
      setMessages([]);
      setPeer(null);
      setConversationId(null);
      setConversations(null);
      friendsLoadSeq.current++;friendsSearchSeq.current++;setActiveView('chat');setFriendsOverview(null);setFriendsResults([]);setFriendsQuery('');setFriendsError('');setFriendsLoading(false);setConversationPreferences({}); preferencesRef.current = {}; chatDraftsRef.current={}; setDraft('');setReplyTarget(null);setAttachmentsByMessage({});setAttachmentPreviews({});attachmentPreviewsRef.current={};setSelectedPreview(null);setConversations(null); conversationOpenSeq.current += 1; setClearConfirm(null); clearedMessageIdsRef.current.clear();
      conversationsRef.current = null;
      messageIdsRef.current.clear();
      readReportedRef.current.clear();
      return;
    }
    let active = true;
    const request=++conversationOpenSeq.current,presenceStarted=presenceClockRef.current;
    const current=()=>active&&request===conversationOpenSeq.current&&authUserIdRef.current===authUser.id;
    setMessagesLoading(true);
    setMessagesError('');
    void loadConversationsRef.current();
    invoke<DirectConversation>('messages_direct')
      .then(async (conversation) => {
        if(current())discoverCommunityControls(conversation.messages);
        const epoch=preferenceEpoch.current;
        try { const preference=await invoke<ConversationPreferences>('conversation_preferences',{conversationId:conversation.conversationId}); if(current()&&epoch===preferenceEpoch.current&&!preferenceBusy.current)rememberPreferences(conversation.conversationId,preference); } catch {}
        if (!current()) return;
        conversation.messages = conversation.messages.filter(item => visibleAfterClear(conversation.conversationId,item.createdAt));
        if(chatHidden(authUser.id,conversation.conversationId,conversation.messages[conversation.messages.length-1]?.createdAt)){setMessages([]);setPeer(null);conversationIdRef.current=null;setConversationId(null);return;}
        setPeer(reconcileRestPresence(conversation.peer,presenceStarted));
        conversationIdRef.current=conversation.conversationId;setConversationId(conversation.conversationId);
        setNeedsFriend(false);
        const mapped = conversation.messages.map((item) => ({
          id: item.id,
          forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,text:item.messageLifecycle?'[Protected message]':item.content,
          time: formatMessageTime(item.createdAt),
          mine: item.senderId === authUser.id,
          createdAt: item.createdAt, editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId, replyToAuthor: item.replyToAuthor, replyToContent: item.replyToContent, reactions: item.reactions ?? [], receipts: item.receipts ?? [],
        }));
        messageIdsRef.current = new Set(mapped.map((item) => item.id));
        setMessages(mapped);
        setHasMoreHistory(conversation.messages.length >= 50);
        void invoke('local_history_save', { cache: {...conversation,messages:conversation.messages.map(m=>m.messageLifecycle?{...m,content:'[Protected message]',replyToContent:null}:m),peer:{...conversation.peer,lastSeenAt:null}}, ownerId:authUser.id }).catch(() => {});
        setMessages((current) => mergeOutboxMessages(current, outboxRef.current.filter(entry => entry.conversationId === conversation.conversationId)));
        const focused = document.visibilityState === 'visible' && document.hasFocus();
        const incomingIds = mapped.filter((message) => !message.mine && !message.deletedAt).map((message) => message.id);
        if (incomingIds.length) {
          void invoke('messages_mark_delivered_batch', { messageIds: incomingIds }).then(() => {
            if (!focused) return undefined;
            return invoke('messages_mark_read_batch', { messageIds: incomingIds }).then(() => { incomingIds.forEach((id) => readReportedRef.current.add(id)); });
          }).catch(() => { /* Receipt updates retry on focus or history refresh. */ });
        }
        setAttachmentsByMessage({});
        setAttachmentPreviews({});
        await Promise.all(mapped.filter((item) => item.text.startsWith('📎 ')).map((item) => loadAttachmentsForMessage(item.id)));
      })
      .catch(async (error) => {
        if (!current()) return;
        // Friends-only DM policy: no accepted friend means there is no conversation yet.
        if (String(error).includes('Сервер отклонил запрос')) {
          setMessages([]); setPeer(null); setConversationId(null); messageIdsRef.current.clear();
          setMessagesError(''); setNeedsFriend(true); setAttachmentsByMessage({}); setAttachmentPreviews({});
          return;
        }
        // Server is unreachable: fall back to the last locally cached copy of
        // this conversation (attachments/receipts will refresh after reconnect).
        try {
          const cached = await invoke<DirectConversation | null>('local_history_load',{ownerId:authUser.id});
          if (!current()) return;
          if (!cached) { setMessagesError(String(error)); return; }
          try{const epoch=preferenceEpoch.current;const prefs=await invoke<ConversationPreferences>('conversation_preferences',{conversationId:cached.conversationId});if(current()&&epoch===preferenceEpoch.current&&!preferenceBusy.current)rememberPreferences(cached.conversationId,prefs);}catch{}
          if(!current())return;
          if(chatHidden(authUser.id,cached.conversationId,cached.messages[cached.messages.length-1]?.createdAt))return;
          setPeer(withKnownPresence(cached.peer,true));
          conversationIdRef.current=cached.conversationId;setConversationId(cached.conversationId);
          const mapped = cached.messages.map((item) => ({
            id: item.id, forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,text:item.messageLifecycle?'[Protected message]':item.content, time: formatMessageTime(item.createdAt),
            mine: item.senderId === authUser.id, createdAt: item.createdAt,
            editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId,
            replyToAuthor: item.replyToAuthor, replyToContent: item.replyToContent, reactions: item.reactions ?? [], receipts: item.receipts ?? [],
          }));
          messageIdsRef.current = new Set(mapped.map((item) => item.id));
          setMessages(mergeOutboxMessages(mapped,outboxRef.current.filter(entry=>entry.conversationId===cached.conversationId)));
          setHasMoreHistory(cached.messages.length >= 50);
          setMessagesError('');
        } catch { if (current()) setMessagesError(String(error)); }
      })
      .finally(() => { if (current()) setMessagesLoading(false); });
    return () => { active = false; };
  }, [authUser?.id, conversationVersion]);

  useEffect(() => {
    if (!authUser) {
      presenceSnapshotRef.current = {};presenceRevisionsRef.current.clear();presenceRefreshSeq.current++;
      setWsConnected(false);
      void invoke('ws_stop').catch(() => {});
      return;
    }

    let active = true;
    let unlistenMessage: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenPresence: (() => void) | undefined;
    let unlistenMessageActions: (() => void) | undefined;
    let unlistenFriends: (() => void) | undefined;
    let unlistenPreferences: (() => void) | undefined;

    const refreshHistory = async () => {
      // Read the live conversation id: this callback is registered once when
      // the socket connects, when React state may still hold the initial null.
      const historyConversationId = conversationIdRef.current;
      if (!historyConversationId) return;
      try {
        const history = (await invoke<ApiMessage[]>('messages_history', { before: null, conversationId: historyConversationId })).filter(item => visibleAfterClear(historyConversationId,item.createdAt));
        if (!active || conversationIdRef.current !== historyConversationId) return;
        discoverCommunityControls(history);
        const incoming = history.filter((item) => !messageIdsRef.current.has(item.id));
        history.forEach((item) => messageIdsRef.current.add(item.id));
                setMessages((current) => {
          const byId = new Map<string, Message>(current.map((item) => [item.id, item]));

          for (const item of history) {
            const previous = byId.get(item.id);
            const incomingIsUndecryptable =
              isUndecryptablePlaceholder(item.content) ||
              item.content.startsWith('OCE2E1:') ||
              item.content.startsWith('OCMDE1:') ||
              item.content.startsWith('OCMDE2:');

            const previousHasPlaintext = !!previous &&
              previous.text.length > 0 &&
              !isUndecryptablePlaceholder(previous.text) &&
              !previous.text.startsWith('OCE2E1:') &&
              !previous.text.startsWith('OCMDE1:') &&
              !previous.text.startsWith('OCMDE2:');

            // Never downgrade plaintext that is already on screen to the decrypt
            // placeholder. A placeholder only means THIS revision could not be
            // opened here (an edit or attachment-marker wrap for another device,
            // a spent ratchet key, a transient sync error) — the old text is
            // still the best correct content, and a later refresh restores the
            // edited revision once it decrypts.
            const preservePlaintext = previousHasPlaintext &&
              incomingIsUndecryptable &&
              !item.deletedAt;

            byId.set(item.id, {
              id: item.id,
              forwarded:item.forwarded??previous?.forwarded,messageLifecycle:item.messageLifecycle??previous?.messageLifecycle,text: item.messageLifecycle||previous?.messageLifecycle?'[Protected message]':preservePlaintext ? previous!.text : item.content,
              time: formatMessageTime(item.createdAt),
              mine: item.senderId === authUser.id,
              createdAt: item.createdAt,
              editedAt: item.editedAt,
              deletedAt: item.deletedAt,
              replyToMessageId: item.replyToMessageId,
              replyToAuthor: item.replyToAuthor,
              replyToContent: item.replyToContent,
              reactions: item.reactions ?? previous?.reactions ?? [],
              receipts: item.receipts ?? previous?.receipts ?? [],
            });
          }

          return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        });
        await Promise.all(incoming.filter((item) => item.content.startsWith('📎 ')).map((item) => loadAttachmentsForMessage(item.id)));
      } catch (error) {
        if (active) setMessagesError(String(error));
      }
    };

  const loadOlderHistory = async () => {
    if (historyLoading || !conversationId) return;
    const oldest = messagesRef.current.filter((item) => !item.pending).reduce<string | null>((min, item) => min === null || item.createdAt < min ? item.createdAt : min, null);
    if (!oldest) { setHasMoreHistory(false); return; }
    setHistoryLoading(true);
    try {
      const older = (await invoke<ApiMessage[]>('messages_history', { before: oldest, conversationId })).filter(item => visibleAfterClear(conversationId,item.createdAt));
      discoverCommunityControls(older);
      if(conversationIdRef.current!==conversationId)return;
      if (!older.length) { setHasMoreHistory(false); return; }
      const mapped = older.filter((item) => !messageIdsRef.current.has(item.id)).map((item) => ({
        id: item.id, forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,text:item.messageLifecycle?'[Protected message]':item.content, time: formatMessageTime(item.createdAt),
        mine: item.senderId === authUser.id, createdAt: item.createdAt,
        editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId,
        replyToAuthor: item.replyToAuthor, replyToContent: item.replyToContent, reactions: item.reactions ?? [], receipts: item.receipts ?? [],
      }));
      mapped.forEach((item) => messageIdsRef.current.add(item.id));
      if (mapped.length) setMessages((current) => [...mapped, ...current].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      setHasMoreHistory(older.length >= 50);
    } catch (error) {
      setMessagesError(String(error));
    } finally {
      setHistoryLoading(false);
    }
  };

  loadOlderHistoryRef.current = () => { void loadOlderHistory(); };

  const refreshPresence = async () => {
      const request=++presenceRefreshSeq.current,before=presenceClockRef.current,owner=authUser.id,epoch=authEpochRef.current;
      try {
        const snapshot = await invoke<PresenceSnapshot[]>('presence_list');
        if (!active||authUserIdRef.current!==owner||authEpochRef.current!==epoch||request!==presenceRefreshSeq.current) return;
        for (const item of snapshot) {
          // A delayed reconciliation must not override a newer per-user event.
          if((presenceRevisionsRef.current.get(item.userId)??0)>before)continue;
          acceptPresence(item);
        }
      } catch (error) {
        if (active) console.warn('Presence reconciliation failed:', error);
      }
    };

    const setup = async () => {
      unlistenMessage = await listen<MessageCreatedEvent>('message-created', (event) => {
        const payload = event.payload;
        if (!active) return;
        if(payload.message&&(validControl(payload.message.communityControl)||payload.message.editedAt||payload.message.deletedAt))void reloadCommunityControls();
        const belongsToCurrent = !payload.conversationId || payload.conversationId === conversationIdRef.current;
        // Keep the inbox preview and ordering in sync for every conversation,
        // including the ones that are not open right now.
        if (payload.message?.id && payload.conversationId) {
          const known = !!conversationsRef.current?.some((item) => item.conversationId === payload.conversationId);
          if (known) setConversations((current) => current ? current.map((item) => item.conversationId === payload.conversationId ? { ...item, lastMessage: payload.message, updatedAt: payload.message.createdAt } : item) : current);
          else if (payload.event === 'message.created') void loadConversationsRef.current();
        }
        if (payload.event === 'message.updated' || payload.event === 'message.deleted') {
          if (!belongsToCurrent) return;
          setMessages((current) => current.map((item) => {
            if (item.id !== payload.message.id) return item;
            const incomingText = payload.message.content;
            // An edit/update that arrives as a placeholder (it could not be decrypted
            // on this device for this revision) must not replace plaintext already shown
            // for the same revision, e.g. when the previous view came from the vault.
            const keepPlaintext = isUndecryptablePlaceholder(incomingText)
              && !isUndecryptablePlaceholder(item.text)
              && !payload.message.deletedAt;
            return { ...item, messageLifecycle:payload.message.messageLifecycle??item.messageLifecycle,text:payload.message.messageLifecycle||item.messageLifecycle?'[Protected message]':keepPlaintext ? item.text : incomingText, forwarded:keepPlaintext?item.forwarded:payload.message.forwarded, editedAt: payload.message.editedAt, deletedAt: payload.message.deletedAt, replyToMessageId: payload.message.replyToMessageId ?? item.replyToMessageId, replyToAuthor: payload.message.replyToAuthor ?? item.replyToAuthor, replyToContent: payload.message.replyToContent ?? item.replyToContent };
          }));
          if (payload.event === 'message.deleted') setGallery(null);
          if (payload.event === 'message.deleted') setAttachmentsByMessage((current) => { const next = { ...current }; delete next[payload.message.id]; return next; });
          // Attachment messages start as the plain "📎 name" row and are finalized by an
          // E2EE metadata edit (OCATT1 marker with the file key). That edit arrives as
          // message.updated, so refresh the attachment list and previews here; without
          // this a sibling device that received only the update never fetched the key.
          if (!payload.message.messageLifecycle&&payload.event === 'message.updated' && payload.message.content.startsWith('📎 ') && !payload.message.deletedAt) void loadAttachmentsForMessage(payload.message.id);
          return;
        }
        if (payload.event !== 'message.created' || messageIdsRef.current.has(payload.message.id) || !visibleAfterClear(payload.conversationId,payload.message.createdAt)) return;

        messageIdsRef.current.add(payload.message.id);
        const currentPeer = peerRef.current;
        const focusedNow = document.visibilityState === 'visible' && document.hasFocus();
        const chatSurfaceActive = activeViewRef.current === 'chat' && (!isAndroidRuntime || androidScreenRef.current === 'chat');
        const callForCurrent = belongsToCurrent && callStatusRef.current !== 'idle';
        const callChatClosed = callForCurrent && !callChatOpenRef.current;
        const activeDialog = belongsToCurrent && focusedNow && chatSurfaceActive && (!callForCurrent || callChatOpenRef.current);
        const serverSuppressed = payload.notify === false;
        const shouldNotify = payload.message.senderId !== authUser.id
          && !serverSuppressed && !activeDialog && !callChatClosed
          && notificationPrefsRef.current.notifyMessages
          && notificationPrefsRef.current.presence !== 'busy';
        if (belongsToCurrent && payload.message.senderId !== authUser.id && callChatClosed) {
          setCallChatUnread((count) => Math.min(999, count + 1));
        }
        if (shouldNotify) {
          const senderName = belongsToCurrent ? (currentPeer?.displayName || currentPeer?.username || t('toast.newMessage')) : t('toast.newMessage');
          const preview = payload.message.messageLifecycle?'[Protected message]':validControl(payload.message.communityControl)?communityControlLabel(payload.message.communityControl.kind,getLocale()):payload.message.content.startsWith('📎 ') ? t('inbox.attachSent') : e2eeDisplayText(payload.message.content);
          const previewLabel:InboxNotification['previewLabel']=payload.message.messageLifecycle?{key:'chat.protectedMessage'}:validControl(payload.message.communityControl)?{key:('community.control.'+payload.message.communityControl.kind) as MessageKey}:payload.message.content.startsWith('📎 ')?{key:'inbox.attachSent'}:undefined;
          setNotifications((current) => [{
            id: payload.message.id,
            conversationId: payload.conversationId || conversationIdRef.current || '',
            senderName,
            senderNameKey:!belongsToCurrent||!(currentPeer?.displayName||currentPeer?.username)?'toast.newMessage' as const:undefined,
            preview: preview.slice(0, 120),previewLabel,
            createdAt: payload.message.createdAt,
            read: false,
          }, ...current].slice(0, 30));
          announce(t('inbox.newMessage', { name: senderName }));
        }
        if (!belongsToCurrent) return;
        // A pending outbox row has already animated when it was first sent.
        const pendingAck = !payload.message.messageLifecycle&&payload.message.senderId === authUser.id && outboxRef.current.some(entry => entry.conversationId === conversationIdRef.current && entry.content === payload.message.content && (entry.replyToMessageId ?? null) === (payload.message.replyToMessageId ?? null));
        if (!pendingAck) arrivalMotion.mark(payload.message.id, conversationIdRef.current);
        setMessages((current) => current.some(item=>item.id===payload.message.id)?current:[...current, {
          id: payload.message.id,
          forwarded:payload.message.forwarded,messageLifecycle:payload.message.messageLifecycle,text:payload.message.messageLifecycle?'[Protected message]':payload.message.content,
          time: formatMessageTime(payload.message.createdAt),
          mine: payload.message.senderId === authUser.id,
          createdAt: payload.message.createdAt, editedAt: payload.message.editedAt, deletedAt: payload.message.deletedAt, replyToMessageId: payload.message.replyToMessageId, replyToAuthor: payload.message.replyToAuthor, replyToContent: payload.message.replyToContent, reactions: payload.message.reactions ?? [], receipts: payload.message.receipts ?? [],
        }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
        if (payload.message.senderId !== authUser.id) {
          if (!serverSuppressed && !activeDialog && !callChatClosed) playSound(focusedNow ? 'messageIncoming' : 'notification');
          void invoke('messages_mark_delivered_batch', { messageIds: [payload.message.id] }).then(() => {
            if (activeDialog) {
              return invoke('messages_mark_read_batch', { messageIds: [payload.message.id] }).then(() => { readReportedRef.current.add(payload.message.id); });
            }
            return undefined;
          }).catch(() => {});
        }
        if (!payload.message.messageLifecycle&&payload.message.content.startsWith('📎 ')) void loadAttachmentsForMessage(payload.message.id);
      });

      unlistenMessageActions = await listen<MessageActionEvent>('message-action-event', (event) => {
        if (!active) return;
        const action = event.payload;
        if (action.event === 'message.reaction_added' && action.userId && action.emoji) {
          setMessages((current) => current.map((item) => item.id === action.messageId
            ? { ...item, reactions: [...item.reactions.filter((reaction) => !(reaction.userId === action.userId && reaction.emoji === action.emoji)), { userId: action.userId!, emoji: action.emoji!, createdAt: action.createdAt || new Date().toISOString() }] }
            : item));
        } else if (action.event === 'message.reaction_removed' && action.userId && action.emoji) {
          setMessages((current) => current.map((item) => item.id === action.messageId
            ? { ...item, reactions: item.reactions.filter((reaction) => !(reaction.userId === action.userId && reaction.emoji === action.emoji)) }
            : item));
        } else if (action.event === 'message.receipt_updated' && action.recipientId) {
          setMessages((current) => current.map((item) => item.id === action.messageId
            ? { ...item, receipts: [...item.receipts.filter((receipt) => receipt.recipientId !== action.recipientId), { recipientId: action.recipientId!, deliveredAt: action.deliveredAt, readAt: action.readAt }] }
            : item));
          if (action.recipientId === authUser.id && action.readAt && action.conversationId) {
            setNotifications((current) => current.filter((item) => item.conversationId !== action.conversationId));
            (window as unknown as { OpenCordPush?: { clearConversationNotifications?: (id: string) => void } }).OpenCordPush?.clearConversationNotifications?.(action.conversationId);
          }
        }
      });

      unlistenPresence = await listen<PresenceUpdatedEvent>('presence-updated', (event) => {
        if (!active||authUserIdRef.current!==authUser.id) return;
        acceptPresence(event.payload);
      });

      unlistenFriends = await listen<{ kind: string; fromUserId: string }>('friends-changed', (event) => {
        if (!active) return;
        void loadFriendsRef.current();
        void loadConversationsRef.current();
        if (event.payload.kind === 'request' && event.payload.fromUserId !== authUser.id) { announce(t('friends.incomingToast')); addActivity({id:'friend-'+event.payload.fromUserId,kind:'friend',conversationId:'',senderName:t('friends.title'),senderNameKey:'friends.title',preview:t('friends.incomingToast'),previewLabel:{key:'friends.incomingToast'},createdAt:new Date().toISOString(),read:false}); }
      });

      unlistenPreferences = await listen<{event:string;recipientId:string;conversationId:string}>('conversation-preferences', ({payload})=>{
        if(!active||authUserIdRef.current!==authUser.id||payload?.event!=='conversation.preferences'||payload.recipientId!==authUser.id||!/^[a-zA-Z0-9_-]{1,128}$/.test(payload.conversationId??''))return;
        const id=payload.conversationId,epoch=preferenceEpoch.current;
        // Never apply arbitrary WebSocket cutoff values directly. Fetch the
        // authenticated account's exact conversation; native code verifies
        // membership and reconciles the encrypted local cache.
        void invoke<ConversationPreferences>('conversation_preferences',{conversationId:id}).then(value=>{
          if(!active||authUserIdRef.current!==authUser.id||epoch!==preferenceEpoch.current||preferenceBusy.current)return;
          rememberPreferences(id,value);
          void loadConversationsRef.current();
        }).catch(()=>{});
      });
      if(!active){unlistenPreferences?.();return;}

      unlistenStatus = await listen<string>('ws-status', (event) => {
        if (!active) return;
        const connected = event.payload === 'connected';
        setWsConnected(connected);
        if (connected) { void refreshHistory(); void refreshPresence(); void loadConversationsRef.current(); reconcileActionsRef.current(); }
      });

      if (active) {
        try {
          await invoke('ws_start');
        } catch (error) {
          setMessagesError(String(error));
        }
      }
    };

    void setup();

    return () => {
      active = false;
      unlistenMessage?.();
      unlistenStatus?.();
      unlistenPresence?.();
      unlistenMessageActions?.();
      unlistenFriends?.();
      unlistenPreferences?.();
      void invoke('ws_stop').catch(() => {});
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (messagesLoading || !messages.length || callChatOpen) return;
    const contextKey = String(conversationId) + '|' + (peer?.id ?? '');
    const contextChanged = scrollContextRef.current !== contextKey;
    const grew = messages.length !== scrollCountRef.current;
    scrollContextRef.current = contextKey;
    scrollCountRef.current = messages.length;
    if (!contextChanged && grew && !nearBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'auto' }); });
    return () => window.cancelAnimationFrame(frame);
  }, [messagesLoading, messages.length, conversationId, peer?.id, callChatOpen]);

  useEffect(() => {
    revalidateAuthSession(messagesError);
  }, [messagesError]);

  // A message is "read" only while the window is visible and focused. Pending
  // incoming messages are acknowledged when the user returns to the window.
  useEffect(() => {
    if (!authUser) return;
    const flushRead = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const unreadIds = messages.filter((message) => !message.mine && !message.deletedAt && !readReportedRef.current.has(message.id)).map((message) => message.id);
      if (!unreadIds.length) return;
      unreadIds.forEach((id) => readReportedRef.current.add(id));
      void invoke('messages_mark_read_batch', { messageIds: unreadIds }).catch(() => { unreadIds.forEach((id) => readReportedRef.current.delete(id)); });
    };
    window.addEventListener('focus', flushRead);
    document.addEventListener('visibilitychange', flushRead);
    return () => {
      window.removeEventListener('focus', flushRead);
      document.removeEventListener('visibilitychange', flushRead);
    };
  }, [messages, authUser?.id]);

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (authBusyRef.current || Date.now() < authRetryAt) return;
    if (authMode === 'register' && (!/^[a-z][a-z0-9._-]{2,31}$/.test(username) || !/^[\x20-\x7e]{12,128}$/.test(password))) { setAuthError(t('auth.registerInvalid')); return; }
    if (authMode === 'register' && !displayNameDraft.trim()) { setAuthError(t('auth.displayNameRequired')); return; }
    if (authMode === 'recover' && (!recoveryCode.trim() || password.length < 12)) { setAuthError(t('auth.recoverRequirements')); return; }
    authBusyRef.current=true;const operation=++authOperationRef.current;
    setAuthBusy(true);
    setAuthError('');
    try {
      if (authMode === 'recover') {
        await invoke('auth_recover', { username, code: recoveryCode, newPassword: password });
        if(authOperationRef.current!==operation)return;
        setAuthMode('login'); setRecoveryCode(''); setPassword(''); setAuthError(t('auth.recoverDone'));
        return;
      }
      const user = authMode === 'register'
        ? await invoke<AuthUser>('auth_register', { username, password, displayName: displayNameDraft.trim() })
        : await invoke<AuthUser>('auth_login', { username, password });
      if(authOperationRef.current!==operation)return;
      setAuthUser(user); setPresence(user.status === 'dnd' ? 'busy' : user.status === 'offline' ? 'offline' : 'online');
      setPassword(''); setDisplayNameDraft('');setDeviceRecoveryNotice('');setRecoveryLoginLocked(false);setRecoveryCancelConfirm(false);
    } catch (error) {
      if(authOperationRef.current!==operation)return;
      const marker = /^OPENCORD_RATE_LIMIT:(\d+)$/.exec(String(error));
      if (marker) { const seconds = Number(marker[1]); setAuthRetryAt(Date.now() + seconds * 1000); setAuthRetrySeconds(seconds); setAuthError(''); }
      else setAuthError(String(error));
    } finally { if(authOperationRef.current===operation){authBusyRef.current=false;setAuthBusy(false);} }
  };
  const cancelPreparedRecovery=async()=>{
    if(!recoveryLoginLocked||!recoveryCancelConfirm||authBusyRef.current)return;
    authBusyRef.current=true;const operation=++authOperationRef.current;setAuthBusy(true);setAuthError('');
    try{const restored=await invoke<boolean>('device_recovery_cancel',{confirm:true});if(authOperationRef.current!==operation)return;if(restored!==true)throw Error(t('deviceRecovery.cancelFailed'));setRecoveryLoginLocked(false);setRecoveryCancelConfirm(false);setDeviceRecoveryNotice(t('deviceRecovery.cancelDone'));setPassword('');}catch(error){if(authOperationRef.current===operation)setAuthError(String(error));}finally{if(authOperationRef.current===operation){authBusyRef.current=false;setAuthBusy(false);}}
  };
  const signOut = async () => {
    if(authBusyRef.current)return;authBusyRef.current=true;const operation=++authOperationRef.current;
    void voiceCall.end();
    setAuthBusy(true);
    setAuthError('');
    try {
      if(authUser&&outboxLoadedRef.current)await invoke('local_outbox_save',{entries:outboxRef.current,ownerId:authUser.id});
      await invoke('auth_logout');
      if(authOperationRef.current!==operation)return;
      setAuthUser(null);
      setPassword('');
      setClipboardImage(null);
      setEmojiPickerOpen(false);
    } catch (error) {
      if(authOperationRef.current===operation)setAuthError(String(error));
    } finally {
      if(authOperationRef.current===operation){authBusyRef.current=false;setAuthBusy(false);}
    }
  };

  const scheduleScope = `${authUser?.id ?? ''}:${authEpochRef.current}:${authOperationRef.current}`;
  const [scheduleEditor,setScheduleEditor]=useState<{target:ScheduledTarget;label:string;initialText:string;editing?:ScheduledMessage;scope:string;onSaved?:()=>void}|null>(null);
  const [communityScheduleEndpoint,setCommunityScheduleEndpoint]=useState<CommunityScheduleEndpoint|null>(null);
  useEffect(()=>{setScheduleEditor(null);setCommunityScheduleEndpoint(null);},[scheduleScope]);
  const scheduled=useScheduledMessages({accountId:authBusy||deviceRecoveryTarget?null:authUser?.id??null,scopeKey:scheduleScope,directOnline:!authBusy&&!deviceRecoveryTarget&&wsConnected,
    communityRoomId:communityScheduleEndpoint?.roomId??null,
    dispatchDirect:async row=>{
      if(row.target.kind!=='direct'||!row.occurrence||!authUser||!wsConnectedRef.current||authBusyRef.current||deviceRecoveryTarget)throw Error('Schedule unavailable');
      const account=authUser.id,epoch=authEpochRef.current,operation=authOperationRef.current,targetId=row.target.conversationId;
      if(authUserIdRef.current!==account)throw Error('Account changed');
      const sent=await invoke<ApiMessage>('messages_send',{conversationId:targetId,content:row.text,replyToMessageId:null,clientId:row.occurrence.clientId,ownerId:account});
      if(authUserIdRef.current!==account||authEpochRef.current!==epoch||authOperationRef.current!==operation||authBusyRef.current)throw Error('Account changed');
      const alreadyArrived=messageIdsRef.current.has(sent.id);messageIdsRef.current.add(sent.id);
      if(conversationIdRef.current===targetId){if(!alreadyArrived)arrivalMotion.mark(sent.id,targetId);setMessages(items=>items.some(item=>item.id===sent.id)?items:[...items,{id:sent.id,forwarded:sent.forwarded,messageLifecycle:sent.messageLifecycle,text:sent.messageLifecycle?'[Protected message]':sent.content,time:formatMessageTime(sent.createdAt),mine:true,createdAt:sent.createdAt,editedAt:sent.editedAt,deletedAt:sent.deletedAt,replyToMessageId:sent.replyToMessageId,replyToAuthor:sent.replyToAuthor,replyToContent:sent.replyToContent,reactions:sent.reactions??[],receipts:sent.receipts??[]}].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)));}
      void loadConversationsRef.current();
    },dispatchCommunity:async row=>{
      if(authBusyRef.current||deviceRecoveryTarget||row.target.kind!=='community'||!row.occurrence||!communityScheduleEndpoint||row.target.roomId!==communityScheduleEndpoint.roomId)throw Error('Community unavailable');
      await communityScheduleEndpoint.send(row.text,row.occurrence.clientId,row.occurrence.dueAt);
    }});
  useEffect(()=>{setSelectedIds(null);setForwardJob(null);},[conversationId,authUser?.id,activeView]);
  useEffect(()=>{pendingForwardScope.current=null;setPendingAttachmentForward(null);setDiscardPendingForward(false);if(!authUser?.id)return;const owner=authUser.id,epoch=authEpochRef.current;void invoke<{clientId:string;conversationId:string;sourceMessageId:string;filename:string}|null>("attachments_forward_pending",{ownerId:owner}).then(value=>{if(authUserIdRef.current===owner&&authEpochRef.current===epoch){pendingForwardScope.current={owner,epoch};setPendingAttachmentForward(value);}}).catch(()=>{});},[authUser?.id]);
  const messageMutations=useRef(new MessageMutationGate()).current;
  const mutationSurface=JSON.stringify([activeView,isAndroidRuntime?androidSurface:'desktop',callChatVisible]);
  const mutationSurfaceRef=useRef({value:mutationSurface,generation:0});
  if(mutationSurfaceRef.current.value!==mutationSurface)mutationSurfaceRef.current={value:mutationSurface,generation:mutationSurfaceRef.current.generation+1};

  if (authLoading) return <main className="auth-screen" onContextMenu={(event) => event.preventDefault()}><WindowChrome /><div className="auth-card"><div className="auth-brand"><img className="oc-logo-img" src="/opencord-icon.png" alt="OpenCord" /></div><span className="auth-eyebrow">{t('auth.eyebrowLoading')}</span><h1>OpenCord<span>.</span></h1><p>{t('auth.checking')}</p><div className="auth-loader" /></div></main>;
  if (!authUser) return <main className="auth-screen" onContextMenu={(event) => event.preventDefault()}><WindowChrome /><form className="auth-card" aria-busy={authBusy} onSubmit={submitLogin}>
    <div className="auth-brand"><img className="oc-logo-img" src="/opencord-icon.png" alt="OpenCord" /></div><span className="auth-eyebrow">{t('auth.eyebrow')}</span>
    <h1>{t(('auth.heading.' + authMode + '.lead') as MessageKey)} <em>{t(('auth.heading.' + authMode + '.em') as MessageKey)}</em></h1><p>{t(authMode === 'recover' ? 'auth.recoverSubtitle' : authMode === 'register' ? 'auth.registerSubtitle' : 'auth.subtitle')}</p>
    {authMode === 'register' && <label className="auth-field"><span>{t('auth.label.displayName')}</span><input value={displayNameDraft} onChange={(event) => setDisplayNameDraft(event.target.value)} placeholder={t('auth.displayNamePlaceholder')} required maxLength={64} /></label>}<label className="auth-field"><span>{t('auth.label.username')}</span><input autoComplete="username" readOnly={recoveryLoginLocked} autoCapitalize={authMode === 'register' ? 'none' : undefined} value={username} onChange={(event) => setUsername(authMode === 'register' ? event.target.value.toLowerCase() : event.target.value)} placeholder={t('auth.usernamePlaceholder')} required maxLength={authMode === 'register' ? 32 : 64} /></label>
    {authMode === 'recover' && <label className="auth-field"><span>{t('auth.label.recoveryCode')}</span><input value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value)} placeholder={t('auth.recoveryCodePlaceholder')} required maxLength={32} /></label>}<label className="auth-field"><span>{t('auth.label.password')}</span><input type="password" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t(authMode === 'login' ? 'auth.passwordPlaceholder' : 'auth.passwordNewPlaceholder')} required /></label>
    {authMode === 'register' && <aside className="auth-requirements" aria-label={t('auth.requirementsTitle')}><strong>{t('auth.requirementsTitle')}</strong><ul><li>{t('auth.usernameRequirements')}</li><li>{t('auth.passwordRequirements')}</li></ul></aside>}
    {authRetrySeconds > 0 && <div className="auth-error" role="status">{t('auth.retryAfter', { seconds: authRetrySeconds })}</div>}
    {authError && <div className="auth-error" role="alert">{localizeError(authError)}</div>}
    {deviceRecoveryNotice&&<div className="auth-recovery-notice" role="status">{deviceRecoveryNotice}</div>}
    {recoveryLoginLocked&&<div className="auth-recovery-actions">{recoveryCancelConfirm?<><p role="note">{t('deviceRecovery.cancelWarning')}</p><button type="button" className="oc-btn oc-btn--danger" disabled={authBusy} onClick={()=>void cancelPreparedRecovery()}>{t('deviceRecovery.cancelConfirm')}</button><button type="button" className="oc-btn" disabled={authBusy} onClick={()=>setRecoveryCancelConfirm(false)}>{t('common.cancel')}</button></>:<button type="button" className="auth-switch" disabled={authBusy} onClick={()=>setRecoveryCancelConfirm(true)}>{t('deviceRecovery.cancelAction')}</button>}</div>}
    <button className="auth-submit" type="submit" disabled={authBusy || authRetrySeconds > 0 || !username.trim() || !password}>{authBusy ? t(authMode === 'recover' ? 'auth.recovering' : authMode === 'register' ? 'auth.registering' : 'auth.signingIn') : t(authMode === 'recover' ? 'auth.recover' : authMode === 'register' ? 'auth.register' : 'auth.signIn')} <LockKeyhole size={15} /></button>
    {authMode === 'login' && <button type="button" className="auth-switch" disabled={authBusy||recoveryLoginLocked} onClick={() => { setAuthMode('recover'); setAuthError(''); }}>{t('auth.forgotPassword')}</button>}<button type="button" className="auth-switch" disabled={authBusy||recoveryLoginLocked} onClick={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError(''); }}>{t(authMode === 'login' ? 'auth.haveNoAccount' : 'auth.haveAccount')}</button><LanguageSwitch /><div className="auth-foot"><ShieldCheck size={13} /> {t('auth.footer')}</div>
  </form></main>;

  const announce = (text: string) => { const localized = localizeCallError(text); setNotice(localized); window.setTimeout(() => setNotice(''), 2200); revalidateAuthSession(text); };
  const changePresence = async (value: string) => {
    const serverStatus = value === 'busy' ? 'dnd' : value === 'offline' ? 'offline' : 'online';
    try { await invoke('presence_set', { status: serverStatus });
      setPresence(value); localStorage.setItem('opencord-presence', value);
      if (authUser) setAuthUser({ ...authUser, status: serverStatus });
      announce(t('toast.statusSynced', { status: t(value === 'online' ? 'presence.online' : value === 'busy' ? 'presence.busy' : 'presence.invisible') }));
    } catch (error) { announce(t('toast.statusFailed', { error: String(error) })); }
  };
  const updateNotification = (key: 'messages' | 'calls' | 'sounds', value: boolean) => {
    if (key === 'messages') { setNotifyMessages(value); localStorage.setItem('opencord-notify-messages', String(value)); }
    if (key === 'calls') { setNotifyCalls(value); localStorage.setItem('opencord-notify-calls', String(value)); }
    if (key === 'sounds') { setNotifySounds(value); localStorage.setItem('opencord-notify-sounds', String(value)); }
  };
  const flushOutbox = async () => {
    if (!authUser || !wsConnectedRef.current || outboxBusyRef.current || outboxRef.current.length === 0) return;
    const account=authUser.id,epoch=authEpochRef.current;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch;
    outboxBusyRef.current = true;
    try {
      for (const entry of [...outboxRef.current]) {
        if(!current())return;
        try {
          const sent = await invoke<ApiMessage>('messages_send', { conversationId: entry.conversationId, content: entry.content, replyToMessageId: entry.replyToMessageId ?? null, clientId: entry.clientId, ownerId:account });
          if(!current())return;
          messageIdsRef.current.delete(entry.clientId);
          messageIdsRef.current.add(sent.id);
          if(conversationIdRef.current===entry.conversationId)setMessages((current) => {
            const withoutPending = current.filter((item) => item.id !== entry.clientId);
            if (withoutPending.some((item) => item.id === sent.id)) return withoutPending;
            return [...withoutPending, { id: sent.id, forwarded:sent.forwarded,messageLifecycle:sent.messageLifecycle,text:sent.messageLifecycle?'[Protected message]':sent.content, time: formatMessageTime(sent.createdAt), mine: true, createdAt: sent.createdAt, editedAt: sent.editedAt, deletedAt: sent.deletedAt, replyToMessageId: sent.replyToMessageId, replyToAuthor: sent.replyToAuthor ?? entry.replyToAuthor ?? null, replyToContent: sent.replyToContent ?? entry.replyToContent ?? null, reactions: sent.reactions ?? [], receipts: sent.receipts ?? [] }].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          });
          const remaining = outboxRef.current.filter((item) => item.clientId !== entry.clientId);
          outboxRef.current = remaining;
          setOutbox(remaining);
        } catch (error) {
          if(current()&&!isOfflineError(error)) setMessagesError(String(error));
          break;
        }
      }
    } finally { outboxBusyRef.current = false; }
  };
  flushOutboxRef.current = () => { void flushOutbox(); };
  const reconcileMessageActions = async () => {
    // Message actions (reactions/receipts) arrive embedded in messages_direct / messages_history.
  };
  reconcileActionsRef.current = () => { void reconcileMessageActions(); };
  const notifyRemoteThrottled = (key: 'remote.dropFeedback' | 'call.err.shareEnded' | 'call.err.remoteExpired' | 'call.err.remoteSignature' | 'call.err.signalRateLimited' | 'remote.captureRestricted') => {
    const now = Date.now();
    if (now - remoteNoticeAtRef.current < 4000) return;
    remoteNoticeAtRef.current = now;
    announce(t(key));
  };
  const logRemoteEvent = (event: string, permissions?: RemotePermissions | null) => {
    void invoke('remote_control_log', { event, peerId: activeCallRef.current.peerId || '', permissions: permissions ? REMOTE_PERMISSIONS.filter((key) => permissions[key]) : [] }).catch(() => {});
  };
  // Transport result for one remote-control signal. Remote input is sent as a
  // stream of separate signed HTTP requests, so the server's rate limiter can
  // temporarily answer 429 while a pointer is moving. That is a transient
  // condition: the session must survive it and retry the same sequence number,
  // otherwise remote control "drops out" after a few seconds of heavy use.
  type RemoteSignalResult = { ok: boolean; rateLimited: boolean; message: string };
  const sendRemoteSignalDetailed = async (signalType: string, remotePayload: Record<string, unknown>): Promise<RemoteSignalResult> => {
    const callConversationId = voiceCall.call.conversationId || conversationId;
    const callPeerId = voiceCall.call.peerId || peer?.id;
    if (!voiceCall.call.callId || !callPeerId || !callConversationId || !authUser) return { ok: false, rateLimited: false, message: 'call.err.remoteNotActive' };
    try {
      if (signalType.startsWith('remote_')) {
        const body = JSON.stringify({...remoteSessionGate.current.payload(voiceCall.call.callId),...remotePayload});
        const canonical = `opencord-remote-v1|${voiceCall.call.callId}|${callConversationId}|${authUser.id}|${signalType}|${body}`;
        const signature = await invoke<string>('remote_sign_signal', { payload: canonical });
        await invoke('call_signal', { callId: voiceCall.call.callId, conversationId: callConversationId, targetUserId: callPeerId, signalType, payload: { body, signature } });
      } else {
        await invoke('call_signal', { callId: voiceCall.call.callId, conversationId: callConversationId, targetUserId: callPeerId, signalType, payload: remotePayload });
      }
      return { ok: true, rateLimited: false, message: '' };
    } catch (error) {
      const text = String(error);
      const rateLimited = text.includes('Слишком много') || text.includes('Too many requests') || text.includes('HTTP 429');
      return { ok: false, rateLimited, message: text };
    }
  };
  const sendRemoteSignal = async (signalType: string, remotePayload: Record<string, unknown>): Promise<boolean> => {
    const result = await sendRemoteSignalDetailed(signalType, remotePayload);
    if (!result.ok) {
      if (result.rateLimited) notifyRemoteThrottled('call.err.signalRateLimited');
      else if (result.message !== 'call.err.remoteNotActive') announce(localizeCallError(result.message));
    }
    return result.ok;
  };
  sendRemoteSignalRef.current = sendRemoteSignal;
  const remoteScreenActive = remoteScreenSharing && voiceCall.remoteHasVideo;
  const requestRemoteControl = async () => {
    if (voiceCall.call.status !== 'connected' || remotePhase !== 'idle' || !voiceCall.call.callId || !remoteScreenActive) return;
    const permissions: RemotePermissions = { view: true, mouse: true, keyboard: true, files: true };
    if(!remoteSessionGate.current.begin(voiceCall.call.callId)){announce(t('call.err.remoteUnavailable'));return;}
    try {
      remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0;
      remotePhaseRef.current = 'requesting'; setRemotePhase('requesting');
      if (!(await sendRemoteSignal('remote_request', { permissions }))) { remoteSessionGate.current.clear(voiceCall.call.callId);remotePhaseRef.current = 'idle'; setRemotePhase('idle'); return; }
      logRemoteEvent('request', permissions);
    } catch (error) { announce(localizeError(String(error))); }
  };
  const grantRemoteControl = async () => {
    if (!remoteIncoming || !localShareRef.current || activeCallRef.current.status !== 'connected' || !REMOTE_PERMISSIONS.some((key) => remoteSelection[key])) return;
    const epoch=remoteInputEpochRef.current;const callId=voiceCall.call.callId;const generation=remoteNativeGeneration.current;const pending=remoteIncomingRef.current;const stillValid=()=>epoch===remoteInputEpochRef.current&&activeCallRef.current.callId===callId&&localShareRef.current&&remoteIncomingRef.current===pending&&remoteSessionGate.current.has(callId);
    try {
      const fullMonitorVerified=fullMonitorRef.current();
      if((remoteSelection.mouse||remoteSelection.keyboard)&&!fullMonitorVerified){await stopRemoteControl();announce(t('remote.captureRestricted'));return;}
      await invoke('remote_input_grant', { callId, permissions: remoteSelection, fullMonitorVerified,generation });
      if(!stillValid()){await invoke('remote_input_stop',{callId,generation}).catch(()=>{});return;}
      // The local native grant has completed. Arm the owner before sending
      // consent: a fast controller can receive the relay before HTTP returns.
      remoteIncomingRef.current=null;remotePhaseRef.current='active-owner';setRemotePhase('active-owner');setRemoteGranted(remoteSelection);setRemoteIncoming(null);
      if(!await sendRemoteSignal('remote_consent',{accepted:true,permissions:remoteSelection,unicodeKeyboard:remoteSelection.keyboard})){if(epoch===remoteInputEpochRef.current)void remoteStopRef.current();return;}
      if(epoch!==remoteInputEpochRef.current||!remoteSessionGate.current.has(callId))return;
      announce(t('call.remoteActiveHint'));
      logRemoteEvent('consent_granted', remoteSelection);
    } catch (error) { announce(localizeError(String(error))); }
  };
  const denyRemoteControl = async () => {
    if (!remoteIncomingRef.current) return;
    const callId=voiceCall.call.callId;const session=remoteSessionGate.current.payload(callId);const generation=remoteNativeGeneration.current;remoteNativeGeneration.current=undefined;remoteSessionGate.current.clear(callId);remoteInputEpochRef.current++;remoteInputQueueRef.current=[];remoteSeqRef.current=0;remoteIncomingRef.current=null; setRemoteIncoming(null);
    try { await invoke('remote_input_deny', { callId,generation }); } catch { /* session may already be gone */ }
    await sendRemoteSignal('remote_consent', { ...session, accepted: false, permissions: { view: false, mouse: false, keyboard: false, files: false } });
    logRemoteEvent('consent_denied', null);
  };
  const stopRemoteControl = async () => {
    const callId=activeCallRef.current.callId;const generation=remoteNativeGeneration.current;remoteNativeGeneration.current=undefined;const session=remoteSessionGate.current.payload(callId);const wasActive = remotePhaseRef.current !== 'idle' || remoteIncomingRef.current || remoteSessionGate.current.has(callId);
    remoteSessionGate.current.clear(callId);remotePhaseRef.current = 'idle'; remoteIncomingRef.current = null;
    remoteInputEpochRef.current += 1; remoteInputQueueRef.current = []; remoteSeqRef.current = 0;
    setRemotePhase('idle'); setRemoteGranted(null); setRemoteIncoming(null);
    try { await invoke('remote_input_stop', { callId,generation }); } catch { /* no active Tauri session */ }
    if (wasActive) { void sendRemoteSignal('remote_stop', session); logRemoteEvent('stop', remoteGranted); }
  };
  remoteStopRef.current = stopRemoteControl;
  const drainRemoteInputQueue = async (epoch: number): Promise<void> => {
    if (remoteInputBusyRef.current) return;
    remoteInputBusyRef.current = true;
    // Pacing: the server allows 1200 remote_input signals per 10 seconds per
    // sender. Sending pointer moves as fast as the browser produces them
    // (hundreds per second) used to trip the limiter and kill the session.
    // ~80 events/s stays well below the limit and still feels smooth.
    const MIN_SEND_INTERVAL_MS = 16;
    let consecutiveFailures = 0;
    let nextSendAt = 0;
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    try {
      while (remoteInputEpochRef.current === epoch && remotePhaseRef.current === 'active-controller') {
        const queue = remoteInputQueueRef.current;
        if (queue.length === 0) break;
        // While waiting for the limiter window to slide, stale pointer moves
        // collapse into the newest one; clicks and keys keep their order.
        while (queue.length > 1 && queue[0].kind === 'mouseMove' && queue[1].kind === 'mouseMove') queue.shift();
        const wait = nextSendAt - Date.now();
        if (wait > 0) { await sleep(wait); continue; }
        const action = queue[0];
        const seq = remoteSeqRef.current;
        // Peek before consuming: the sequence number is only advanced after the
        // signal actually reached the server, so a retry never leaves a gap.
        const result = await sendRemoteSignalDetailed('remote_input', { seq, action });
        if (remoteInputEpochRef.current !== epoch || remotePhaseRef.current !== 'active-controller') break;
        if (!result.ok) {
          consecutiveFailures += 1;
          if (result.rateLimited) {
            // Transient: the server window is full. Back off and retry the same
            // event with the same seq instead of dropping the remote session.
            nextSendAt = Date.now() + Math.min(2000, 250 * 2 ** Math.min(3, consecutiveFailures - 1));
            continue;
          }
          if (consecutiveFailures >= 6) {
            // The transport is definitively gone: close the session on both
            // sides and tell the user why.
            void sendRemoteSignalDetailed('remote_stop', remoteSessionGate.current.payload(voiceCall.call.callId));
            remoteSessionGate.current.clear(voiceCall.call.callId);remotePhaseRef.current='idle';
            remoteInputEpochRef.current += 1;
            remoteInputQueueRef.current = [];
            remoteSeqRef.current = 0;
            setRemotePhase('idle');
            setRemoteGranted(null);
            setRemoteIncoming(null);
            announce(localizeCallError(result.message || 'call.err.remoteUnavailable'));
            break;
          }
          nextSendAt = Date.now() + Math.min(2000, 250 * consecutiveFailures);
          continue;
        }
        consecutiveFailures = 0;
        queue.shift();
        remoteSeqRef.current = seq + 1;
        nextSendAt = Date.now() + MIN_SEND_INTERVAL_MS;
      }
    } finally {
      remoteInputBusyRef.current = false;
      if (remoteInputQueueRef.current.length > 0 && remotePhaseRef.current === 'active-controller') {
        void drainRemoteInputQueue(remoteInputEpochRef.current);
      }
    }
  };
  const sendRemoteInput = (action: Record<string, unknown>) => {
    if (remotePhaseRef.current !== 'active-controller' || !voiceCall.call.callId || !remoteSessionGate.current.has(voiceCall.call.callId)) return;
    if (!(action.kind === 'key' ? remoteGranted?.keyboard : remoteGranted?.mouse)) return;
    const queue = remoteInputQueueRef.current;
    const last = queue.length - 1;
    // queue[0] may already be in flight (its seq was pinned), so only newer
    // pending moves are coalesced — never the event that is being sent.
    const oldestPending = remoteInputBusyRef.current ? 1 : 0;
    if (action.kind === 'mouseMove' && last >= oldestPending && queue[last].kind === 'mouseMove') queue[last] = action;
    else queue.push(action);
    void drainRemoteInputQueue(remoteInputEpochRef.current);
  };
  const openAudit = async () => {
    setAuditOpen(true); setAuditLoading(true); setAuditError('');
    try { setAuditEntries(await invoke<RemoteAuditEntry[]>('remote_audit_list')); }
    catch (error) { setAuditError(localizeError(String(error))); }
    finally { setAuditLoading(false); }
  };
  const generateRecoveryCodes = async () => {
    setRecoveryBusy(true); setRecoveryError('');
    try { setRecoveryCodes(await invoke<string[]>('recovery_codes_generate')); }
    catch (error) { setRecoveryError(localizeError(String(error))); }
    finally { setRecoveryBusy(false); }
  };
  const changePassword = async () => {
    if (passwordNew.length < 8) { setPasswordError(t('password.tooShort')); return; }
    setPasswordSaving(true); setPasswordError(''); setPasswordDone(false);
    try { await invoke('password_change', { currentPassword: passwordCurrent, newPassword: passwordNew }); setPasswordCurrent(''); setPasswordNew(''); setPasswordDone(true); }
    catch (error) { setPasswordError(localizeError(String(error))); }
    finally { setPasswordSaving(false); }
  };
  const uploadBanner = async () => {
    setBannerUploading(true); setProfileError('');
    try { const uploaded = await invoke<boolean>('profile_banner_upload'); if (uploaded && authUser) { const url = await invoke<string | null>('profile_banner_get', { userId: authUser.id }); setOwnBannerUrl(url); } }
    catch (error) { setProfileError(localizeError(String(error))); }
    finally { setBannerUploading(false); }
  };
  const uploadAvatar = async () => {
    setAvatarUploading(true); setProfileError('');
    try { const uploaded = await invoke<boolean>('profile_avatar_upload'); if (uploaded && authUser) { const url = await invoke<string | null>('profile_avatar_get', { userId: authUser.id }); setOwnAvatarUrl(url); } }
    catch (error) { setProfileError(localizeError(String(error))); }
    finally { setAvatarUploading(false); }
  };
  const saveProfile = async () => {
    if (!authUser) return;const account=authUser.id,epoch=authEpochRef.current;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch;
    const name = profileDraft.trim();
    const bio = profileBioDraft.trim();
    const privacyChanged = showBioDraft !== (authUser.showBio ?? true) || showAvatarDraft !== (authUser.showAvatar ?? true) || showBannerDraft !== (authUser.showBanner ?? true) || showLastSeenDraft !== (authUser.showLastSeen ?? true);
    if (!name || (name === authUser.displayName && bio === (authUser.bio ?? '') && !privacyChanged)) return;
    setProfileSaving(true); setProfileError('');
    try { const updated = await invoke<NonNullable<typeof authUser>>('profile_update', { displayName: name, bio, showBio: showBioDraft, showAvatar: showAvatarDraft, showBanner: showBannerDraft, showLastSeen: showLastSeenDraft }); if(!current()||updated.id!==account)return;setAuthUser(updated); setProfileDraft(updated.displayName); setProfileBioDraft(updated.bio ?? ''); setShowBioDraft(updated.showBio ?? true); setShowAvatarDraft(updated.showAvatar ?? true); setShowBannerDraft(updated.showBanner ?? true); setShowLastSeenDraft(updated.showLastSeen ?? true); }
    catch (error) { if(current())setProfileError(localizeError(String(error))); }
    finally { if(current())setProfileSaving(false); }
  };
  const loadFriends = async () => {
    const account=authUserIdRef.current,epoch=authEpochRef.current,seq=++friendsLoadSeq.current;if(!account)return;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch&&friendsLoadSeq.current===seq;
    setFriendsError('');
    try { const overview = await invoke<FriendsOverview>('friends_overview'); if(!current())return;setFriendsOverview({...overview,friends:overview.friends.map(knownFriendPresence),incoming:overview.incoming.map(knownFriendPresence),outgoing:overview.outgoing.map(knownFriendPresence),blocked:overview.blocked.map(knownFriendPresence)}); for (const user of overview.incoming ?? []) addActivity({id:'friend-'+user.id,kind:'friend',conversationId:'',senderName:user.displayName||user.username,preview:t('friends.incomingToast'),previewLabel:{key:'friends.incomingToast'},createdAt:new Date().toISOString(),read:false}); }
    catch (error) { if(current())setFriendsError(localizeError(String(error))); }
  };
  loadFriendsRef.current = loadFriends;
  // Presence events arrive for every user; patch the visible lists in place so
  // the friends tab and the inbox never keep a stale status.
  const applyPresenceToLists = (userId: string, status: string, lastSeenAt: string | null) => {
    const patchFriend = (user: FriendUser): FriendUser => user.id === userId ? { ...user, status } : user;
    setFriendsOverview((current) => current ? { ...current, friends: current.friends.map(patchFriend), incoming: current.incoming.map(patchFriend), outgoing: current.outgoing.map(patchFriend), blocked: current.blocked.map(patchFriend) } : current);
    setFriendsResults((current) => current.map(patchFriend));
    setConversations((current) => current ? current.map((item) => item.peer.id === userId ? { ...item, peer: { ...item.peer, status, lastSeenAt } } : item) : current);
    setPeer(current=>current?.id===userId?{...current,status,lastSeenAt}:current);
    setPeerProfile(current=>current?.id===userId?{...current,status,lastSeenAt}:current);
  };
  const loadConversations = async () => {
    const account=authUser?.id; if(!account)return;const request=++listSeq.current,epoch=preferenceEpoch.current,ownerEpoch=authEpochRef.current,presenceStarted=presenceClockRef.current;
    try {
      const list = await invoke<ConversationSummary[]>('conversations_list');
      if(Array.isArray(list))discoverCommunityControls(list.flatMap(item=>item.lastMessage?[item.lastMessage]:[]));
      if (!Array.isArray(list)||authUserIdRef.current!==account||authEpochRef.current!==ownerEpoch||request!==listSeq.current) return;
      if(epoch===preferenceEpoch.current&&!preferenceBusy.current)for (const item of list) { if (typeof item.pinned === 'boolean' && Array.isArray(item.pinnedMessageIds)) rememberPreferences(item.conversationId,{pinned:item.pinned,clearedAt:item.clearedAt ?? null,pinnedMessageIds:item.pinnedMessageIds,hiddenAt:item.hiddenAt}); }
      setConversations(list.map((item) => ({
        ...item,
        lastMessage:item.lastMessage&&visibleAfterClear(item.conversationId,item.lastMessage.createdAt)?item.lastMessage:null,
        peer: reconcileRestPresence(item.peer,presenceStarted),
      })));
    } catch {
      // Older backend or offline mode: keep the current conversation card as a fallback.
    }
  };
  loadConversationsRef.current = loadConversations;
  const toggleConversationPin = async () => {
    if (!conversationId) return;
    const id = conversationId;
    if(preferenceBusy.current)return;preferenceBusy.current=true;preferenceEpoch.current++;const account=authUser?.id;
    try { const value=await invoke<ConversationPreferences>('conversation_pin', { conversationId: id, pinned: !preferencesRef.current[id]?.pinned });if(authUserIdRef.current===account)rememberPreferences(id,value); }
    catch (error) { announce(localizeError(String(error))); } finally {preferenceBusy.current=false;preferenceEpoch.current++;}
  };
  const toggleMessagePin = async (messageId: string) => {if(messagesRef.current.some(m=>m.id===messageId&&m.messageLifecycle))return;
    if (!conversationId) return;
    const id = conversationId; setMessageMenu(null);
    if(preferenceBusy.current)return;preferenceBusy.current=true;preferenceEpoch.current++;const account=authUser?.id;
    try { const value=await invoke<ConversationPreferences>('message_pin', { messageId, pinned: !preferencesRef.current[id]?.pinnedMessageIds.includes(messageId) });if(authUserIdRef.current===account)rememberPreferences(id,value); }
    catch (error) { announce(localizeError(String(error))); } finally {preferenceBusy.current=false;preferenceEpoch.current++;}
  };
  const clearConversation = async () => {
    const target=clearConfirm,account=authUser?.id;
    if(!target||target.mode==='choose'||!account||clearBusy||preferenceBusy.current||(!target.remove&&conversationIdRef.current!==target.id))return;
    const id=target.id;setClearBusy(true);preferenceBusy.current=true;preferenceEpoch.current++;
    try {
      const value=await invoke<ConversationPreferences>(target.mode==='both'?'conversation_clear_both':'conversation_clear',target.mode==='both'?{conversationId:id,confirmBoth:true,hideChat:!!target.remove}:{conversationId:id,hideChat:!!target.remove});
      if(!value?.clearedAt)throw new Error(t('chat.clearFailed'));
      if(authUserIdRef.current!==account)return;
      rememberPreferences(id,value);
      if(target.remove&&value.hiddenAt===undefined){try{localStorage.setItem(hiddenChatKey(account,id),value.clearedAt);}catch{}}
      if(target.remove&&conversationIdRef.current===id){conversationOpenSeq.current++;conversationIdRef.current=null;setConversationId(null);setPeer(null);setMessages([]);setMessagesLoading(false);setDraft('');delete chatDraftsRef.current[id];}
      if(value.localCacheCleanupPending)announce(t('chat.clearCachePending'));
      void loadConversationsRef.current();
      setClearConfirm(null);
    } catch(error){announce(localizeError(String(error)));}
    finally{setClearBusy(false);preferenceBusy.current=false;preferenceEpoch.current++;}
  };
  const openFriends = async () => {
    const account=authUserIdRef.current,epoch=authEpochRef.current;
    setActiveView('friends'); setPreferencesOpen(false); setAndroidDrawerOpen(false); setInboxOpen(false);
    setFriendsOverview(null); setFriendsResults([]); setFriendsQuery(''); setFriendsError(''); setFriendsLoading(true);
    await loadFriends();if(authUserIdRef.current===account&&authEpochRef.current===epoch)setFriendsLoading(false);
  };
  const searchFriends = async () => {
    const query = friendsQuery.trim(); if (!query) return;const account=authUserIdRef.current,epoch=authEpochRef.current,seq=++friendsSearchSeq.current;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch&&friendsSearchSeq.current===seq;
    setFriendsLoading(true); setFriendsError('');
    try {const results=await invoke<FriendUser[]>('friends_search',{query});if(current())setFriendsResults(results.map(knownFriendPresence));}
    catch(error){if(current())setFriendsError(localizeError(String(error)));}
    finally{if(current())setFriendsLoading(false);}
  };
  const addQrFriend=async(username:string)=>{const account=authUser?.id,epoch=authEpochRef.current;if(!account)return;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch;if(username===authUser?.username){setFriendsError(t('qr.self'));return;}setFriendsLoading(true);setFriendsError('');try{const results=await invoke<FriendUser[]>('friends_search',{query:username});if(!current())return;const exact=results.find(user=>user.username===username);if(!exact)throw Error(t('qr.notFound'));await invoke('friends_request',{userId:exact.id,ownerId:account});if(current()){await loadFriends();announce(t('qr.requestSent'));}}catch(error){if(current())setFriendsError(localizeError(String(error)));}finally{if(current())setFriendsLoading(false);}};
  const openFriendChat = async (userId: string, closeCallChat=false) => {
    if(sending||uploading||sendingClipboardImage||clearBusy){announce(t('media.uploadBusy'));return;}
    const request=++conversationOpenSeq.current,presenceStarted=presenceClockRef.current,owner=authUserIdRef.current,ownerEpoch=authEpochRef.current,operation=authOperationRef.current;
    const valid=()=>request===conversationOpenSeq.current&&authUserIdRef.current===owner&&authEpochRef.current===ownerEpoch&&authOperationRef.current===operation;
    if(conversationId)chatDraftsRef.current[conversationId]=draft;
    setFriendsError('');
    // The active call stays pinned; the side chat may show the selected friend.
    if (voiceCall.call.status !== 'idle') setCallChatOpen(!closeCallChat);
    setMessagesLoading(true);setMessagesError('');setActiveView('chat');setInboxOpen(false);
    const known=conversationsRef.current?.find(item=>item.peer.id===userId);
    if(!known&&peer?.id!==userId){conversationIdRef.current=null;setConversationId(null);setPeer(null);setMessages([]);messageIdsRef.current.clear();setDraft('');}
    if(known&&known.conversationId!==conversationIdRef.current){setPeer(withKnownPresence(known.peer));conversationIdRef.current=known.conversationId;setConversationId(known.conversationId);setMessages([]);messageIdsRef.current.clear();setDraft(chatDraftsRef.current[known.conversationId]||'');setAttachmentsByMessage({});setAttachmentPreviews({});}
    setReplyTarget(null); setEditingMessageId(null); setMessageMenu(null);
    try {
      const conversation = await invoke<DirectConversation>('messages_direct', { userId });
      if(!valid())return;
      if(conversation?.messages)discoverCommunityControls(conversation.messages);
      if(conversation.peer.id!==userId)throw Error('Conversation identity mismatch');
      const epoch=preferenceEpoch.current;
      void invoke<ConversationPreferences>('conversation_preferences',{conversationId:conversation.conversationId}).then(async preference=>{if(!valid()||epoch!==preferenceEpoch.current||preferenceBusy.current)return;if(preference.hiddenAt||chatHidden(authUser!.id,conversation.conversationId)){preferenceBusy.current=true;preferenceEpoch.current++;try{const reopened=await invoke<ConversationPreferences>('conversation_unhide',{conversationId:conversation.conversationId});if(!valid())return;try{localStorage.removeItem(hiddenChatKey(authUser!.id,conversation.conversationId));}catch{}if(reopened)rememberPreferences(conversation.conversationId,reopened);else rememberPreferences(conversation.conversationId,{...preference,hiddenAt:null});}finally{preferenceBusy.current=false;preferenceEpoch.current++;void loadConversationsRef.current();}}else rememberPreferences(conversation.conversationId,preference);}).catch(()=>{});
      if(!valid())return;
      // The selected chat may already be visible while its native REST response is pending. Never overwrite freshly typed text on that same target.
      if(conversationIdRef.current!==conversation.conversationId)setDraft(current=>current||chatDraftsRef.current[conversation.conversationId]||'');
      conversation.messages = conversation.messages.filter(item => visibleAfterClear(conversation.conversationId,item.createdAt));
      const mapped = conversation.messages.map((item) => ({
        id: item.id, forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,text:item.messageLifecycle?'[Protected message]':item.content, time: formatMessageTime(item.createdAt), mine: item.senderId === authUser!.id,
        createdAt: item.createdAt, editedAt: item.editedAt, deletedAt: item.deletedAt,
        replyToMessageId: item.replyToMessageId, replyToAuthor: item.replyToAuthor, replyToContent: item.replyToContent,
        reactions: item.reactions ?? [], receipts: item.receipts ?? [],
      }));
      setPeer(reconcileRestPresence(conversation.peer,presenceStarted));
      conversationIdRef.current=conversation.conversationId;setConversationId(conversation.conversationId);
      messageIdsRef.current = new Set(mapped.map((item) => item.id));
      readReportedRef.current.clear();
      setMessages(mapped);
      setMessages((current) => mergeOutboxMessages(current, outboxRef.current.filter(entry => entry.conversationId === conversation.conversationId)));
      setHasMoreHistory(conversation.messages.length >= 50);
      setMessagesLoading(false);
      setMessagesError('');
      setNeedsFriend(false);
      setActiveView('chat');
      setAndroidScreen('chat');
      setInboxOpen(false);
      setAttachmentsByMessage({});
      setAttachmentPreviews({});
      void invoke('local_history_save', { cache: {...conversation,peer:{...conversation.peer,lastSeenAt:null}}, ownerId:authUser.id }).catch(() => {});
      const focusedNow = document.visibilityState === 'visible' && document.hasFocus();
      const incomingIds = mapped.filter((message) => !message.mine && !message.deletedAt).map((message) => message.id);
      if (incomingIds.length) {
        void invoke('messages_mark_delivered_batch', { messageIds: incomingIds }).then(() => focusedNow
          ? invoke('messages_mark_read_batch', { messageIds: incomingIds }).then(() => { incomingIds.forEach((id) => readReportedRef.current.add(id)); })
          : undefined).catch(() => {});
      }
      await Promise.all(mapped.filter((item) => item.text.startsWith('📎 ')).map((item) => loadAttachmentsForMessage(item.id)));
      void loadConversationsRef.current();
    } catch (error) { if(valid())setMessagesError(localizeError(String(error))); } finally {if(valid())setMessagesLoading(false);}
  };
  const friendAction = async (command: string, userId: string) => {
    setFriendsError('');
    if (command === 'open_direct') { void openFriendChat(userId); return; }
    const account=authUserIdRef.current,epoch=authEpochRef.current;try { await invoke(command, { userId,ownerId:account });if(authUserIdRef.current!==account||authEpochRef.current!==epoch)return;await loadFriends();if(authUserIdRef.current!==account||authEpochRef.current!==epoch)return; if (command === 'friends_request' || command === 'friends_block') setFriendsResults((current) => current.filter((item) => item.id !== userId)); }
    catch (error) { setFriendsError(localizeError(String(error))); }
  };
  const openPeerProfile = async () => {
    if (!peer?.id||!authUserIdRef.current) return;
    const id=peer.id,owner=authUserIdRef.current,epoch=authEpochRef.current,navigation=conversationOpenSeq.current,request=++peerProfileRequestRef.current,before=presenceRevisionsRef.current.get(id)??0;
    const current=()=>authUserIdRef.current===owner&&authEpochRef.current===epoch&&conversationOpenSeq.current===navigation&&peerRef.current?.id===id&&peerProfileRequestRef.current===request;
    setPeerProfileError('');setPeerProfile(withKnownPresence({...peer,displayName:peerName,bio:''}));
    try {
      const profile=await invoke<{id:string;username:string;displayName:string;status:string;bio:string;lastSeenAt?:string|null}>('profile_get',{userId:id});
      if(!current()||profile.id!==id)return;
      const known=presenceSnapshotRef.current[id],newer=(presenceRevisionsRef.current.get(id)??0)>before;
      // A newer presence event wins, and offline+null never re-exposes a
      // hidden timestamp or status via stale profile metadata. Preserve the
      // freshly fetched profile status otherwise (e.g. ordinary DND).
      const status=known&&(newer||(known.status==='offline'&&known.lastSeenAt==null))?known.status:profile.status;
      const lastSeenAt=known&&newer?known.lastSeenAt??null:profile.lastSeenAt===null?null:known?known.lastSeenAt??null:profile.lastSeenAt??null;
      if(!newer&&profile.lastSeenAt===null)acceptPresence({userId:id,status,lastSeenAt:null});
      setPeerProfile(existing=>existing?.id===id?{...profile,status,lastSeenAt}:existing);
      setPeer(existing=>existing?.id===id?{...existing,status,lastSeenAt}:existing);
    }catch(error){if(current())setPeerProfileError(localizeError(String(error)));}
  };
  const protectedSendError=(error:unknown)=>{const raw=String(error);if(raw.includes('Protected retry was retired locally.'))return locale==='ru'?'Повторная отправка удалена из локального ожидания. Сообщение могло быть доставлено. Проверьте переписку перед новой отправкой.':'Protected retry was retired locally. Delivery may have occurred; check the conversation before sending again.';if(raw.includes('Protected retry could not be retired locally.'))return locale==='ru'?'Не удалось удалить локальное ожидание. Сообщение могло быть доставлено. Проверьте переписку перед повтором.':'Protected retry could not be retired locally. Delivery may have occurred; check the conversation before retrying.';return locale==='ru'?'Доставка не подтверждена. Попробуйте снова.':'Delivery not confirmed. Try again.';};
  const protectedSend=async()=>{if(!protectedCapability||!ttlSeconds||!authUser||!conversationId||!draft.trim()||protectedBusy.current)return;const owner=authUser.id,target=conversationId,epoch=authEpochRef.current,text=draft.trim(),seconds=ttlSeconds,key=JSON.stringify([protectedScope,text,seconds]);if(protectedAttempt.current?.key!==key)protectedAttempt.current={key,id:crypto.randomUUID()};const id=protectedAttempt.current.id;protectedBusy.current=true;setProtectedSending(true);try{const sent=await protectedTextSend<ApiMessage>({conversationId:target,ownerId:owner,clientId:id,content:text,ttlSeconds:seconds});if(authUserIdRef.current!==owner||authEpochRef.current!==epoch||conversationIdRef.current!==target)return;if(!sent.messageLifecycle||sent.messageLifecycle.kind!=='ttl')throw Error('Protected send not confirmed');messageIdsRef.current.add(sent.id);setMessages(items=>items.some(m=>m.id===sent.id)?items:[...items,{id:sent.id,text:'[Protected message]',messageLifecycle:sent.messageLifecycle,time:formatMessageTime(sent.createdAt),mine:true,createdAt:sent.createdAt,reactions:[],receipts:[]}]);setDraft(v=>v.trim()===text?'':v);setTtlSeconds(null);protectedAttempt.current=null;void loadConversationsRef.current();}catch(error){if(authUserIdRef.current===owner&&authEpochRef.current===epoch&&conversationIdRef.current===target)announce(protectedSendError(error));}finally{protectedBusy.current=false;setProtectedSending(false);}};
  const send = async () => {
    if(ttlSeconds!==null){await protectedSend();return;}
    if(messagesLoading)return;
    if (sending || sendingClipboardImage || uploading) return;
    const text = draft.trim();
    if (!text && clipboardImage) { await sendClipboardImage(); return; }
    if (!text || !conversationId || !authUser) return;
    if(/OCFWD1:/i.test(text)){setMessagesError(locale==='ru'?'Зарезервированный формат сообщения':'Reserved message format');return;}
    const account=authUser.id,epoch=authEpochRef.current;const current=()=>authUserIdRef.current===account&&authEpochRef.current===epoch;
    setSending(true);
    setMessagesError('');
    const replyId = replyTarget?.id ?? null;
    const sendKey = `${conversationId}|${replyId ?? ''}|${text}`;
    // Reuse the same idempotency key when the user retries the same logical
    // send after a network/API error, so the server cannot create a duplicate.
    if (!pendingSendRef.current || pendingSendRef.current.key !== sendKey) {
      pendingSendRef.current = { key: sendKey, clientId: crypto.randomUUID() };
    }
    const clientId = pendingSendRef.current.clientId;
    try {
      const sent = await invoke<ApiMessage>('messages_send', { conversationId, content: text, replyToMessageId: replyId, clientId, ownerId:account });
      if(!current())return;
      const alreadyArrived = messageIdsRef.current.has(sent.id);
      messageIdsRef.current.add(sent.id);
      if (!alreadyArrived && conversationIdRef.current === conversationId) arrivalMotion.mark(sent.id, conversationId);
      setMessages((items) => items.some((item) => item.id === sent.id) ? items : [...items, {
        id: sent.id,
        forwarded:sent.forwarded,messageLifecycle:sent.messageLifecycle,text:sent.messageLifecycle?'[Protected message]':sent.content,
        time: formatMessageTime(sent.createdAt),
        mine: true,
        createdAt: sent.createdAt, editedAt: sent.editedAt, deletedAt: sent.deletedAt, replyToMessageId: sent.replyToMessageId, replyToAuthor: sent.replyToAuthor ?? (replyTarget ? (replyTarget.mine ? authUser.displayName : peerName) : null), replyToContent: sent.replyToContent ?? (replyTarget ? messagePreview(replyTarget) : null), reactions: sent.reactions ?? [], receipts: sent.receipts ?? [],
      }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      setDraft('');
      setReplyTarget(null);
      pendingSendRef.current = null;
      playSound('messageOutgoing');
      requestAnimationFrame(() => { inputRef.current?.focus(); });
    } catch (error) {
      if(!current())return;
      if (isOfflineError(error)) {
        // Offline queue: persist the logical message keyed by clientId and show
        // it as pending; it will be retried idempotently after reconnect.
        const entry: OutboxEntry = {
          clientId, conversationId, content: text, replyToMessageId: replyId,
          replyToAuthor: replyId ? (replyTarget ? (replyTarget.mine ? authUser.displayName : peerName) : null) : null,
          replyToContent: replyId ? (replyTarget ? messagePreview(replyTarget) : null) : null,
          createdAt: new Date().toISOString(),
        };
        const next = [...outboxRef.current.filter((item) => item.clientId !== clientId), entry];
        outboxRef.current = next;
        setOutbox(next);
        messageIdsRef.current.add(clientId);
        if (conversationIdRef.current === conversationId) arrivalMotion.mark(clientId, conversationId);
        setMessages((current) => mergeOutboxMessages(current, [entry]));
        setDraft(''); setReplyTarget(null); pendingSendRef.current = null;
      } else {
        playSound('sendError');
        setMessagesError(String(error));
        announce(String(error));
      }
    } finally {
      setSending(false);
    }
  };
  const mutationScope=():MutationScope|null=>{
    const owner=authUserIdRef.current,conversation=conversationIdRef.current;
    if(!owner||!conversation||authBusyRef.current||owner!==authUser?.id||conversation!==conversationId)return null;
    return {owner,conversation,authEpoch:authEpochRef.current,authOperation:authOperationRef.current,navigation:conversationOpenSeq.current,surface:mutationSurfaceRef.current.generation};
  };
  const saveEdit = async () => {
    const messageId=editingMessageId,content=editingDraft,scope=mutationScope();if(!messageId||!content.trim()||!scope)return;
    const row=messagesRef.current.find(message=>message.id===messageId);if(!row?.mine||row.deletedAt||row.pending||row.messageLifecycle)return;
    const editRevision=editMessageRevision.current,draftRevision=editDraftRevision.current;
    const ticket=messageMutations.begin('edit',messageId,scope);if(!ticket)return;
    const valid=()=>messageMutations.current(ticket,mutationScope());
    try {
      const updated=await invoke<ApiMessage>('messages_edit',{messageId,content,conversationId:scope.conversation});
      if(!valid()||updated.id!==messageId)return;
      setMessages(current=>current.map(item=>item.id===updated.id?{...item,forwarded:updated.forwarded,messageLifecycle:updated.messageLifecycle,text:updated.messageLifecycle?'[Protected message]':updated.content,editedAt:updated.editedAt}:item));
      if(editMessageRevision.current===editRevision&&editDraftRevision.current===draftRevision){setEditingMessageId(null);setEditingDraft('');}
      announce(t('toast.messageEdited'));
    }catch(error){if(valid())announce(String(error));}finally{messageMutations.finish(ticket);}
  };
  const deleteMessage = async (messageId: string) => {
    const scope=mutationScope();if(!scope)return;const row=messagesRef.current.find(message=>message.id===messageId);if(!row?.mine||row.deletedAt||row.pending||row.messageLifecycle)return;
    const deleteRevision=deleteUiRevision.current,startedGallery=gallery,startedMenu=messageMenu;
    const ticket=messageMutations.begin('delete',messageId,scope);if(!ticket)return;const valid=()=>messageMutations.current(ticket,mutationScope());
    try{
      const deleted=await invoke<ApiMessage>('messages_delete',{messageId});if(!valid()||deleted.id!==messageId)return;
      setGallery(current=>current===startedGallery?null:current);
      setMessages(current=>current.map(item=>item.id===deleted.id?{...item,forwarded:deleted.forwarded,messageLifecycle:deleted.messageLifecycle,text:deleted.messageLifecycle?'[Protected message]':deleted.content,deletedAt:deleted.deletedAt}:item));
      setAttachmentsByMessage(current=>{const next={...current};delete next[messageId];return next;});
      setMessageMenu(current=>current===startedMenu?null:current);if(deleteUiRevision.current===deleteRevision)setDeleteConfirmMessageId(null);
      announce(t('toast.messageDeleted'));
    }catch(error){if(valid())announce(String(error));}finally{messageMutations.finish(ticket);}
  };
  const canCopyMessage=(message:Message)=>!message.messageLifecycle&&selectableMessage(message)&&!(attachmentsByMessage[message.id]?.length)&&!communityReceipts.some(row=>row.messageId===message.id&&row.conversationId===conversationId)&&copyableUserText(message.text)!==null;
  canCopyLatest.current=canCopyMessage;
  const mayForward=(message:Message):string|true|false=>{if(canCopyMessage(message))return true;if(message.deletedAt||message.pending||isProtectedMessage(message)||communityReceipts.some(row=>row.messageId===message.id&&row.conversationId===conversationId))return false;const rows=attachmentsByMessageRef.current[message.id]??[];const a=rows[0];return rows.length===1&&a.originalFilename!=='encrypted-file'&&a.sizeBytes>0&&a.sizeBytes<=100*1024*1024&&message.text===('📎 '+a.originalFilename)?a.id:false;};
  canForwardLatest.current=mayForward;
  const selectMessage=(message:Message)=>{if(!mayForward(message))return;setSelectedIds(previous=>previous?.includes(message.id)?previous.filter(id=>id!==message.id):[...(previous??[]),message.id].slice(0,MAX_SELECTION));setMessageMenu(null);};
  const selectedDirect=()=>messagesRef.current.filter(item=>selectedIds?.includes(item.id)&&mayForward(item));
  const selectedItems=()=>selectedDirect().map(item=>{const kind=mayForward(item);return {id:item.id,text:item.text,sourceConversationId:conversationId??undefined,sourceAttachmentId:typeof kind==='string'?kind:undefined,senderDisplayName:item.forwarded?item.forwarded.senderDisplayName??'':(item.mine?authUser?.displayName??'':peerName)};});
  const multiCopy=async()=>{const eligible=selectedItems();if(eligible.length!==selectedIds?.length){announce(locale==='ru'?'Часть сообщений недоступна. Выберите заново.':'Some messages are unavailable. Select again.');return;}const rows=eligible.filter(row=>!row.sourceAttachmentId);if(!rows.length)return;try{await copyUserMessage(rows.map(row=>row.text).join('\n\n'));announce(t('toast.messageCopied'));setSelectedIds(null);}catch{announce(t('toast.messageCopyFailed'));}};
  const requestForward=(items:ForwardItem[],source:string,validate:()=>boolean)=>{if(items.length&&items.length<=MAX_SELECTION){const owner=authUserIdRef.current,epoch=authEpochRef.current;setForwardJob({items,source,valid:()=>authUserIdRef.current===owner&&authEpochRef.current===epoch&&validate()});}};
  const forwardDirect=()=>{const rows=selectedItems(),source=conversationId;if(rows.some(row=>row.sourceAttachmentId)&&pendingAttachmentForward&&pendingForwardCurrent()){announce(locale==='ru'?'Сначала завершите ожидающую пересылку.':'Resolve the pending attachment forward first.');return;}if(!source||!rows.length||rows.length!==selectedIds?.length){announce(locale==='ru'?'Часть сообщений недоступна. Выберите заново.':'Some messages are unavailable. Select again.');return;}requestForward(rows,source,()=>conversationIdRef.current===source&&rows.every(row=>messagesRef.current.some(m=>m.id===row.id&&m.text===row.text&&canForwardLatest.current(m)===(row.sourceAttachmentId??true))));};
  const selectionBar=()=>selectedIds!==null?<SelectionBar count={selectedDirect().length} copyCount={selectedItems().filter(row=>!row.sourceAttachmentId).length} onCopy={()=>void multiCopy()} onForward={forwardDirect} onCancel={()=>setSelectedIds(null)}/>:null;
  const refreshPendingForward=async()=>{const owner=authUserIdRef.current,epoch=authEpochRef.current;if(!owner)return;try{const value=await invoke<typeof pendingAttachmentForward>('attachments_forward_pending',{ownerId:owner});if(authUserIdRef.current===owner&&authEpochRef.current===epoch){pendingForwardScope.current={owner,epoch};setPendingAttachmentForward(value);}}catch{}};
  const pendingForwardCurrent=()=>pendingForwardScope.current?.owner===authUser?.id&&pendingForwardScope.current?.epoch===authEpochRef.current;
  const resolvePendingForward=async(discard:boolean)=>{const owner=authUserIdRef.current,epoch=authEpochRef.current,id=pendingAttachmentForward?.clientId;if(!owner||!id||!pendingForwardCurrent()||pendingForwardLock.current)return;pendingForwardLock.current=true;setPendingForwardBusy(true);try{await invoke(discard?'attachments_forward_discard':'attachments_forward_resume',{ownerId:owner,clientId:id,...(discard?{confirm:true}:{})});if(authUserIdRef.current===owner&&authEpochRef.current===epoch){announce(discard?(locale==='ru'?'Ожидающая пересылка удалена с устройства.':'Pending forward discarded locally.'):(locale==='ru'?'Пересылка подтверждена.':'Forward confirmed.'));setDiscardPendingForward(false);void loadConversationsRef.current();}}catch{if(authUserIdRef.current===owner&&authEpochRef.current===epoch)announce(locale==='ru'?'Пересылка не подтверждена. Повторите позже.':'Delivery is not confirmed. Retry later.');}finally{pendingForwardLock.current=false;setPendingForwardBusy(false);void refreshPendingForward();}};
  const pendingForwardBanner=()=>pendingAttachmentForward&&pendingForwardCurrent()&&!forwardJob?<div className="oc-selection-bar" role="status" data-testid="pending-attachment-forward"><strong>{locale==='ru'?'Ожидает подтверждения':'Awaiting confirmation'}: {pendingAttachmentForward.filename}</strong><small className="oc-selection-eligible">{locale==='ru'?'Получатель: ':'Destination: '}{conversations?.find(row=>row.conversationId===pendingAttachmentForward.conversationId)?.peer.displayName??(locale==='ru'?'личный чат':'private chat')}</small><button type="button" className="oc-btn" disabled={pendingForwardBusy} onClick={()=>void resolvePendingForward(false)} data-testid="resume-attachment-forward">{locale==='ru'?'Повторить':'Retry'}</button><button type="button" className="oc-btn" disabled={pendingForwardBusy} onClick={()=>setDiscardPendingForward(true)}>{locale==='ru'?'Удалить ожидание':'Discard pending'}</button></div>:null;
  const copyMessage=async(message:Message)=>{
    const current=messagesRef.current.find(row=>row.id===message.id);
    if(!current||!canCopyMessage(current))return;
    const owner=authUserIdRef.current,conversation=conversationIdRef.current;
    try{await copyUserMessage(current.text);if(authUserIdRef.current===owner&&conversationIdRef.current===conversation)announce(t('toast.messageCopied'));}
    catch{if(authUserIdRef.current===owner&&conversationIdRef.current===conversation)announce(t('toast.messageCopyFailed'));}
  };
  const openMessageMenuAt = (message: Message, x: number, y: number) => { if(message.messageLifecycle)return;
    if (message.deletedAt) return;
    setMessageMenu({
      id: message.id,
      x: isAndroidRuntime?Math.max(8,Math.min(x,window.innerWidth-210)):x,
      y: isAndroidRuntime?Math.max(8,Math.min(y,window.innerHeight-150)):y,
      emojiOpen: false,
    });
  };
  const openMessageMenu = (event: MouseEvent, message: Message) => {
    event.preventDefault(); event.stopPropagation();
    openMessageMenuAt(message, event.clientX, event.clientY);
  };
  const cancelMessageLongPress = () => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
    longPressOriginRef.current = null;
  };
  const moveMessageLongPress = (event: ReactPointerEvent<HTMLElement>) => {
    const origin = longPressOriginRef.current;
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 12) cancelMessageLongPress();
  };
  // Telegram's Android gesture: press and hold a bubble to reveal reactions
  // and message actions instead of relying on desktop hover controls.
  const startMessageLongPress = (event: ReactPointerEvent<HTMLElement>, message: Message) => {
    if (!isAndroidRuntime || (event.pointerType !== 'touch' && event.pointerType !== 'pen')) return;
    if ((event.target as HTMLElement).closest('button, a, input, textarea')) return;
    cancelMessageLongPress();
    const pointerY = event.clientY;
    longPressOriginRef.current = { x: event.clientX, y: event.clientY };
    longPressRef.current = window.setTimeout(() => {
      longPressRef.current = null;
      longPressOriginRef.current = null;
      // The release that follows a long-press would otherwise click straight
      // through the freshly opened sheet and close it again.
      suppressClickUntilRef.current = performance.now() + 700;
      if (typeof navigator.vibrate === 'function') navigator.vibrate(8);
      openMessageMenuAt(message, window.innerWidth - 180, pointerY);
    }, 430);
  };
  const dismissNotifyPrompt = () => {
    setNotifyPromptDismissed(true);
    try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* session only */ }
  };
  const markNotificationsRead = () => setNotifications((items) => items.map((item) => ({ ...item, read: true })));
  const openNotifications = () => {
    dismissNotifyPrompt();
    setPreferencesOpen(false);
    setAndroidDrawerOpen(false);
    setInboxOpen(false);
    setActiveView('notifications');
  };
  const toggleNotifications = () => {
    if (activeView === 'notifications') { setActiveView('chat'); return; }
    openNotifications();
  };

  const toggleReaction = async (message: Message, emoji: string) => { if(message.messageLifecycle)return;
    const existing = message.reactions.some((reaction) => reaction.userId === authUser?.id && reaction.emoji === emoji);
    try {
      if (existing) await invoke('messages_reaction_remove', { messageId: message.id, emoji });
      else await invoke('messages_reaction_add', { messageId: message.id, emoji });
      const reactions = await invoke<Reaction[]>('messages_reactions', { messageId: message.id });
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions } : item));
    } catch (error) { announce(t('toast.reactionFailed', { error: String(error) })); }
  };
  const beginReply = (message: Message) => { if(message.messageLifecycle)return;setReplyTarget(message); setMessageMenu(null); requestAnimationFrame(() => inputRef.current?.focus()); };
  const messagePreview = (message: Message) => e2eeDisplayText(messagePreviewText(message));
  const clearClipboardImage = () => { if (!sendingClipboardImage) setClipboardImage(null); };
  const insertEmoji = (emoji: string) => {
    setDraft((current) => current + emoji);
    setEmojiPickerOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const handleClipboardPaste = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
    if (!imageItem) return; // Regular text paste is handled by the textarea.
    event.preventDefault();
    if (sendingClipboardImage) { announce(t('toast.waitClipboard')); return; }
    const file = imageItem.getAsFile();
    if (!file) { announce(t('toast.clipboardReadFailed')); return; }
    if (!(CLIPBOARD_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      announce(t('toast.formatUnsupported', { mime: file.type || '—' }));
      return;
    }
    if (file.size === 0) { announce(t('toast.clipboardEmpty')); return; }
    if (file.size > MAX_CLIPBOARD_IMAGE_BYTES) {
      announce(t('toast.imageTooLarge', { size: formatBytes(file.size) }));
      return;
    }
    try {
      const dataBase64 = await readFileAsBase64(file);
      const name = `clipboard-${new Date().toISOString().replace(/[:.]/g, '-')}.${clipboardExtension(file.type)}`;
      setClipboardImage({ name, mimeType: file.type, sizeBytes: file.size, dataBase64, previewUrl: URL.createObjectURL(file) });
      setEmojiPickerOpen(false);
      announce(t('toast.imagePasted'));
    } catch (error) {
      announce(error instanceof Error ? error.message : t('toast.imagePasteFailed'));
    }
  };

  const applyUploadedAttachment = async (result: AttachmentUploadResult) => {
    const owner=authUserIdRef.current, epoch=authEpochRef.current, target=conversationIdRef.current;
    const valid=()=>authUserIdRef.current===owner&&authEpochRef.current===epoch&&conversationIdRef.current===target;
    const item = result.message;
    if (!messageIdsRef.current.has(item.id)) {
      messageIdsRef.current.add(item.id);
      arrivalMotion.mark(item.id, conversationIdRef.current);
      setMessages((current) => [...current, {
        id: item.id,
        forwarded:item.forwarded,messageLifecycle:item.messageLifecycle,text:item.messageLifecycle?'[Protected message]':item.content,
        time: formatMessageTime(item.createdAt),
        mine: true,
        createdAt: item.createdAt, editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId, reactions: [], receipts: [],
      }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    }
    setAttachmentsByMessage((current) => ({ ...current, [item.id]: [result.attachment] }));
    if ((result.attachment.mimeType.startsWith('image/') || result.attachment.mimeType.startsWith('video/') || result.attachment.mimeType.startsWith('audio/')) && result.attachment.sizeBytes <= 20 * 1024 * 1024) {
      try {
        const preview = await invoke<string>('attachments_preview', { attachmentId: result.attachment.id, mimeType: result.attachment.mimeType,ownerId:owner });
        if(!valid())return;
        setAttachmentPreviews((current) => ({ ...current, [result.attachment.id]: preview }));
      } catch {
        // Keep the downloadable attachment card if preview generation is unavailable.
      }
    }
    if(valid()){announce(t('toast.fileSent', { name: result.attachment.originalFilename }));
    playSound('fileSuccess');}
  };

  const sendProtectedMedia=async(blob:Blob,kind:'photo'|'voice'|'video',clientId:string,durationMs?:number)=>{if(!protectedCapability||!authUser||!conversationId||protectedBusy.current)throw Error('Protected send unavailable');const owner=authUser.id,target=conversationId,epoch=authEpochRef.current;protectedBusy.current=true;setProtectedSending(true);try{const sent=await protectedMediaSend<ApiMessage>({conversationId:target,ownerId:owner,clientId,kind,blob,durationMs});if(authUserIdRef.current!==owner||authEpochRef.current!==epoch||conversationIdRef.current!==target)throw Error('Chat changed');if(sent.messageLifecycle?.kind!=='view_once')throw Error('Protected send not confirmed');messageIdsRef.current.add(sent.id);setMessages(items=>items.some(m=>m.id===sent.id)?items:[...items,{id:sent.id,text:'[Protected message]',messageLifecycle:sent.messageLifecycle,time:formatMessageTime(sent.createdAt),mine:true,createdAt:sent.createdAt,reactions:[],receipts:[]}]);}catch(error){const message=protectedSendError(error);if(authUserIdRef.current===owner&&authEpochRef.current===epoch&&conversationIdRef.current===target)announce(message);throw Error(message);}finally{protectedBusy.current=false;setProtectedSending(false);}};
  const sendRecordedMessage = async (blob: Blob,oneView?:{clientId:string;durationMs:number;kind:'voice'|'video'}) => {if(oneView){await sendProtectedMedia(blob,oneView.kind,oneView.clientId,oneView.durationMs);return;}
    if (!conversationId || uploading) throw new Error(t('media.uploadBusy'));
    const target = conversationId, owner=authUserIdRef.current, epoch=authEpochRef.current;
    const valid=()=>authUserIdRef.current===owner&&authEpochRef.current===epoch&&conversationIdRef.current===target;
    const kind=blob.type==='audio/webm'?'voice':blob.type==='video/webm'?'video':null;
    if(!owner||!kind||!blob.size||blob.size>RECORDING_LIMITS[kind].maxBytes)throw new Error(t('media.tooLarge'));
    setUploading(true);
    try {
      let result:AttachmentUploadResult;
      if(blob.size>19*1024*1024){const bytes=await blob.arrayBuffer();if(!valid())throw new Error(t('media.uploadBusy'));result=await invoke<AttachmentUploadResult>('attachments_upload_recorded_binary',bytes,{headers:{'x-opencord-conversation':target,'x-opencord-recording-mime':blob.type,'x-opencord-account':owner}});}
      else {const dataBase64=await readFileAsBase64(new globalThis.File([blob],'recorded.webm',{type:blob.type}));if(!valid())throw new Error(t('media.uploadBusy'));result=await invoke<AttachmentUploadResult>('attachments_upload_recorded',{conversationId:target,mimeType:blob.type,dataBase64,ownerId:owner});}
      if(valid())await applyUploadedAttachment(result);
      else if(authUserIdRef.current===owner&&authEpochRef.current===epoch)void loadConversationsRef.current();
    } finally {if(authUserIdRef.current===owner&&authEpochRef.current===epoch)setUploading(false);}
  };
  const sendClipboardImage = async () => {
    if (!clipboardImage || !conversationId || sendingClipboardImage) return;
    setSendingClipboardImage(true);
    setMessagesError('');
    try {
      const result = await invoke<AttachmentUploadResult>('attachments_upload_clipboard', {
        conversationId,
        filename: clipboardImage.name,
        mimeType: clipboardImage.mimeType,
        dataBase64: clipboardImage.dataBase64,
      });
      await applyUploadedAttachment(result);
      setClipboardImage(null);
    } catch (error) {
      playSound('sendError');
      announce(t('toast.imageSendFailed', { error: String(error) }));
    } finally {
      setSendingClipboardImage(false);
    }
  };

  const closeCallChat=()=>{setCallChatOpen(false);if(voiceCall.call.peerId&&voiceCall.call.peerId!==peer?.id)void openFriendChat(voiceCall.call.peerId,true);};
  const toggleCallChat = () => {
    if(callChatOpen)closeCallChat();else {setCallChatOpen(true);setCallChatUnread(0);}
    setPreferencesOpen(false); setActiveView((view) => view === 'notifications' ? 'chat' : view); setEmojiPickerOpen(false);
  };

  const beginCallChatResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = callChatWidth;
    setCallChatResizing(true);
    const onMove = (moveEvent: PointerEvent) => {
      setCallChatWidth(Math.min(620, Math.max(280, Math.round(startWidth + (startX - moveEvent.clientX)))));
    };
    const onUp = () => {
      setCallChatResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('oc-call-chat-resizing');
    };
    document.body.classList.add('oc-call-chat-resizing');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const onCallChatResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); setCallChatWidth((width) => Math.min(620, width + 16)); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); setCallChatWidth((width) => Math.max(280, width - 16)); }
    else if (event.key === 'Home') { event.preventDefault(); setCallChatWidth(280); }
    else if (event.key === 'End') { event.preventDefault(); setCallChatWidth(620); }
  };

  const uploadAttachment = async () => {
    if (!conversationId || uploading) return;
    setUploading(true);
    setUploadProgress(0);
    let unlistenProgress: (() => void) | undefined;
    try {
      unlistenProgress = await listen<number>('attachment-upload-progress', (event) => setUploadProgress(event.payload));
      const result = await invoke<AttachmentUploadResult | null>('attachments_upload', { conversationId });
      if (!result) return;
      await applyUploadedAttachment(result);
    } catch (error) {
      playSound('sendError');
      announce(String(error));
    } finally {
      unlistenProgress?.();
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const downloadAttachment = async (attachment: Attachment) => {
    try {
      const saved = await invoke<boolean>('attachments_download', {
        attachmentId: attachment.id,
        filename: attachment.originalFilename,
      });
      if (saved) announce(t('toast.fileSaved', { name: attachment.originalFilename }));
    } catch (error) {
      announce(String(error));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { setEmojiPickerOpen(false); return; }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); }
  };
  const peerName = peer?.displayName || peer?.username || t('peer.connecting');
  const peerStatus = peer?.status === 'dnd' ? 'do-not-disturb' : peer?.status === 'playing' ? 'playing' : peer?.status === 'online' ? 'online' : 'offline';
  const peerStatusLabel = peerStatus === 'do-not-disturb' ? t('peer.dnd') : peerStatus === 'playing' ? t('peer.playing') : peerStatus === 'online' ? t('peer.online') : t('peer.offline');
  const peerLastSeenLabel = peerStatus === 'online' ? '' : peer?.lastSeenAt ? new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(peer.lastSeenAt)) : '';
  // Inbox rows: server-side conversation summaries merged with the live
  // messages of the open chat. When the list endpoint is unavailable the
  // current conversation is still shown so the sidebar never goes blank.
  const avatarFor = (userId?: string | null): string | undefined => {
    if (!userId) return undefined;
    const cached = avatars[userId];
    if (cached) return cached;
    if (peer && userId === peer.id && peerAvatarUrl) return peerAvatarUrl;
    if (authUser && userId === authUser.id && ownAvatarUrl) return ownAvatarUrl;
    return undefined;
  };
  const inboxList = (() => {
    const activeLast: Message | undefined = messages[messages.length - 1];
    const rows = (conversations ?? []).map((item) => {
      const isActive = item.conversationId === conversationId;
      const preview = isActive && activeLast ? e2eeDisplayText(messagePreviewText(activeLast)) : conversationPreviewText(item.lastMessage);
      const stamp = isActive && activeLast ? activeLast.createdAt : (item.lastMessage?.createdAt ?? item.updatedAt ?? '');
      return { key: item.conversationId, peerId: item.peer.id, peer: item.peer, preview, stamp, time: stamp ? formatMessageTime(stamp) : '', isActive };
    });
    if (peer && !rows.some((row) => row.peerId === peer.id)) {
      rows.unshift({
        key: conversationId ?? 'current', peerId: peer.id, peer,
        preview: activeLast ? e2eeDisplayText(messagePreviewText(activeLast)) : '',
        stamp: activeLast?.createdAt ?? '', time: activeLast?.time ?? '', isActive: true,
      });
    }
    const needle = query.trim().toLowerCase();
    return rows
      .filter(row=>row.isActive||!chatHidden(authUser.id,row.key,row.preview?row.stamp:undefined)).filter((row) => !needle || (row.peer.displayName || '').toLowerCase().includes(needle) || (row.peer.username || '').toLowerCase().includes(needle))
      .sort((a,b) => Number(Boolean(preferencesRef.current[b.key]?.pinned)) - Number(Boolean(preferencesRef.current[a.key]?.pinned)) || b.stamp.localeCompare(a.stamp));
  })();

  const renderPinnedMessages=()=>(conversationId && (conversationPreferences[conversationId]?.pinnedMessageIds.length ?? 0)>0 && <div className="pinned-message-list" aria-label={t('chat.pinMessage')}>{(conversationPreferences[conversationId]?.pinnedMessageIds??[]).filter(id=>!messages.find(m=>m.id===id)?.messageLifecycle&&!pinPreviews[id]?.messageLifecycle).map(id=>{const loaded=messages.find(item=>item.id===id&&!item.deletedAt);const preview=pinPreviews[id];const text=loaded?messagePreview(loaded):preview?conversationPreviewText(preview):t(Object.prototype.hasOwnProperty.call(pinPreviews,id)?'chat.pinUnavailable':'chat.pinLoading');return <div className="pinned-message-row" key={id}><button type="button" className="oc-btn pinned-message-jump" title={text} disabled={!loaded&&(!hasMoreHistory||historyLoading)} onClick={()=>{if(loaded)document.getElementById('message-'+id)?.scrollIntoView({block:'center',behavior:'smooth'});else{setPendingPinJump({conversationId,messageId:id});loadOlderHistoryRef.current();}}}><Pin size={14}/><span className="pinned-message-text">{text}</span>{!loaded&&hasMoreHistory&&<ChevronDown size={14}/>}</button><button type="button" className="oc-btn pinned-message-unpin" title={t('chat.unpinMessage')} aria-label={t('chat.unpinMessage')} onClick={()=>void toggleMessagePin(id)}><PinOff size={14}/></button></div>;})}</div>);
  const scheduleLabel=(target:ScheduledTarget)=>target.kind==='direct'?(conversations?.find(item=>item.conversationId===target.conversationId)?.peer.displayName??(conversationId===target.conversationId?peerName:t('nav.messages'))):(communityScheduleEndpoint?.roomId===target.roomId?communityScheduleEndpoint.label:(locale==='ru'?'Сообщество':'Community'));
  const openScheduleEditor=()=>{if(!conversationId||!authUser||replyTarget||clipboardImage)return;setScheduleEditor({target:{kind:'direct',conversationId},label:peerName,initialText:draft,scope:scheduleScope});};
  const openScheduleView=()=>{setActiveView('scheduled');setPreferencesOpen(false);setAndroidDrawerOpen(false);setInboxOpen(false);void scheduled.refresh();};
  const saveSchedule=async(value:ScheduledDraft)=>{if(!scheduleEditor||scheduleEditor.scope!==scheduleScope)throw Error('Account changed');if(scheduleEditor.editing){await scheduled.edit(scheduleEditor.editing,value);}else{await scheduled.create(value);if(value.target.kind==='direct'&&conversationIdRef.current===value.target.conversationId){const initial=scheduleEditor.initialText;setDraft(current=>current===initial?'':current);}scheduleEditor.onSaved?.();}announce(locale==='ru'?'Расписание сохранено':'Schedule saved');};
  const renderChatComposer = () => <div className="composer-zone">{pendingForwardBanner()}{selectionBar()}
    {ttlSeconds!==null&&<TtlComposerChip seconds={ttlSeconds} onRemove={()=>{setTtlSeconds(null);protectedAttempt.current=null;}} onEdit={()=>setTtlDialog(true)}/>}
    <ReplyComposerTransition key={`${authUser?.id??''}:${conversationId??''}`} text={replyTarget?messagePreview(replyTarget):null} title={t('composer.replyTitle')} cancelLabel={t('composer.cancelReply')} onCancel={()=>{setReplyTarget(null);requestAnimationFrame(()=>inputRef.current?.focus());}}/>
    {clipboardImage && <div className="composer-clipboard-preview" role="status" aria-label={t('composer.clipboardAria')}>
      <img src={clipboardImage.previewUrl} alt={t('composer.clipboardAlt')} />
      <div className="composer-clipboard-preview-info"><strong>{clipboardImage.name}</strong><span>{formatBytes(clipboardImage.sizeBytes)} · {clipboardImage.mimeType}</span></div>
      <div className="composer-clipboard-preview-actions">
        <button type="button" className="is-send" title={t('composer.sendImage')} aria-label={t('composer.sendImage')} disabled={!conversationId || sendingClipboardImage || uploading} onClick={() => void sendClipboardImage()}>{sendingClipboardImage ? <LoaderCircle size={15} className="attachment-spinner" /> : <Send size={15} />}</button>
        <button type="button" title={t('composer.removeImage')} aria-label={t('composer.removeImageTitle')} disabled={sendingClipboardImage} onClick={clearClipboardImage}><X size={15} /></button>
      </div>
    </div>}
    <div className="composer-shell">
      <div className="composer-tools">
        <button type="button" className="composer-tool" aria-label={t('media.voice')} title={t('media.voice')} disabled={!conversationId || uploading||ttlSeconds!==null||protectedSending} onClick={()=>setRecordingKind('voice')}><Mic size={17}/></button>
        <button type="button" className="composer-tool" aria-label={t('media.video')} title={t('media.video')} disabled={!conversationId || uploading} onClick={()=>setRecordingKind('video')}><Video size={17}/></button>
        <button type="button" className="composer-tool" aria-label={t('composer.attach')} title={t('composer.attach')} onClick={() => void uploadAttachment()} disabled={!conversationId || uploading || sendingClipboardImage||ttlSeconds!==null||protectedSending}>{uploading ? <LoaderCircle size={17} className="attachment-spinner" /> : <Paperclip size={17} />}</button>
        <button type="button" className="composer-tool composer-tool--schedule" aria-label={locale==='ru'?'Запланировать сообщение':'Schedule a message'} title={locale==='ru'?'Запланировать сообщение':'Schedule a message'} disabled={!conversationId||Boolean(replyTarget)||Boolean(clipboardImage)||uploading||sending} onClick={()=>protectedCapability?setDeliveryOptions(true):openScheduleEditor()}><CalendarClock size={17}/></button>
        <span className="composer-emoji-wrap">
          <button type="button" className="composer-tool" aria-label={t('composer.chooseEmoji')} title={t('composer.emojiTitle')} aria-expanded={emojiPickerOpen} onClick={() => setEmojiPickerOpen((open) => !open)}><Smile size={17} /></button>
          {emojiPickerOpen && <div className="composer-emoji-picker" role="dialog" aria-label={t('composer.emojiPicker')}>{EMOJI_CHOICES.map((emoji) => <button type="button" key={emoji} aria-label={t('composer.emojiLabel', { emoji })} onClick={() => insertEmoji(emoji)}>{emoji}</button>)}</div>}
        </span>
      </div>
      <textarea ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} onPaste={(event) => {if(ttlSeconds!==null){if(event.clipboardData.files.length)event.preventDefault();return;}void handleClipboardPaste(event);}} placeholder={compactPlaceholder ? t('composer.placeholderCompact') : t('composer.placeholder')} rows={1} aria-label={t('composer.aria')} />
      <button type="button" className="composer-send" disabled={protectedSending||messagesLoading || (!draft.trim() && !clipboardImage) || sending || sendingClipboardImage || uploading || !conversationId} aria-label={t('composer.sendAria')} onClick={() => void send()}><Send size={16} /><span>{sending || sendingClipboardImage ? t('composer.sending') : t('common.send')}</span></button>
    </div>
    {uploading && <div className="attachment-upload-progress" role="status"><div><span>{t('composer.uploading')}</span><strong>{uploadProgress}%</strong></div><i><b style={{ width: `${uploadProgress}%` }} /></i></div>}
    <div className="composer-footnote"><span>{t('composer.footnoteEnter')}</span><span>{t('composer.footnoteShift')}</span><span className="composer-lock"><ShieldCheck size={12} /> {t('composer.footnotePrivate')}</span></div>
  </div>;

  const showNotifyPrompt = !isAndroidRuntime && !notifyPromptDismissed && activeView === 'chat' && !audioVideoSettingsOpen && !updatesOpen && !safetyOpen && !preferencesOpen;
  return <main className={`oc-workspace${infoOpen && !callChatVisible && !featureViewOpen ? ' oc-workspace--with-context' : ''}${callChatVisible ? ' oc-workspace--call-chat' : ''}${featureViewOpen ? ' oc-workspace--feature-view' : ''} ${isAndroidRuntime ? `oc-runtime--android android-screen--${androidSurface}${androidDrawerOpen ? ' android-drawer-open' : ''}` : 'oc-runtime--desktop'}`} data-android-screen={isAndroidRuntime ? androidSurface : undefined} onContextMenu={(event) => { if (!(event.target as HTMLElement).closest('.stream-message')) event.preventDefault(); }} onClick={() => { if (messageMenu && performance.now() >= suppressClickUntilRef.current) setMessageMenu(null);if(chatMenu)setChatMenu(null); }}>
    <WindowChrome />
    {preferencesOpen && <Modal
      title={t('account.title')}
      eyebrow="OPENCORD / ACCOUNT"
      description={t('account.subtitle')}
      closeLabel={t('common.close')}
      onClose={() => setPreferencesOpen(false)}
      size="xl"
      className="oc-dialog--account"
      padded={false}
      icon={<Settings2 size={20} />}
      titleDot={false}
    >
      <div className="account-window">
        <div className="account-main">
          <section className="account-hero">
            <div className="account-banner" style={ownBannerUrl ? { backgroundImage: `url(${ownBannerUrl})` } : undefined} />
            <div className="account-identity">
              <Avatar src={ownAvatarUrl ?? undefined} name={authUser.displayName} size="xl" />
              <div><strong>{authUser.displayName}</strong><DevBadge username={authUser.username} /><small>@{authUser.username}</small></div>
              <div className="account-media-actions">
                <button type="button" className="oc-btn" disabled={avatarUploading} onClick={() => void uploadAvatar()}>{avatarUploading ? t('common.loading') : t('profile.changeAvatar')}</button>
                <button type="button" className="oc-btn" disabled={bannerUploading} onClick={() => void uploadBanner()}>{bannerUploading ? t('common.loading') : t('profile.changeBanner')}</button>
              </div>
            </div>
          </section>
          <div className="account-columns">
            <div className="account-column">
              <form className="account-card" onSubmit={(event) => { event.preventDefault(); void saveProfile(); }}>
                <div className="account-card-head"><strong>{t('account.profileSection')}</strong><small>{t('account.profileHint')}</small></div>
                <label className="account-field"><span>{t('profile.displayName')}</span><input value={profileDraft} maxLength={64} onChange={(event) => setProfileDraft(event.target.value)} placeholder={t('profile.displayName')} /></label>
                <label className="account-field"><span>{t('profile.bio')}</span><textarea rows={3} maxLength={500} value={profileBioDraft} onChange={(event) => setProfileBioDraft(event.target.value)} placeholder={t('profile.bio')} /></label>
                <button type="submit" className="oc-btn oc-btn--primary" disabled={profileSaving || !profileDraft.trim() || (profileDraft.trim() === authUser.displayName && profileBioDraft.trim() === (authUser.bio ?? '') && showBioDraft === (authUser.showBio ?? true) && showAvatarDraft === (authUser.showAvatar ?? true) && showBannerDraft === (authUser.showBanner ?? true) && showLastSeenDraft === (authUser.showLastSeen ?? true))}>{profileSaving ? t('common.loading') : t('profile.save')}</button>
                {profileError && <p className="presence-error">{profileError}</p>}
              </form>
              <section className="account-card">
                <div className="account-card-head"><strong>{t('account.privacy')}</strong><small>{t('account.privacyHint')}</small></div>
                <div className="account-privacy-grid">
                  <label className="account-check"><input type="checkbox" checked={showBioDraft} onChange={(event) => setShowBioDraft(event.target.checked)} /><span>{t('profile.showBio')}</span></label>
                  <label className="account-check"><input type="checkbox" checked={showAvatarDraft} onChange={(event) => setShowAvatarDraft(event.target.checked)} /><span>{t('profile.showAvatar')}</span></label>
                  <label className="account-check"><input type="checkbox" checked={showBannerDraft} onChange={(event) => setShowBannerDraft(event.target.checked)} /><span>{t('profile.showBanner')}</span></label>
                  <label className="account-check"><input type="checkbox" checked={showLastSeenDraft} onChange={(event) => setShowLastSeenDraft(event.target.checked)} /><span>{t('profile.showLastSeen')}</span></label>
                </div>
              </section>
            </div>
            <div className="account-column">
              <section className="account-card account-links">
                <button type="button" className="account-link" onClick={() => { setPreferencesOpen(false); setPasswordOpen(true); setPasswordError(''); setPasswordDone(false); setRecoveryCodes([]); setRecoveryError(''); }}>
                  <span className="account-link-icon"><LockKeyhole size={17} /></span>
                  <span><strong>{t('password.change')}</strong><small>{t('account.passwordHint')}</small></span>
                  <ChevronRight size={16} />
                </button>
                <button type="button" className="account-link" onClick={() => { setPreferencesOpen(false); void openAudit(); }}>
                  <span className="account-link-icon"><ShieldCheck size={17} /></span>
                  <span><strong>{t('audit.title')}</strong><small>{t('account.auditHint')}</small></span>
                  <ChevronRight size={16} />
                </button>
                <button type="button" className="account-link" onClick={() => { setPreferencesOpen(false); setHistoryTransferOpen(true); }}>
                  <span className="account-link-icon"><Smartphone size={17} /></span>
                  <span><strong>{t('transfer.open')}</strong><small>{t('transfer.openHint')}</small></span>
                  <ChevronRight size={16} />
                </button>
                <button type="button" className="account-link" onClick={() => { setPreferencesOpen(false); openNotifications(); }}>
                  <span className="account-link-icon"><Bell size={17} /></span>
                  <span><strong>{t('presence.notificationSettings')}</strong><small>{t('account.notificationsHint')}</small></span>
                  <ChevronRight size={16} />
                </button>
                <div className="account-link account-language-row">
                  <span className="account-link-icon"><Settings2 size={17} /></span>
                  <span><strong>{t('language.label')}</strong></span>
                  <LanguageSwitch />
                </div>
              </section>
              <button type="button" className="account-signout" onClick={() => { setPreferencesOpen(false); void signOut(); }}><LogOut size={16} /> {t('nav.signOut')}</button>
            </div>
          </div>
        </div>
      </div>
    </Modal>}
    <div className={`oc-sheet-scrim${inboxDrawerOpen ? ' is-open' : ''}`} aria-hidden="true" onClick={() => { if (inboxDrawerOpen) setInboxOpen(false); }} />
    <div className={`oc-sheet-scrim${detailsDrawerOpen ? ' is-open' : ''}`} aria-hidden="true" onClick={() => { if (detailsDrawerOpen) setInfoOpen(false); }} />
    {isAndroidRuntime && androidSurface === 'list' && <header className="android-appbar">
      <button ref={androidMenuButtonRef} type="button" className="android-appbar-button" aria-label={t('android.openMenu')} aria-controls="oc-primary-rail" aria-expanded={androidDrawerOpen} onClick={() => { setActiveView('chat'); setPreferencesOpen(false); setAndroidDrawerOpen(true); }}><Menu size={22} /></button>
      <div className="android-appbar-title"><span>{t('android.chats')}</span><small>{wsConnected ? t('inbox.live') : t('inbox.reconnecting')}</small></div>
      <button type="button" className="android-appbar-button android-appbar-bell" aria-label={t('nav.notifications')} aria-expanded={notificationsOpen} onClick={toggleNotifications}><Bell size={20} />{notifications.some((item) => !item.read) && <i className="notification-badge" />}</button>
    </header>}
    {isAndroidRuntime && androidDrawerOpen && <div className="android-drawer-scrim" aria-hidden="true" onClick={() => setAndroidDrawerOpen(false)} />}
    {audioVideoSettingsOpen && <AudioVideoSettings inCall={voiceCall.call.status!=='idle'} activeMicTrack={voiceCall.activeMicTrack} callMedia={voiceCall.call.status!=='idle'?{connected:voiceCall.call.status==='connected',sharing:voiceCall.screenSharing,systemAudio:voiceCall.screenAudioEnabled,screenAudioAvailable:voiceCall.screenAudioAvailable,screenAudioVolume:voiceCall.screenAudioVolume,remoteScreenAudioActive:voiceCall.remoteScreenAudioActive,remoteScreenVolume:voiceCall.remoteScreenVolume,qualityLabel:voiceCall.screenQualityLabel,warning:voiceCall.screenAudioWarning,onSystemAudio:voiceCall.setScreenAudioEnabled,onScreenAudioVolume:voiceCall.changeScreenAudioVolume,onRemoteScreenVolume:voiceCall.changeRemoteScreenVolume}:undefined} devices={voiceCall.devices} audioInputId={voiceCall.audioInputId} audioOutputId={voiceCall.audioOutputId} videoInputId={voiceCall.videoInputId} remoteVolume={voiceCall.remoteVolume} callSoundsEnabled={voiceCall.callSoundsEnabled} callSoundsVolume={voiceCall.callSoundsVolume} audioProcessing={voiceCall.audioProcessing} videoQuality={voiceCall.videoQuality} onClose={() => setAudioVideoSettingsOpen(false)} onAudioInput={voiceCall.selectAudioInput} onAudioOutput={voiceCall.selectAudioOutput} onCamera={voiceCall.selectCamera} onVolume={voiceCall.changeRemoteVolume} onCallSoundsEnabled={voiceCall.setCallSoundsEnabled} onCallSoundsVolume={voiceCall.setCallSoundsVolume} playbackPreferences={playbackPreferences} onPlaybackPreference={updatePlaybackPreference} onProcessing={voiceCall.updateAudioProcessing} onQuality={voiceCall.changeVideoQuality} onRefresh={voiceCall.refreshDevices} onRecoverDevice={conversationId&&voiceCall.call.status==='idle'?openDeviceRecovery:undefined} />}
    {auditOpen && <AuditModal entries={auditEntries} loading={auditLoading} error={auditError} currentUserId={authUser.id} onClose={() => setAuditOpen(false)} />}
    {passwordOpen && <PasswordModal current={passwordCurrent} next={passwordNew} saving={passwordSaving} error={passwordError} done={passwordDone} busy={recoveryBusy} recoveryError={recoveryError} recoveryCodes={recoveryCodes} onCurrent={setPasswordCurrent} onNext={setPasswordNew} onSubmit={() => void changePassword()} onGenerate={() => void generateRecoveryCodes()} onClose={() => setPasswordOpen(false)} />}
    {updatesOpen && <UpdatesModal loading={updateLoading} error={updateError} check={updateCheck} downloading={updateDownloading} downloadPath={updateDownloadPath} downloadError={updateDownloadError} onCheck={() => void checkUpdates()} onDownload={() => void downloadUpdate()} onLaunch={() => void launchUpdate()} onClose={() => setUpdatesOpen(false)} />}
      {historyTransferOpen && <HistoryTransferModal onClose={() => setHistoryTransferOpen(false)} onImported={() => setConversationVersion((value) => value + 1)} />}
    {safetyResetConfirm && <Modal title={t('common.confirm')} closeLabel={t('common.close')} onClose={() => !safetyResetBusy && setSafetyResetConfirm(false)} size="sm" footer={<><button type="button" className="oc-btn" disabled={safetyResetBusy} onClick={() => setSafetyResetConfirm(false)}>{t('common.cancel')}</button><button type="button" className="oc-btn oc-btn--primary" disabled={safetyResetBusy} onClick={() => void resetE2eeSession()}>{t('common.confirm')}</button></>}><p>{t('safety.resetConfirm')}</p></Modal>}
    {safetyResetDone && <Modal title="OpenCord" closeLabel={t('common.close')} onClose={() => setSafetyResetDone(false)} size="sm"><p>{t('safety.resetDone')}</p></Modal>}
    {deviceRecoveryTarget&&currentDeviceRecovery(deviceRecoveryTarget)&&<DeviceRecoveryModal key={deviceRecoveryTarget.accountId+'|'+deviceRecoveryTarget.conversationId+'|'+deviceRecoveryTarget.epoch} accountId={deviceRecoveryTarget.accountId} conversationId={deviceRecoveryTarget.conversationId} isCurrent={()=>currentDeviceRecovery(deviceRecoveryTarget)} onClose={()=>setDeviceRecoveryTarget(null)} onPrepared={result=>finishDeviceRecovery(deviceRecoveryTarget,result)}/>}
    {safetyOpen && <SafetyModal loading={safetyLoading} error={safetyError} code={safetyCode} protocol={safetyProtocol} onReset={() => { setSafetyOpen(false); setSafetyResetConfirm(true); }} onRecoverDevice={conversationId&&voiceCall.call.status==='idle'?openDeviceRecovery:undefined} onClose={() => setSafetyOpen(false)} />}
    <nav ref={androidRailRef} tabIndex={-1} id="oc-primary-rail" className="icon-rail" aria-label={t('nav.main')} aria-hidden={isAndroidRuntime && !androidDrawerOpen ? true : undefined} inert={isAndroidRuntime && !androidDrawerOpen ? true : undefined} onClick={(event) => { if (isAndroidRuntime && (event.target as HTMLElement).closest('button')) setAndroidDrawerOpen(false); }}>
      <div className="rail-brand" role="img" aria-label="OpenCord"><img className="oc-logo-img" src="/opencord-icon.png" alt="" /></div>
      <div className="rail-group">
        <button type="button" className={`rail-item${activeView === 'chat' ? ' rail-item--active' : ''}`} aria-label={t('nav.messages')} title={t('nav.messages')} aria-current={activeView === 'chat' ? 'page' : undefined} onClick={() => { setActiveView('chat'); if (isAndroidRuntime) { setInfoOpen(false); setAndroidScreen('list'); setAndroidDrawerOpen(false); } else if (inboxSheetModal) { setInfoOpen(false); setInboxOpen(true); } }}><MessageCircle size={19} /><i /></button>
        <button type="button" className={`rail-item${notificationsOpen ? ' rail-item--active' : ''}`} aria-label={t('nav.notifications')} title={t('nav.notifications')} aria-expanded={notificationsOpen} onClick={toggleNotifications}><Bell size={19} />{notifications.some((item) => !item.read) && <i className="notification-badge" />}</button>
      </div>
      <div className="rail-bottom">
        <button type="button" className={`rail-item${activeView === 'friends' ? ' rail-item--active' : ''}`} aria-label={t('friends.title')} title={t('friends.title')} onClick={() => void openFriends()}><Users size={18} /></button>
        <button type="button" className={`rail-item${activeView === 'community' ? ' rail-item--active' : ''}`} aria-label={t('nav.communities')} title={t('nav.communities')} onClick={openCommunity}><Radio size={18} /></button>
        <button type="button" className={`rail-item${activeView==='scheduled'?' rail-item--active':''}`} aria-label={locale==='ru'?'Запланированные сообщения':'Scheduled messages'} title={locale==='ru'?'Запланированные сообщения':'Scheduled messages'} aria-current={activeView==='scheduled'?'page':undefined} onClick={openScheduleView}><CalendarClock size={18}/></button>
        <button type="button" className={`rail-item${updatesOpen ? ' rail-item--active' : ''}`} aria-label={t('updates.title')} title={t('updates.title')} disabled={updateLoading} onClick={() => void checkUpdates()}><Download size={18} /></button>
        <button type="button" className={`rail-item${safetyOpen ? ' rail-item--active' : ''}`} aria-label={t('safety.title')} title={t('safety.title')} disabled={safetyLoading} onClick={() => void showSafetyNumber()}><ShieldCheck size={18} /></button>
        <button type="button" className={`rail-item${audioVideoSettingsOpen ? ' rail-item--active' : ''}`} aria-label={t('nav.settings')} title={t('nav.settings')} onClick={() => setAudioVideoSettingsOpen(true)}><Settings2 size={19} /></button>
        <div className="rail-statuses" role="group" aria-label={t('presence.myStatus')}>
          {[
            { id: 'online', label: t('presence.online'), hint: t('presence.available') },
            { id: 'busy', label: t('presence.busy'), hint: t('presence.muteNotifications') },
            { id: 'offline', label: t('presence.invisible'), hint: t('presence.showOffline') },
          ].map((item) => <button type="button" key={item.id} className={`rail-status rail-status--${item.id}${presence === item.id ? ' is-active' : ''}`} aria-label={item.label} aria-pressed={presence === item.id} title={`${item.label} — ${item.hint}`} onClick={() => void changePresence(item.id)}><StatusIndicator status={item.id === 'offline' ? 'invisible' : presenceTone(item.id === 'busy' ? 'dnd' : item.id)} label={item.label} /><span className="rail-status-label">{item.label}</span></button>)}
        </div>
        <span className="rail-divider" aria-hidden="true" />
        {isAndroidRuntime && <button type="button" className={`rail-profile${preferencesOpen ? ' rail-profile--active' : ''}`} aria-label={t('nav.profile')} title={`${authUser.displayName} · ${presence}`} onClick={() => setPreferencesOpen((value) => !value)}><Avatar src={ownAvatarUrl ?? undefined} name={authUser.displayName} fallback={authUser.displayName.slice(0, 2).toUpperCase()} size="sm" /></button>}
        <button type="button" className="rail-item" aria-label={t('nav.signOut')} title={t('nav.signOut')} disabled={authBusy} onClick={signOut}><LogOut size={17} /></button>
      </div>
    </nav>

    <aside ref={inboxPanelRef} id="oc-inbox-panel" tabIndex={-1} className={`inbox-panel oc-sheet${inboxSheetModal ? ' oc-sheet--overlay' : ''}${inboxOpen ? ' inbox-panel--open' : ''}`} aria-label={t('inbox.conversations')} aria-hidden={inboxSheetModal && !inboxOpen ? true : undefined} inert={inboxSheetModal && !inboxOpen ? true : undefined}>
      {inboxSheetModal && <button type="button" className="oc-sheet-close" aria-label={t('common.close')} title={t('common.close')} onClick={() => setInboxOpen(false)}><X size={16} /></button>}
      {inboxSheetModal && <div className="oc-sheet-grip oc-sheet-grip--inbox" aria-hidden="true" title={t('sheet.dragToClose')} {...inboxDrag} />}
      {!isAndroidRuntime && <div className="pc-sidebar-head">
        <div className="pc-sidebar-workspace">
          <div><strong>OpenCord</strong><small>{t('inbox.privateWorkspace')}</small></div>
        </div>
        <div className="pc-channel-title"><span aria-hidden="true">#</span><strong>{t('inbox.directMessages')}</strong></div>
      </div>}
      <label className="conversation-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('inbox.search')} aria-label={t('inbox.search')} /></label>
      <div className="conversation-list-label"><span>{t('inbox.recent')}</span><span>{String(inboxList.length).padStart(2, '0')}</span></div>
      {inboxList.length ? <div className="conversation-list">
        {inboxList.map((item) => {
          const tone = presenceTone(item.peer.status);
          const itemName = item.peer.displayName || item.peer.username || t('peer.connecting');
          const openItem = () => {
            if (!item.isActive || messagesLoading) { void openFriendChat(item.peerId); return; }
            if(voiceCall.call.status!=='idle')setCallChatOpen(true);
            setActiveView('chat');
            if (inboxSheetModal) setInboxOpen(false);
            if (isAndroidRuntime) { setAndroidScreen('chat'); setAndroidDrawerOpen(false); setPreferencesOpen(false); }
          };
          return <button key={item.key} type="button" className={'conversation-card' + (item.isActive ? ' conversation-card--active' : '')} aria-current={item.isActive ? 'page' : undefined} onClick={openItem} onContextMenu={event=>{event.preventDefault();event.stopPropagation();if(item.key!=='current')setChatMenu({id:item.key,peerName:itemName,x:event.clientX,y:event.clientY});}}>
            <div className="conversation-card-avatar"><Avatar src={avatarFor(item.peerId)} name={itemName} size="md" status={tone} showStatus={false} /></div>
            <div className="conversation-card-main"><div className="conversation-card-title"><strong>{itemName}</strong>{conversationPreferences[item.key]?.pinned && <Pin size={12} aria-label={t('chat.pinnedChat')} />}<DevBadge username={item.peer.username} /><time>{item.time}</time></div><p>{item.preview || t('inbox.noMessages')}</p><div className="conversation-card-status"><StatusIndicator status={tone} label={presenceLabel(tone)} />{presenceLabel(tone)}</div></div>
          </button>;
        })}
      </div> : <div className="inbox-empty"><Search size={18} /><span>{t('inbox.notFound')}</span></div>}
      {showNotifyPrompt && <section className="pc-notify-prompt" aria-label={t('onboarding.notifyTitle')}>
        <div className="pc-notify-icon"><Bell size={17} /></div>
        <div className="pc-notify-copy"><strong>{t('onboarding.notifyTitle')}</strong><p>{t('onboarding.notifyBody')}</p></div>
        <div className="pc-notify-actions">
          <button type="button" className="pc-notify-skip" onClick={dismissNotifyPrompt}>{t('onboarding.notifyLater')}</button>
          <button type="button" className="pc-notify-allow" onClick={() => { dismissNotifyPrompt(); openNotifications(); }}>{t('onboarding.notifySettings')}</button>
        </div>
        <Hand size={26} className="pc-notify-hand" aria-hidden="true" />
      </section>}
      <div className="inbox-footer"><div className="footer-plan"><ShieldCheck size={16} /><span>{wsConnected ? t('inbox.live') : t('inbox.reconnecting')}</span><span className={wsConnected ? "secure-dot" : "secure-dot secure-dot--offline"} /></div><button type="button" className="footer-user" title={t('account.open')} aria-label={t('account.open')} onClick={() => setPreferencesOpen(true)}><Avatar src={ownAvatarUrl ?? undefined} name={authUser.displayName} fallback={authUser.displayName.slice(0, 2).toUpperCase()} size="md" status={presence === 'offline' ? 'invisible' : presence === 'busy' ? 'do-not-disturb' : presenceTone(authUser.status)} /><div><strong>{authUser.displayName}</strong><DevBadge username={authUser.username} /><span>{t(presence === 'online' ? 'presence.online' : presence === 'busy' ? 'presence.busy' : 'presence.invisible')}</span></div><ChevronDown size={15} /></button></div>
    </aside>

    <section className={`conversation-stage${featureViewOpen ? ' conversation-stage--feature' : ''}`} aria-label={featureViewOpen ? undefined : t('chat.stageAria', { name: peerName })}>
      {communityMounted && <SurfaceHost active={featureViewOpen && activeView === 'community'}><P2PView visible={featureViewOpen&&activeView==="community"} key={authUser.id+":"+authEpochRef.current} account={{ id: authUser.id, username: authUser.username, displayName: authUser.displayName }} friends={friendsOverview?.friends??[]} controls={communityReceipts} selectedInviteId={selectedCommunityInvite} onSelectedInviteHandled={messageId=>setSelectedCommunityInvite(current=>current===messageId?null:current)} onControlsChanged={()=>void reloadCommunityControls()} protectedCaptureReady={captureReady} playbackPreferences={sequencePreferences} directMediaActive={voiceCall.call.status!=='idle'} onProtectedExposureNeeded={setCommunityProtected} onLocalCaptureChanged={setCommunityCapture} onForwardEndpoint={setForwardCommunity} onForwardRequest={requestForward} onMessageCopyFeedback={success=>announce(t(success?'toast.messageCopied':'toast.messageCopyFailed'))} onScheduleEndpoint={setCommunityScheduleEndpoint} onScheduleRequest={(roomId,label,text,onSaved)=>setScheduleEditor({target:{kind:'community',roomId,channelId:null},label,initialText:text,scope:scheduleScope,onSaved})} onClose={() => setActiveView('chat')} /></SurfaceHost>}
      {featureViewOpen && activeView === 'scheduled' && <SurfaceHost active><ScheduledMessagesView items={scheduled.items} loading={scheduled.loading} loadError={scheduled.loadError} onRefresh={()=>void scheduled.refresh()} targetLabel={scheduleLabel} onBack={()=>setActiveView('chat')} onEdit={item=>setScheduleEditor({target:item.target,label:item.targetLabel||scheduleLabel(item.target),initialText:item.text,editing:item,scope:scheduleScope})} onPause={item=>scheduled.setState(item,'paused')} onResume={item=>scheduled.setState(item,'active')} onCancel={item=>scheduled.setState(item,'cancelled')} onDelete={scheduled.remove} /></SurfaceHost>}
      {featureViewOpen && activeView === 'friends' && <SurfaceHost active><FriendsView ownUsername={authUser.username} overview={friendsOverview} query={friendsQuery} results={friendsResults} error={friendsError} loading={friendsLoading} onQuery={setFriendsQuery} onSearch={() => void searchFriends()} onAction={(command, userId) => void friendAction(command, userId)} onQrUsername={username=>void addQrFriend(username)} avatarFor={avatarFor} onClose={() => setActiveView('chat')} /></SurfaceHost>}
      {featureViewOpen && activeView === 'notifications' && <SurfaceHost active><NotificationsView notifications={notifications} notifyMessages={notifyMessages} notifyCalls={notifyCalls} notifySounds={notifySounds} soundPreferences={uiSoundPreferences} onUpdateNotification={updateNotification} onVolume={setUiSoundVolume} onCategory={setUiSoundCategory} onMarkRead={markNotificationsRead} onOpen={(item)=>{setNotifications(items=>items.map(previous=>previous.id===item.id?{...previous,read:true}:previous));if(item.kind==='friend')void openFriends();else if(item.kind==='update')void checkUpdates();else {const chat=conversations?.find(row=>row.conversationId===item.conversationId);if(chat)void openFriendChat(chat.peer.id);}}} onClose={() => setActiveView('chat')} /></SurfaceHost>}
      <header className="stage-header">
        {isAndroidRuntime && <button type="button" className="android-back" aria-label={t('android.backToChats')} onClick={() => { setAndroidScreen('list'); setAndroidDrawerOpen(false); setInboxOpen(false); setInfoOpen(false); }}><ArrowLeft size={20} /></button>}
        {inboxSheetModal && <button ref={inboxTriggerRef} type="button" className={`stage-action stage-conversations${inboxOpen ? ' stage-action--selected' : ''}`} aria-label={t('inbox.conversations')} title={t('inbox.conversations')} aria-controls="oc-inbox-panel" aria-expanded={inboxOpen} onClick={() => { setInfoOpen(false); setInboxOpen((value) => !value); }}><PanelLeft size={18} /></button>}
        {!isAndroidRuntime && <span className="pc-dm-glyph" aria-hidden="true">@</span>}
        <button type="button" className="stage-identity stage-profile-trigger" aria-label={`${t('profile.viewPeer')}: ${peerName}`} title={t('profile.viewPeer')} aria-haspopup="dialog" disabled={!peer} onClick={() => void openPeerProfile()}><span className="stage-avatar"><Avatar src={peerAvatarUrl ?? undefined} name={peerName} size="md" status={peerStatus} showStatus={false} /></span><span className="stage-id-text"><span className="stage-name"><span className="stage-peer-name">{peerName}</span><DevBadge username={peer?.username} />{officialRoleOwner === authUser?.id && rolesForUsername(peer?.username).length > 0 && <span className="verified-mark" title={t("peer.officialRole")} aria-label={t("peer.officialRole")}><Check size={10} /></span>}</span><span className="stage-presence"><StatusIndicator status={peerStatus} label={peerStatusLabel} />{peerStatusLabel}{peerLastSeenLabel ? <> <span className="presence-separator">·</span> {t('peer.lastSeen', { time: peerLastSeenLabel })}</> : null} <span className="presence-separator">·</span> {peer?.username || t('peer.privateContact')}</span></span></button>
        <div className="stage-actions"><button className="stage-action" aria-label={t('chat.startCall')} title={t('chat.startCall')} disabled={voiceCall.call.status !== 'idle'} onClick={() => void voiceCall.start()}><Phone size={17} /></button><button type="button" className="stage-action" aria-label={t(conversationId && conversationPreferences[conversationId]?.pinned ? 'chat.unpinChat' : 'chat.pinChat')} title={t(conversationId && conversationPreferences[conversationId]?.pinned ? 'chat.unpinChat' : 'chat.pinChat')} disabled={!conversationId} onClick={() => void toggleConversationPin()}>{conversationId && conversationPreferences[conversationId]?.pinned ? <PinOff size={16}/> : <Pin size={16}/>}</button><button type="button" className="stage-action" title={t('chat.clearHistory')} aria-label={t('chat.clearHistory')} disabled={!conversationId} onClick={() => conversationId&&setClearConfirm({id:conversationId,peerName,mode:'choose'})}><Trash2 size={16}/></button><button type="button" className="stage-action" aria-label={t('gallery.title')} title={t('gallery.title')} disabled={!conversationId} onClick={()=>conversationId&&setGallery({conversationId,ownerId:authUser.id,mode:'all'})}><Paperclip size={16}/></button><span className="stage-action-divider" /><button ref={detailsTriggerRef} className={infoOpen ? 'stage-action stage-action--selected' : 'stage-action'} aria-label={t('chat.toggleDetails')} title={t('chat.toggleDetails')} aria-controls="oc-details-panel" aria-expanded={infoOpen} onClick={() => { setInboxOpen(false); setInfoOpen((value) => !value); }}><Info size={18} /></button></div>
      </header>
      {voiceCall.call.status==='idle'&&renderPinnedMessages()}
      {voiceCall.call.status !== 'idle' ? <div ref={callStageEntranceRef} className={`call-stage${callChatOpen ? ' is-chat-open' : ''}`}>
        <div className="call-stage-main">
          <CallPanel avatarUrl={voiceCall.call.peerId === peer?.id ? peerAvatarUrl : avatarFor(voiceCall.call.peerId)} isAndroidRuntime={isAndroidRuntime} contactName={voiceCall.call.peerId === peer?.id ? peerName : conversations?.find(item => item.peer.id === voiceCall.call.peerId)?.peer.displayName || t('peer.privateContact')} status={voiceCall.call.status} error={voiceCall.call.error} muted={voiceCall.muted} cameraEnabled={voiceCall.cameraEnabled} remoteHasVideo={voiceCall.remoteHasVideo} cameraWarning={voiceCall.cameraError} screenSharing={voiceCall.screenSharing} screenAudioEnabled={voiceCall.screenAudioEnabled} screenAudioVolume={voiceCall.screenAudioVolume} screenAudioAvailable={voiceCall.screenAudioAvailable} screenAudioWarning={voiceCall.screenAudioWarning} screenQualityLabel={voiceCall.screenQualityLabel} pingMs={voiceCall.pingMs} remoteScreenActive={remoteScreenActive} remoteScreenAudioActive={voiceCall.remoteScreenAudioActive} remoteScreenVolume={voiceCall.remoteScreenVolume} remoteVolume={voiceCall.remoteVolume} onRemoteVolumeChange={voiceCall.changeRemoteVolume} onRemoteScreenVolumeChange={voiceCall.changeRemoteScreenVolume} remoteScreenAudioRef={voiceCall.remoteScreenAudioRef} chatOpen={callChatOpen} unreadChatCount={callChatUnread} onScreenAudioEnabledChange={voiceCall.setScreenAudioEnabled} onScreenAudioVolumeChange={voiceCall.changeScreenAudioVolume} remoteAudioRef={voiceCall.remoteAudioRef} remoteVideoRef={voiceCall.remoteVideoRef} localVideoRef={voiceCall.localVideoRef} onAccept={() => void voiceCall.accept()} onReject={() => void voiceCall.reject()} onToggleMute={voiceCall.toggleMute} onToggleCamera={() => void voiceCall.toggleCamera()} onToggleScreenShare={() => { if(directCapturePending)return; if(captureNeeded&&!voiceCall.screenSharing){announce(locale==='ru'?'Закройте защищённое содержимое перед демонстрацией.':'Hide protected content before sharing your screen.');return;} if (voiceCall.screenSharing) void voiceCall.stopScreenShare(); else {setDirectCapturePending(true);void voiceCall.startScreenShare().catch((error) => announce(error instanceof Error ? error.message : String(error))).finally(()=>setDirectCapturePending(false));} }} onToggleChat={toggleCallChat} onOpenSettings={()=>setAudioVideoSettingsOpen(true)} settingsOpen={audioVideoSettingsOpen} onEndCall={() => void voiceCall.end()} remotePhase={remotePhase} remoteGranted={remoteGranted} remoteIncoming={remoteIncoming} remoteSelection={remoteSelection} remoteFileBusy={uploading} onRemoteRequest={() => void requestRemoteControl()} onRemoteStop={() => void stopRemoteControl()} onRemoteSelectionChange={(key, enabled) => setRemoteSelection((current) => ({ ...current, [key]: enabled && remoteIncoming?.permissions[key] === true }))} onRemoteAllow={() => void grantRemoteControl()} onRemoteDeny={() => void denyRemoteControl()} onRemoteSendFile={() => { if (voiceCall.call.conversationId === conversationId) void uploadAttachment(); else announce(t('call.err.switchDuringCall')); }} onRemoteInput={sendRemoteInput} />
        </div>
        {callChatOpen && <>
          <div className={`call-chat-resizer${callChatResizing ? ' is-dragging' : ''}`} role="separator" aria-label={t('chat.resizeChat')} aria-orientation="vertical" aria-valuemin={280} aria-valuemax={620} aria-valuenow={callChatWidth} tabIndex={0} onPointerDown={beginCallChatResize} onKeyDown={onCallChatResizeKeyDown} />
          <CallChatPanel avatarUrl={peerAvatarUrl} contactName={peerName} width={callChatWidth} messages={visibleMessages} messagesLoading={messagesLoading} messagesError={localizeError(messagesError)} arrivalIds={arrivalMotion.ids} onArrivalFinish={arrivalMotion.finish} onOpenProfile={peer ? () => void openPeerProfile() : undefined} currentUserId={authUser.id} attachmentsByMessage={attachmentsByMessage} attachmentPreviews={attachmentPreviews} bindPlayback={bindPlayback} scrollRef={callChatScrollRef} composer={renderChatComposer()} pinnedMessages={renderPinnedMessages()} renderCommunityMessage={m=>renderProtected(m)??renderCommunityMessage(m)} onClose={closeCallChat} onMessageContextMenu={openMessageMenu} onReply={beginReply} selectedIds={selectedIds} onSelect={selectMessage} canCopy={canCopyMessage} canSelect={message=>Boolean(mayForward(message))} onCopy={message=>void copyMessage(message)} onReaction={(message, emoji) => void toggleReaction(message, emoji)} onDownloadAttachment={(attachment) => void downloadAttachment(attachment)} onPreviewAttachment={(url, name) => setSelectedPreview({ url, name })} />
        </>}
      </div> : <>
        <div className="stage-scroll" ref={scrollRef} aria-live="polite" onAnimationEnd={event=>{if(event.animationName==='oc-060-arrival'&&event.target instanceof HTMLElement){const id=event.target.closest('article')?.id;if(id?.startsWith('message-'))arrivalMotion.finish(id.slice(8));}}} onScroll={(event) => { const element = event.currentTarget; nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48; }}>
          <div className="day-marker"><span /> <b>{messages.length ? formatMessageDate(messages[0].createdAt) : t('chat.dayFallback')}</b> <span /></div>
          <div className="chat-intro"><div className="intro-kicker">{t('chat.introKicker')} <span>— {t('chat.introKickerSuffix')}</span></div><h2>{messages.length ? <>{t('chat.introTitleLine1')}<br /><em>{t('chat.introTitleLine2')}</em></> : <>{t('chat.introTitleEmptyLine1')}<br /><em>{t('chat.introTitleEmptyLine2')}</em></>}</h2><p>{messages.length ? t('chat.introText', { name: peerName }) : t('chat.introTextEmpty', { name: peerName })}</p></div>
          {hasMoreHistory && !messagesLoading && <button type="button" className="load-older-button" disabled={historyLoading} onClick={() => loadOlderHistoryRef.current()}>{historyLoading ? t('common.loading') : t('chat.loadOlder')}</button>}<div ref={messageStreamEntranceRef} className="message-stream">{conversationId && conversationPreferences[conversationId]?.clearedAt && messages.some(message=>isE2eeUndecryptableText(message.text)) && <div className="clear-recovery-banner" role="status"><ShieldCheck size={18}/><span>{t('chat.clearRecoveryHint')}</span><button type="button" className="oc-btn" onClick={()=>void showSafetyNumber()}>{t('safety.title')}</button></div>}{messagesLoading && <div className="message-state">{t('chat.loadingConversation')}</div>}{messagesError && <div className="message-state message-state--error">{localizeError(messagesError)}</div>}{!messagesLoading && !messagesError && !needsFriend && messages.length === 0 && <div className="message-state">{t('chat.noMessagesYet')}</div>}{needsFriend && !messages.length && <div className="message-state message-state--friend">{t('chat.needsFriend')} <button type="button" className="oc-btn" onClick={() => setActiveView('friends')}>{t('chat.openFriends')}</button></div>}{visibleMessages.map((message, index) => <article key={message.id} id={`message-${message.id}`} className={`stream-message${selectedIds?.includes(message.id)?' is-multi-selected':''}${message.mine ? ' stream-message--mine' : ''}${message.pending ? ' stream-message--pending' : ''}`} onMouseEnter={() => setDismissedHoverActionsFor(null)} onMouseLeave={() => setDismissedHoverActionsFor((current) => current === message.id ? null : current)} onContextMenu={(event) => openMessageMenu(event, message)} onPointerDown={(event) => startMessageLongPress(event, message)} onPointerMove={moveMessageLongPress} onPointerUp={cancelMessageLongPress} onPointerCancel={cancelMessageLongPress} onPointerLeave={cancelMessageLongPress}>
            {selectedIds!==null&&mayForward(message)&&<SelectionToggle checked={selectedIds.includes(message.id)} onChange={()=>selectMessage(message)}/>} {message.mine ? <Avatar src={ownAvatarUrl ?? undefined} name={authUser.displayName} size="sm" className="stream-avatar" /> : <button type="button" className="stream-avatar stream-avatar-trigger" onPointerDown={event=>event.stopPropagation()} aria-label={t('profile.viewPeer') + ': ' + peerName} title={t('profile.viewPeer')} aria-haspopup="dialog" disabled={!peer} onClick={() => void openPeerProfile()}><Avatar src={peerAvatarUrl ?? undefined} name={peerName} size="sm" /></button>}
            <div className={'stream-message-body' + (arrivalMotion.ids.has(message.id) ? ' oc-message-arrival' : '')}>{!message.messageLifecycle&&message.replyToMessageId && (() => { const original = messages.find((item) => item.id === message.replyToMessageId); const author = message.replyToAuthor || (original ? (original.mine ? authUser.displayName : peerName) : t('chat.originalMessage')); const preview = e2eeDisplayText(message.replyToContent ?? (original ? messagePreview(original) : t('chat.originalUnavailable'))); return <div className="message-reply-preview"><Reply size={12}/><span className="message-reply-content"><b>{author}</b><span>{preview}</span></span></div>; })()}{(index === 0 || messages[index - 1]?.mine !== message.mine) && <div className="stream-author">{message.mine ? authUser.displayName : peerName} <span>·</span> <time>{message.time}</time></div>}{((!message.messageLifecycle?(attachmentsByMessage[message.id]?.length??0):0)) > 0 ? <div className="attachment-list">{attachmentsByMessage[message.id]?.map((attachment) => {
              const isImage = attachment.mimeType.startsWith('image/');
              const isVideo = attachment.mimeType.startsWith('video/');
              const isAudio = attachment.mimeType.startsWith('audio/');
              const AttachmentIcon = isImage ? FileImage : isVideo ? Film : File;
              const preview = attachmentPreviews[attachment.id];
              return <div className={`attachment-card${preview || isDeferredRecordedVideo(attachment) ? ' attachment-card--preview' : ''}`} key={attachment.id}>
                {preview && isImage ? <button className="attachment-image-preview" onClick={() => setSelectedPreview({ url: preview, name: attachment.originalFilename })} title={t('chat.openImage')}>
                  <img src={preview} alt={attachment.originalFilename} loading="lazy" />
                </button> : preview && isVideo ? <MediaPlayer className="attachment-video-preview" src={preview} kind="video" label={attachment.originalFilename} playback={bindPlayback(attachment)}/> : preview && isAudio ? <MediaPlayer className="attachment-audio-preview" src={preview} kind="audio" label={attachment.originalFilename} playback={bindPlayback(attachment)}/> : isDeferredRecordedVideo(attachment) ? <DeferredRecordedVideo attachment={attachment} accountId={authUser.id} playback={bindPlayback(attachment)}/> : <span className="attachment-icon"><AttachmentIcon size={20} /></span>}
                <span className="attachment-info"><strong title={attachment.originalFilename}>{attachment.originalFilename}</strong><small>{formatBytes(attachment.sizeBytes)} · {isImage ? t('chat.kind.image') : isVideo ? t('chat.kind.video') : t('chat.kind.file')}{(isImage || isVideo) && !preview && !isDeferredRecordedVideo(attachment) && attachment.sizeBytes > 20 * 1024 * 1024 ? ` · ${t('chat.previewUnavailable')}` : ''}</small></span>
                <button className="attachment-download" title={t('chat.downloadFile')} aria-label={t('chat.downloadNamed', { name: attachment.originalFilename })} onClick={() => void downloadAttachment(attachment)}><Download size={16} /></button>
              </div>;
            })}</div> : !message.messageLifecycle&&editingMessageId === message.id ? <form className="message-edit-form" onSubmit={(event) => { event.preventDefault(); void saveEdit(); }}><textarea value={editingDraft} autoFocus onChange={(event) => setEditingDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { setEditingMessageId(null); setEditingDraft(''); } }} /><div><button type="button" onClick={() => { setEditingMessageId(null); setEditingDraft(''); }}>{t('common.cancel')}</button><button type="submit" disabled={!editingDraft.trim()}>{t('chat.save')}</button></div></form> : renderProtected(message) ?? renderCommunityMessage(message) ?? <div className={`stream-bubble${message.deletedAt ? ' stream-bubble--deleted' : ''}`} onContextMenu={(event) => openMessageMenu(event, message)}><ForwardedLabel metadata={message.forwarded}/> {e2eeDisplayText(message.text)}</div>}{message.reactions.length > 0 && <div className="message-reactions">{Object.entries(message.reactions.reduce<Record<string, { count: number; mine: boolean }>>((acc, reaction) => { const item = acc[reaction.emoji] || { count: 0, mine: false }; item.count += 1; item.mine = item.mine || reaction.userId === authUser.id; acc[reaction.emoji] = item; return acc; }, {})).map(([emoji, data]) => <button key={emoji} className={`message-reaction${data.mine ? ' message-reaction--mine' : ''}`} onClick={() => void toggleReaction(message, emoji)} title={t('chat.reactionToggle')}>{emoji}<span>{data.count}</span></button>)}</div>}
              <div hidden={Boolean(message.messageLifecycle)} className={`message-hover-actions${dismissedHoverActionsFor === message.id ? ' message-hover-actions--dismissed' : ''}`}><button title={t('chat.reply')} aria-label={t('chat.reply')} onClick={(event) => { event.currentTarget.blur(); setDismissedHoverActionsFor(message.id); beginReply(message); }}><Reply size={13}/></button>{canCopyMessage(message)&&<button type="button" title={t('chat.copyMessage')} aria-label={t('chat.copyMessage')} data-testid="copy-message" onClick={()=>void copyMessage(message)}><Copy size={13}/></button>}{['👍','❤️','😂'].map((emoji) => <button key={emoji} title={t('chat.reactionLabel', { emoji })} aria-label={t('chat.reactionLabel', { emoji })} onClick={(event) => { event.currentTarget.blur(); setDismissedHoverActionsFor(message.id); void toggleReaction(message, emoji); }}>{emoji}</button>)}</div>
              <div className="stream-meta"><time>{message.time}</time>{message.editedAt && !message.deletedAt && <span className="message-edited-label">{t('chat.edited')}</span>}{message.mine && !message.deletedAt && (message.pending ? <span className="message-receipt-state">{t('chat.pending')}</span> : <span className="message-receipt-state">{message.receipts.some((receipt) => receipt.readAt) ? t('chat.read') : message.receipts.some((receipt) => receipt.deliveredAt) ? t('chat.delivered') : t('chat.sent')}</span>)}</div></div>
          </article>)}</div>
        </div>
        {renderChatComposer()}
      </>}
    </section>

    {peerProfile && <PeerProfileModal profile={peerProfile} avatarUrl={peerAvatarUrl} bannerUrl={peerBannerUrl} error={peerProfileError} onClose={closePeerProfile} />}
    <aside ref={detailsPanelRef} id="oc-details-panel" tabIndex={-1} className={`context-panel oc-sheet${detailsModal ? ' oc-sheet--overlay' : ''}${infoOpen ? ' context-panel--open' : ''}`} role={detailsModal ? 'dialog' : undefined} aria-modal={detailsModal && infoOpen && !callChatVisible ? true : undefined} aria-label={t('chat.details')} aria-hidden={!infoOpen} inert={!infoOpen ? true : undefined}>
      {detailsModal && <div className="oc-sheet-grip oc-sheet-grip--details" aria-hidden="true" title={t('sheet.dragToClose')} {...detailsDrag} />}
      <div className="context-scroll">
      <div className="context-header"><span>{t('chat.details')}</span><button className="plain-icon" aria-label={t('common.close')} onClick={() => setInfoOpen(false)}><X size={16} /></button></div>
      <div className="context-profile"><div className="context-profile-orbit"><Avatar src={peerAvatarUrl ?? undefined} name={peerName} size="xl" status={peerStatus} showStatus={false} /></div><h2>{peerName} <DevBadge username={peer?.username} /></h2><p><StatusIndicator status={peerStatus} label={peerStatusLabel} />{peerStatusLabel}</p><div className="context-profile-note">{peer?.username || t('peer.privateContact')}</div></div>
      <div className="context-section"><div className="context-section-heading"><span>{t('chat.sharedSpace')}</span></div>{(['files','media'] as const).map(mode=><button key={mode} type="button" className="shared-stat shared-stat--action" disabled={!conversationId} onClick={()=>conversationId&&setGallery({conversationId,ownerId:authUser.id,mode})}><span className="shared-stat-icon">{mode==='files'?<FileText size={16}/>:<ImageIcon size={16}/>}</span><span><strong>{t(mode==='files'?'chat.files':'chat.media')}</strong><small>{t('gallery.browse')}</small></span><ChevronRight size={16}/></button>)}</div>
      <div className="context-section context-security"><div className="context-section-heading"><span>{t('chat.connection')}</span></div><div className="security-card"><ShieldCheck size={17} /><div><strong>{t('chat.privateConnection')}</strong><small>{t('chat.privateConnectionHint')}</small></div></div><button type="button" className="context-safety-btn" disabled={safetyLoading} onClick={() => void showSafetyNumber()}><ShieldCheck size={14} /><span>{t('safety.title')}</span></button></div>
      </div>
    </aside>
    {messageMenu && (() => {
      const selected = messages.find((item) => item.id === messageMenu.id);
      if (!selected||selected.messageLifecycle) return null;
      const closeMenuThenReact = (emoji: string) => { setMessageMenu(null); void toggleReaction(selected, emoji); };
      return <>
        {isAndroidRuntime && <div className="message-menu-scrim" aria-hidden="true" onClick={() => { if (performance.now() >= suppressClickUntilRef.current) setMessageMenu(null); }} />}
        <div ref={messageMenuElementRef} className={`message-context-menu${isAndroidRuntime ? ' message-context-menu--sheet' : ''}${messageMenu.emojiOpen ? ' is-emoji-open' : ''}`} style={isAndroidRuntime ? undefined : { left: messageMenu.x, top: messageMenu.y }} onClick={(event) => event.stopPropagation()} role="menu" aria-label={t('chat.messageActions')}>
          {isAndroidRuntime && <span className="message-menu-grip" aria-hidden="true" />}
          <div className="message-menu-reactions" role="group" aria-label={t('chat.quickReactions')}>
            {['👍', '❤️', '🔥', '😂', '🎉', '👀'].map((emoji) => <button type="button" key={emoji} className="message-menu-reaction" aria-label={t('chat.reactionLabel', { emoji })} autoFocus={emoji === '👍'} onClick={() => closeMenuThenReact(emoji)}>{emoji}</button>)}
            <button type="button" className="message-menu-reaction message-menu-more" aria-label={t('chat.moreReactions')} aria-expanded={messageMenu.emojiOpen} onClick={() => setMessageMenu((current) => current ? { ...current, emojiOpen: !current.emojiOpen } : current)}><Smile size={16} /></button>
          </div>
          {messageMenu.emojiOpen && <div className="message-menu-emoji-grid" role="group" aria-label={t('chat.moreReactions')}>
            {EMOJI_CHOICES.map((emoji) => <button type="button" key={emoji} aria-label={t('chat.reactionLabel', { emoji })} onClick={() => closeMenuThenReact(emoji)}>{emoji}</button>)}
          </div>}
          <div className="message-menu-actions">
            <button type="button" role="menuitem" onClick={() => beginReply(selected)}><Reply size={15} /> {t('chat.reply')}</button>
            {!selected.pending && !selected.deletedAt && <button type="button" role="menuitem" onClick={() => void toggleMessagePin(selected.id)}>{conversationId && conversationPreferences[conversationId]?.pinnedMessageIds.includes(selected.id) ? <><PinOff size={15}/>{t('chat.unpinMessage')}</> : <><Pin size={15}/>{t('chat.pinMessage')}</>}</button>}
            {canCopyMessage(selected)&&<button type="button" role="menuitem" data-testid="copy-message-menu" onClick={()=>{setMessageMenu(null);void copyMessage(selected);}}><Copy size={15}/> {t('chat.copyMessage')}</button>}
            {mayForward(selected)&&<button type="button" role="menuitem" data-testid="select-message-menu" onClick={()=>selectMessage(selected)}>{locale==='ru'?'Выбрать сообщения':'Select messages'}</button>}{selected.mine && !callChatVisible && (attachmentsByMessage[selected.id]?.length ?? 0) === 0 && <button type="button" role="menuitem" onClick={() => { setEditingMessageId(selected.id); setEditingDraft(selected.text); setMessageMenu(null); }}><Pencil size={15} /> {t('chat.edit')}</button>}
            {selected.mine && <button type="button" role="menuitem" className="message-context-delete" onClick={() => { setDeleteConfirmMessageId(selected.id); setMessageMenu(null); }}><Trash2 size={15} /> {t('chat.delete')}</button>}
            <button type="button" role="menuitem" className="message-menu-cancel" onClick={() => setMessageMenu(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      </>;
    })()}
    {forwardJob&&<ForwardDialog items={forwardJob.items} targets={[...(conversations??[]).filter(row=>row.conversationId!==forwardJob.source&&!row.hiddenAt).map(row=>({id:row.conversationId,label:row.peer.displayName,send:async(item:ForwardItem,includeSender:boolean,clientId:string)=>{if(!forwardJob.valid()||!authUser)throw Error('Context changed');const owner=authUser.id;if(item.sourceAttachmentId){try{await invoke<AttachmentUploadResult>('attachments_forward',{conversationId:row.conversationId,sourceConversationId:item.sourceConversationId,sourceMessageId:item.id,sourceAttachmentId:item.sourceAttachmentId,sourceSenderDisplayName:includeSender&&item.senderDisplayName?item.senderDisplayName:null,clientId,ownerId:owner});}finally{void refreshPendingForward();}}else await invoke<ApiMessage>('messages_forward',{conversationId:row.conversationId,content:item.text,sourceSenderDisplayName:includeSender&&item.senderDisplayName?item.senderDisplayName:null,clientId,ownerId:owner,sourceConversationId:item.sourceConversationId??null,sourceMessageId:item.sourceConversationId?item.id:null});if(!forwardJob.valid())throw Error('Context changed');void loadConversationsRef.current();}})),...(forwardCommunity&&forwardCommunity.roomId!==forwardJob.source&&!forwardJob.items.some(item=>item.sourceAttachmentId)?[{id:forwardCommunity.roomId,label:forwardCommunity.label,send:async(item:ForwardItem,includeSender:boolean,clientId:string)=>{if(!forwardJob.valid())throw Error('Context changed');await forwardCommunity.send(encodeForwarded(item,includeSender),clientId);}}]:[])]} isCurrent={forwardJob.valid} onClose={()=>setForwardJob(null)} onComplete={()=>{setForwardJob(null);setSelectedIds(null);announce(locale==='ru'?'Сообщения пересланы':'Messages forwarded');}}/>}
    {discardPendingForward&&pendingAttachmentForward&&pendingForwardCurrent()&&<Modal title={locale==='ru'?'Удалить ожидающую пересылку?':'Discard pending forward?'} size="sm" closeLabel={t('common.close')} onClose={()=>setDiscardPendingForward(false)} footer={<><button type="button" className="oc-btn" onClick={()=>setDiscardPendingForward(false)}>{t('common.cancel')}</button><button type="button" className="oc-btn" disabled={pendingForwardBusy} onClick={()=>void resolvePendingForward(true)}>{locale==='ru'?'Удалить с устройства':'Discard locally'}</button></>}><p>{locale==='ru'?'Сообщение могло быть доставлено. Нажатие удалит только локальное ожидание, не сообщение получателя.':'The message may already have been delivered. Discard removes only the local pending operation, not the recipient’s message.'}</p></Modal>}
    {recordingKind && <MediaMessageRecorder kind={recordingKind} onClose={()=>setRecordingKind(null)} onSend={sendRecordedMessage} oneViewAvailable={protectedCapability} captureReady={captureReady} onProtectedExposureNeeded={setRecordingProtected}/>}
    {voiceCall.busyInvite && <div className="busy-call-popup" role="status"><Phone size={20}/><div><strong>{t('call.busyIncoming')}</strong><span>{conversations?.find(item => item.peer.id === voiceCall.busyInvite?.peerId)?.peer.displayName || t('peer.privateContact')}</span></div><button type="button" className="plain-icon" aria-label={t('common.close')} onClick={voiceCall.dismissBusyInvite}><X size={16}/></button></div>}
    {chatMenu&&<div ref={chatMenuElementRef} className="message-context-menu chat-context-menu" role="menu" style={{left:chatMenu.x,top:chatMenu.y}} onClick={event=>event.stopPropagation()}><div className="message-menu-actions">{(['me','both'] as const).map(mode=><button type="button" role="menuitem" key={mode} onClick={()=>{setClearConfirm({id:chatMenu.id,peerName:chatMenu.peerName,mode,remove:true});setChatMenu(null);}}><Trash2 size={15}/>{t(mode==='me'?'chat.deleteForMe':'chat.deleteForBoth')}</button>)}</div></div>}
    {clearConfirm && <Modal title={t(clearConfirm.mode==='both'?'chat.clearBothTitle':'chat.clearHistory')} size="sm" closeLabel={t('common.close')} onClose={()=>!clearBusy&&setClearConfirm(null)} footer={<><button type="button" className="oc-btn" onClick={()=>setClearConfirm(null)} disabled={clearBusy}>{t('common.cancel')}</button>{clearConfirm.mode!=='choose'&&<button type="button" className="oc-btn oc-btn--danger" disabled={clearBusy||(!clearConfirm.remove&&conversationId!==clearConfirm.id)} onClick={()=>void clearConversation()}>{t(clearConfirm.mode==='both'?'chat.clearBothConfirmAction':'common.confirm')}</button>}</>}>
      {clearConfirm.mode==='choose'?<div className="clear-history-options"><p>{t('chat.clearChoose',{name:clearConfirm.peerName})}</p><button type="button" className="oc-btn" onClick={()=>setClearConfirm({...clearConfirm,mode:'me'})}>{t('chat.clearOnlyMe')}</button><button type="button" className="oc-btn oc-btn--danger" onClick={()=>setClearConfirm({...clearConfirm,mode:'both'})}>{t('chat.clearBoth')}</button></div>:<p>{clearConfirm.mode==='both'?t('chat.clearBothWarning',{name:clearConfirm.peerName}):t('chat.clearConfirm')}</p>}
    </Modal>}
    {deleteConfirmMessageId && <ConfirmDeleteModal onCancel={() => setDeleteConfirmMessageId(null)} onConfirm={() => void deleteMessage(deleteConfirmMessageId)} />}
    {deliveryOptions&&<Modal title={locale==='ru'?'Способ отправки':'Delivery options'} closeLabel={t('common.close')} onClose={()=>setDeliveryOptions(false)} size="sm"><div className="oc-protected-form"><button className="oc-btn" onClick={()=>{setDeliveryOptions(false);openScheduleEditor();}} disabled={ttlSeconds!==null}> {locale==='ru'?'Запланировать сообщение':'Schedule a message'}</button><button className="oc-btn" onClick={()=>{setDeliveryOptions(false);setTtlDialog(true);}}>{locale==='ru'?'Исчезающее сообщение':'Disappearing message'}</button><button className="oc-btn" disabled={ttlSeconds!==null} onClick={()=>{setDeliveryOptions(false);const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/gif,image/bmp';const owner=authUserIdRef.current,epoch=authEpochRef.current,target=conversationIdRef.current;input.onchange=()=>{if(owner!==authUserIdRef.current||epoch!==authEpochRef.current||target!==conversationIdRef.current)return;const blob=input.files?.[0];if(blob&&validOneViewBlob(blob,'photo'))setPhoto({blob,url:URL.createObjectURL(blob),clientId:crypto.randomUUID()});};input.click();}}>{locale==='ru'?'Одноразовое фото':'View-once photo'}</button></div></Modal>}
    {ttlDialog&&<TtlMessageDialog initial={ttlSeconds} onChoose={v=>{setTtlSeconds(v);setReplyTarget(null);clearClipboardImage();}} onClose={()=>setTtlDialog(false)}/>}
    {oneViewOpen&&(()=>{const m=messages.find(x=>x.id===oneViewOpen);return m?.messageLifecycle?.mediaKind?<OneViewOpenDialog kind={m.messageLifecycle.mediaKind} busy={protectedState.busy===m.id} confirmDisabled={!captureReady} error={protectedState.claimError?(locale==='ru'?'Просмотр недоступен':'View unavailable'):undefined} onClose={()=>{setOneViewOpen(null);setDirectViewLease(false);protectedState.clearClaimError();}} onConfirm={()=>void protectedState.claim(m.id).then(()=>setOneViewOpen(null)).catch(()=>{})}/>:null;})()}
    {captureReady&&protectedState.viewer&&<OneViewViewer kind={protectedState.viewer.media.kind} blob={protectedState.viewer.media.blob} onClose={()=>{protectedState.closeViewer();setDirectViewLease(false);}}/>}
    {photo&&<Modal title={locale==='ru'?'Одноразовое фото':'View-once photo'} closeLabel={t('common.close')} size="sm" onClose={()=>{if(!protectedSending)setPhoto(null);}} footer={<button className="oc-btn oc-btn--primary" disabled={protectedSending||!captureReady} onClick={()=>void sendProtectedMedia(photo.blob,'photo',photo.clientId).then(()=>setPhoto(null)).catch(()=>{})}>{t('common.send')}</button>}>{captureReady?<img src={photo.url} style={{width:'100%',maxHeight:320,objectFit:'contain'}} alt=""/>:<p>{locale==='ru'?'Защищённый предпросмотр недоступен':'Protected preview unavailable'}</p>}</Modal>}
    {scheduleEditor&&scheduleEditor.scope===scheduleScope&&<ScheduleMessageDialog key={scheduleEditor.editing?.id??`${scheduleEditor.label}:${scheduleEditor.initialText}`} target={scheduleEditor.target} targetLabel={scheduleEditor.label} initialText={scheduleEditor.initialText} editing={Boolean(scheduleEditor.editing)} initialDraft={scheduleEditor.editing?{target:scheduleEditor.editing.target,text:scheduleEditor.editing.text,dueAt:Math.max(scheduleEditor.editing.nextDueAt??nextInitialDue(),nextInitialDue(Date.now()-4*60_000)),intervalMinutes:scheduleEditor.editing.intervalMinutes}:undefined} onClose={()=>setScheduleEditor(null)} onSave={saveSchedule}/>}
    {gallery&&gallery.conversationId===conversationId&&gallery.ownerId===authUser.id&&<ConversationAttachments key={gallery.ownerId+gallery.conversationId} conversationId={gallery.conversationId} ownerId={gallery.ownerId} initialMode={gallery.mode} onClose={()=>setGallery(null)}/>}
    {selectedPreview && <AttachmentLightbox url={selectedPreview.url} name={selectedPreview.name} onClose={()=>setSelectedPreview(null)}/>}
    <div className="toast" role="status" aria-live="polite" data-visible={Boolean(notice)}>{notice}</div>
  </main>;
}

