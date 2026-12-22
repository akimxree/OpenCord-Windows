import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Bell, Check, ChevronDown, CirclePlus, FileText,
  Image as ImageIcon, Info, LayoutGrid, MessageCircle, MoreHorizontal,
  Paperclip, Phone, Search, Send, Settings2, ShieldCheck, Smile, Video, Download, File, FileImage, Film, LoaderCircle,
  X, LogOut, LockKeyhole, Moon, Circle, Volume2, BellRing, Pencil, Trash2, Minus, Reply,
} from 'lucide-react';
import { Avatar } from './components/ui';
import './App.css';
import './styles/designer-overrides.css';
import { VoiceCallPanel } from './components/call/VoiceCallPanel';
import { VideoCallPanel } from './components/call/VideoCallPanel';
import { useVoiceCall } from './hooks/useVoiceCall';
import { AudioVideoSettings } from './components/call/AudioVideoSettings';
import './components/call/VideoCallPanel.css';

type ApiMessage = { id: string; senderId: string; content: string; createdAt: string; editedAt?: string | null; deletedAt?: string | null; replyToMessageId?: string | null; replyToAuthor?: string | null; replyToContent?: string | null };
type Reaction = { userId: string; emoji: string; createdAt: string };
type Receipt = { recipientId: string; deliveredAt?: string | null; readAt?: string | null };
type Message = { id: string; text: string; time: string; mine: boolean; createdAt: string; editedAt?: string | null; deletedAt?: string | null; replyToMessageId?: string | null; replyToAuthor?: string | null; replyToContent?: string | null; reactions: Reaction[]; receipts: Receipt[] };
type AuthUser = { id: string; username: string; displayName: string; status: string };
type Peer = { id: string; username: string; displayName: string; status: string };
type DirectConversation = { conversationId: string; peer: Peer; messages: ApiMessage[] };
type MessageCreatedEvent = { event: string; conversationId: string; message: ApiMessage };
type PresenceUpdatedEvent = { event: 'presence.updated'; userId: string; status: string; lastSeenAt?: string | null };
type PresenceSnapshot = { userId: string; status: string; lastSeenAt?: string | null };
type MessageActionEvent = { event: string; messageId: string; userId?: string; recipientId?: string; emoji?: string; createdAt?: string; deliveredAt?: string | null; readAt?: string | null };
type InboxNotification = { id: string; conversationId: string; senderName: string; preview: string; createdAt: string; read: boolean };
type Attachment = { id: string; messageId: string; originalFilename: string; mimeType: string; sizeBytes: number; createdAt: string };
type AttachmentUploadResult = { message: ApiMessage; attachment: Attachment };
const formatBytes = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const formatMessageTime = (value: string) => new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }).format(new Date(value));


function WindowChrome() {
  const appWindow = getCurrentWindow();
  return <header className="oc-titlebar" aria-label="Панель окна">
    <div className="oc-titlebar-drag" onMouseDown={(event) => {
      if (event.button === 0) void appWindow.startDragging();
    }} />
    <div className="oc-window-controls">
      <button type="button" aria-label="Свернуть" title="Свернуть" onMouseDown={(event) => event.stopPropagation()} onClick={() => { void appWindow.minimize(); }}><Minus size={14}/></button>
      <button type="button" className="oc-window-close" aria-label="Закрыть" title="Закрыть" onMouseDown={(event) => event.stopPropagation()} onClick={() => { void appWindow.close(); }}><X size={15}/></button>
    </div>
  </header>;
}

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [peer, setPeer] = useState<Peer | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachmentsByMessage, setAttachmentsByMessage] = useState<Record<string, Attachment[]>>({});
  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const [selectedPreview, setSelectedPreview] = useState<{ url: string; name: string } | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [dismissedHoverActionsFor, setDismissedHoverActionsFor] = useState<string | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [deleteConfirmMessageId, setDeleteConfirmMessageId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(true);
  const voiceCall = useVoiceCall({ peerId: peer?.id, conversationId });
  const [notice, setNotice] = useState('');
  const [notifications, setNotifications] = useState<InboxNotification[]>([]);
  const [audioVideoSettingsOpen, setAudioVideoSettingsOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [presence, setPresence] = useState(() => localStorage.getItem('opencord-presence') || 'online');
  const [notifyMessages, setNotifyMessages] = useState(() => localStorage.getItem('opencord-notify-messages') !== 'false');
  const [notifyCalls, setNotifyCalls] = useState(() => localStorage.getItem('opencord-notify-calls') !== 'false');
  const [notifySounds, setNotifySounds] = useState(() => localStorage.getItem('opencord-notify-sounds') !== 'false');
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('All');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageIdsRef = useRef<Set<string>>(new Set());
  const peerRef = useRef<Peer | null>(peer);
  const presenceSnapshotRef = useRef<Record<string, string>>({});
  const notificationPrefsRef = useRef({ notifyMessages, presence });

  useEffect(() => { peerRef.current = peer; }, [peer]);
  useEffect(() => { notificationPrefsRef.current = { notifyMessages, presence }; }, [notifyMessages, presence]);

  const loadAttachmentsForMessage = async (messageId: string) => {
    try {
      const attachments = await invoke<Attachment[]>('attachments_list', { messageId });
      setAttachmentsByMessage((current) => ({ ...current, [messageId]: attachments }));
      await Promise.all(attachments.filter((item) =>
        (item.mimeType.startsWith('image/') || item.mimeType.startsWith('video/')) && item.sizeBytes <= 20 * 1024 * 1024
      ).map(async (item) => {
        if (attachmentPreviews[item.id]) return;
        try {
          const preview = await invoke<string>('attachments_preview', { attachmentId: item.id, mimeType: item.mimeType });
          setAttachmentPreviews((current) => ({ ...current, [item.id]: preview }));
        } catch {
          // Large or unsupported media stays available as a regular downloadable file card.
        }
      }));
    } catch (error) {
      setMessagesError(String(error));
    }
  };

  useEffect(() => {
    let active = true;
    invoke<AuthUser | null>('auth_restore')
      .then((user) => { if (active) { setAuthUser(user); if (user) setPresence(user.status === 'dnd' ? 'busy' : user.status === 'offline' ? 'offline' : 'online'); } })
      .catch((error) => { if (active) setAuthError(String(error)); })
      .finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authUser) {
      setMessages([]);
      setPeer(null);
      setConversationId(null);
      messageIdsRef.current.clear();
      return;
    }
    let active = true;
    setMessagesLoading(true);
    setMessagesError('');
    invoke<DirectConversation>('messages_direct')
      .then(async (conversation) => {
        if (!active) return;
        setPeer({ ...conversation.peer, status: presenceSnapshotRef.current[conversation.peer.id] ?? conversation.peer.status });
        setConversationId(conversation.conversationId);
        const mapped = conversation.messages.map((item) => ({
          id: item.id,
          text: item.content,
          time: formatMessageTime(item.createdAt),
          mine: item.senderId === authUser.id,
          createdAt: item.createdAt, editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId, replyToAuthor: item.replyToAuthor, replyToContent: item.replyToContent, reactions: [], receipts: [],
        }));
        messageIdsRef.current = new Set(mapped.map((item) => item.id));
        setMessages(mapped);
        void Promise.all(mapped.map(async (message) => {
          try {
            const reactions = await invoke<Reaction[]>('messages_reactions', { messageId: message.id });
            const receipts = message.mine ? await invoke<Receipt[]>('messages_receipts', { messageId: message.id }) : [];
            setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions, receipts } : item));
          } catch { /* Older servers may not expose message actions yet. */ }
        }));
        void Promise.all(mapped.filter((message) => !message.mine).map(async (message) => {
          try { await invoke('messages_mark_delivered', { messageId: message.id }); await invoke('messages_mark_read', { messageId: message.id }); } catch { /* Receipt updates retry on the next live event/history refresh. */ }
        }));
        setAttachmentsByMessage({});
        setAttachmentPreviews({});
        await Promise.all(mapped.filter((item) => item.text.startsWith('📎 ')).map((item) => loadAttachmentsForMessage(item.id)));
      })
      .catch((error) => { if (active) setMessagesError(String(error)); })
      .finally(() => { if (active) setMessagesLoading(false); });
    return () => { active = false; };
  }, [authUser?.id]);

  useEffect(() => {
    if (!authUser) {
      presenceSnapshotRef.current = {};
      setWsConnected(false);
      void invoke('ws_stop').catch(() => {});
      return;
    }

    let active = true;
    let unlistenMessage: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenPresence: (() => void) | undefined;
    let unlistenMessageActions: (() => void) | undefined;

    const refreshHistory = async () => {
      try {
        const history = await invoke<ApiMessage[]>('messages_history');
        if (!active) return;
        const incoming = history.filter((item) => !messageIdsRef.current.has(item.id));
        history.forEach((item) => messageIdsRef.current.add(item.id));
        setMessages((current) => {
          const byId = new Map<string, Message>(current.map((item) => [item.id, item]));
          for (const item of history) byId.set(item.id, {
            id: item.id, text: item.content, time: formatMessageTime(item.createdAt),
            mine: item.senderId === authUser.id, createdAt: item.createdAt,
            editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId,
            reactions: byId.get(item.id)?.reactions ?? [], receipts: byId.get(item.id)?.receipts ?? [],
          });
          return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        });
        await Promise.all(incoming.filter((item) => item.content.startsWith('📎 ')).map((item) => loadAttachmentsForMessage(item.id)));
      } catch (error) {
        if (active) setMessagesError(String(error));
      }
    };

    const refreshPresence = async () => {
      try {
        const snapshot = await invoke<PresenceSnapshot[]>('presence_list');
        if (!active) return;
        for (const item of snapshot) presenceSnapshotRef.current[item.userId] = item.status;
        const currentPeer = peerRef.current;
        if (currentPeer) {
          const status = presenceSnapshotRef.current[currentPeer.id];
          if (status) setPeer((current) => current && current.id === currentPeer.id ? { ...current, status } : current);
        }
      } catch (error) {
        if (active) console.warn('Presence reconciliation failed:', error);
      }
    };

    const setup = async () => {
      unlistenMessage = await listen<MessageCreatedEvent>('message-created', (event) => {
        const payload = event.payload;
        if (!active) return;
        if (payload.event === 'message.updated' || payload.event === 'message.deleted') {
          setMessages((current) => current.map((item) => item.id === payload.message.id ? { ...item, text: payload.message.content, editedAt: payload.message.editedAt, deletedAt: payload.message.deletedAt } : item));
          if (payload.event === 'message.deleted') setAttachmentsByMessage((current) => { const next = { ...current }; delete next[payload.message.id]; return next; });
          return;
        }
        if (payload.event !== 'message.created' || messageIdsRef.current.has(payload.message.id)) return;

        messageIdsRef.current.add(payload.message.id);
        if (payload.message.senderId !== authUser.id && notificationPrefsRef.current.notifyMessages && notificationPrefsRef.current.presence !== 'busy') {
          const currentPeer = peerRef.current;
          const senderName = currentPeer?.displayName || currentPeer?.username || 'Новое сообщение';
          const preview = payload.message.content.startsWith('📎 ') ? 'Отправил вложение' : payload.message.content;
          setNotifications((current) => [{
            id: payload.message.id,
            conversationId: payload.conversationId,
            senderName,
            preview: preview.slice(0, 120),
            createdAt: payload.message.createdAt,
            read: false,
          }, ...current].slice(0, 30));
          announce(`Новое сообщение от ${currentPeer?.displayName || currentPeer?.username || 'контакта'}`);
        }
        setMessages((current) => [...current, {
          id: payload.message.id,
          text: payload.message.content,
          time: formatMessageTime(payload.message.createdAt),
          mine: payload.message.senderId === authUser.id,
          createdAt: payload.message.createdAt, editedAt: payload.message.editedAt, deletedAt: payload.message.deletedAt, replyToMessageId: payload.message.replyToMessageId, reactions: [], receipts: [],
        }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
        if (payload.message.senderId !== authUser.id) {
          void invoke('messages_mark_delivered', { messageId: payload.message.id }).then(() => {
            if (document.visibilityState === 'visible' && document.hasFocus()) return invoke('messages_mark_read', { messageId: payload.message.id });
            return undefined;
          }).catch(() => {});
        }
        if (payload.message.content.startsWith('📎 ')) void loadAttachmentsForMessage(payload.message.id);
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
        }
      });

      unlistenPresence = await listen<PresenceUpdatedEvent>('presence-updated', (event) => {
        const currentPeer = peerRef.current;
        if (!active) return;
        presenceSnapshotRef.current[event.payload.userId] = event.payload.status;
        if (!currentPeer || event.payload.userId !== currentPeer.id) return;
        setPeer((current) => current ? { ...current, status: event.payload.status } : current);
      });

      unlistenStatus = await listen<string>('ws-status', (event) => {
        if (!active) return;
        const connected = event.payload === 'connected';
        setWsConnected(connected);
        if (connected) { void refreshHistory(); void refreshPresence(); }
      });

      if (active) {
        try {
          await invoke('ws_start');
        } catch (error) {
          setMessagesError(`WebSocket: ${String(error)}`);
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
      void invoke('ws_stop').catch(() => {});
    };
  }, [authUser?.id]);

  useEffect(() => {
    if (messages.length) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length]);

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const user = await invoke<AuthUser>('auth_login', { username, password });
      setAuthUser(user); setPresence(user.status === 'dnd' ? 'busy' : user.status === 'offline' ? 'offline' : 'online');
      setPassword('');
    } catch (error) {
      setAuthError(String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      await invoke('auth_logout');
      setAuthUser(null);
      setPassword('');
    } catch (error) {
      setAuthError(String(error));
    } finally {
      setAuthBusy(false);
    }
  };

  if (authLoading) return <main className="auth-screen" onContextMenu={(event) => event.preventDefault()}><WindowChrome /><div className="auth-card"><div className="auth-brand">O</div><span className="auth-eyebrow">PRIVATE COMMUNICATION</span><h1>OpenCord<span>.</span></h1><p>Проверяем защищённую сессию…</p><div className="auth-loader" /></div></main>;
  if (!authUser) return <main className="auth-screen" onContextMenu={(event) => event.preventDefault()}><WindowChrome /><form className="auth-card" onSubmit={submitLogin}>
    <div className="auth-brand">O</div><span className="auth-eyebrow">PRIVATE COMMUNICATION / 01</span>
    <h1>Welcome <em>back.</em></h1><p>Войдите в своё приватное пространство.</p>
    <label className="auth-field"><span>USERNAME</span><input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Ваш логин" required maxLength={64} /></label>
    <label className="auth-field"><span>PASSWORD</span><input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Ваш пароль" required /></label>
    {authError && <div className="auth-error" role="alert">{authError}</div>}
    <button className="auth-submit" type="submit" disabled={authBusy || !username.trim() || !password}>{authBusy ? 'ПОДКЛЮЧАЕМСЯ…' : 'ВОЙТИ В OPENCORD'} <LockKeyhole size={15} /></button>
    <div className="auth-foot"><ShieldCheck size={13} /> СЕССИЯ ХРАНИТСЯ В WINDOWS CREDENTIAL MANAGER</div>
  </form></main>;

  const announce = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(''), 2200); };
  const changePresence = async (value: string) => {
    const serverStatus = value === 'busy' ? 'dnd' : value === 'offline' ? 'offline' : 'online';
    try { await invoke('presence_set', { status: serverStatus });
      setPresence(value); localStorage.setItem('opencord-presence', value);
      if (authUser) setAuthUser({ ...authUser, status: serverStatus });
      announce(`Статус синхронизирован: ${{ online: 'В сети', busy: 'Не беспокоить', offline: 'Невидимый' }[value]}`);
    } catch (error) { announce(`Не удалось изменить статус: ${String(error)}`); }
  };
  const updateNotification = (key: 'messages' | 'calls' | 'sounds', value: boolean) => {
    if (key === 'messages') { setNotifyMessages(value); localStorage.setItem('opencord-notify-messages', String(value)); }
    if (key === 'calls') { setNotifyCalls(value); localStorage.setItem('opencord-notify-calls', String(value)); }
    if (key === 'sounds') { setNotifySounds(value); localStorage.setItem('opencord-notify-sounds', String(value)); }
  };
  const send = async () => {
    const text = draft.trim();
    if (!text || !conversationId || sending) return;
    setSending(true);
    setMessagesError('');
    try {
      const sent = await invoke<ApiMessage>('messages_send', { conversationId, content: text, replyToMessageId: replyTarget?.id ?? null });
      messageIdsRef.current.add(sent.id);
      setMessages((items) => [...items, {
        id: sent.id,
        text: sent.content,
        time: formatMessageTime(sent.createdAt),
        mine: true,
        createdAt: sent.createdAt, editedAt: sent.editedAt, deletedAt: sent.deletedAt, replyToMessageId: sent.replyToMessageId, replyToAuthor: replyTarget ? (replyTarget.mine ? authUser.displayName : peerName) : null, replyToContent: replyTarget ? messagePreview(replyTarget) : null, reactions: [], receipts: [],
      }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      setDraft('');
      setReplyTarget(null);
      requestAnimationFrame(() => { inputRef.current?.focus(); });
    } catch (error) {
      setMessagesError(String(error));
    } finally {
      setSending(false);
    }
  };
  const saveEdit = async () => {
    if (!editingMessageId || !editingDraft.trim()) return;
    try {
      const updated = await invoke<ApiMessage>('messages_edit', { messageId: editingMessageId, content: editingDraft });
      setMessages((current) => current.map((item) => item.id === updated.id ? { ...item, text: updated.content, editedAt: updated.editedAt } : item));
      setEditingMessageId(null); setEditingDraft(''); announce('Сообщение изменено');
    } catch (error) { announce(String(error)); }
  };
  const deleteMessage = async (messageId: string) => {

    try {
      const deleted = await invoke<ApiMessage>('messages_delete', { messageId });
      setMessages((current) => current.map((item) => item.id === deleted.id ? { ...item, text: deleted.content, deletedAt: deleted.deletedAt } : item));
      setAttachmentsByMessage((current) => { const next = { ...current }; delete next[messageId]; return next; });
      setMessageMenu(null); setDeleteConfirmMessageId(null); announce('Сообщение удалено');
    } catch (error) { announce(String(error)); }
  };
  const openMessageMenu = (event: MouseEvent, message: Message) => {
    event.preventDefault(); event.stopPropagation();
    if (message.deletedAt) return;
    setMessageMenu({ id: message.id, x: Math.min(event.clientX, window.innerWidth - 210), y: Math.min(event.clientY, window.innerHeight - 150) });
  };

  const toggleReaction = async (message: Message, emoji: string) => {
    const existing = message.reactions.some((reaction) => reaction.userId === authUser?.id && reaction.emoji === emoji);
    try {
      if (existing) await invoke('messages_reaction_remove', { messageId: message.id, emoji });
      else await invoke('messages_reaction_add', { messageId: message.id, emoji });
      const reactions = await invoke<Reaction[]>('messages_reactions', { messageId: message.id });
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, reactions } : item));
    } catch (error) { announce(`Не удалось изменить реакцию: ${String(error)}`); }
  };
  const beginReply = (message: Message) => { setReplyTarget(message); setMessageMenu(null); requestAnimationFrame(() => inputRef.current?.focus()); };
  const messagePreview = (message: Message) => message.deletedAt ? 'Сообщение удалено' : message.text.slice(0, 120);

  const uploadAttachment = async () => {
    if (!conversationId || uploading) return;
    setUploading(true);
    setUploadProgress(0);
    let unlistenProgress: (() => void) | undefined;
    try {
      unlistenProgress = await listen<number>('attachment-upload-progress', (event) => setUploadProgress(event.payload));
      const result = await invoke<AttachmentUploadResult | null>('attachments_upload', { conversationId });
      if (!result) return;
      const item = result.message;
      if (!messageIdsRef.current.has(item.id)) {
        messageIdsRef.current.add(item.id);
        setMessages((current) => [...current, {
          id: item.id,
          text: item.content,
          time: formatMessageTime(item.createdAt),
          mine: true,
          createdAt: item.createdAt, editedAt: item.editedAt, deletedAt: item.deletedAt, replyToMessageId: item.replyToMessageId, reactions: [], receipts: [],
        }].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      }
      setAttachmentsByMessage((current) => ({ ...current, [item.id]: [result.attachment] }));
      if ((result.attachment.mimeType.startsWith('image/') || result.attachment.mimeType.startsWith('video/')) && result.attachment.sizeBytes <= 20 * 1024 * 1024) {
        try {
          const preview = await invoke<string>('attachments_preview', { attachmentId: result.attachment.id, mimeType: result.attachment.mimeType });
          setAttachmentPreviews((current) => ({ ...current, [result.attachment.id]: preview }));
        } catch {
          // Keep the downloadable attachment card if preview generation is unavailable.
        }
      }
      announce(`Файл ${result.attachment.originalFilename} отправлен`);
    } catch (error) {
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
      if (saved) announce(`Файл ${attachment.originalFilename} сохранён`);
    } catch (error) {
      announce(String(error));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); }
  };
  const peerName = peer?.displayName || peer?.username || 'Connecting…';
  const peerStatus = peer?.status === 'dnd' ? 'do-not-disturb' : peer?.status === 'playing' ? 'playing' : peer?.status === 'online' ? 'online' : 'offline';
  const peerStatusLabel = peerStatus === 'do-not-disturb' ? 'Do not disturb' : peerStatus === 'playing' ? 'Playing' : peerStatus === 'online' ? 'Online' : 'Offline';
  const peerStatusPip = peerStatus === 'online' ? 'presence-pip' : peerStatus === 'do-not-disturb' ? 'presence-pip presence-pip--busy' : peerStatus === 'playing' ? 'presence-pip presence-pip--playing' : 'presence-pip presence-pip--offline';
  const lastMessage = messages[messages.length - 1];
  const filtered = peerName.toLowerCase().includes(query.toLowerCase()) && (activeFilter === 'All' || activeFilter === 'Unread');

  return <main className={`oc-workspace${infoOpen ? ' oc-workspace--with-context' : ''}`} onContextMenu={(event) => { if (!(event.target as HTMLElement).closest('.stream-message')) event.preventDefault(); }} onClick={() => messageMenu && setMessageMenu(null)}>
    <WindowChrome />
    {audioVideoSettingsOpen && <AudioVideoSettings devices={voiceCall.devices} audioInputId={voiceCall.audioInputId} audioOutputId={voiceCall.audioOutputId} videoInputId={voiceCall.videoInputId} remoteVolume={voiceCall.remoteVolume} callSoundsEnabled={voiceCall.callSoundsEnabled} callSoundsVolume={voiceCall.callSoundsVolume} audioProcessing={voiceCall.audioProcessing} videoQuality={voiceCall.videoQuality} onClose={() => setAudioVideoSettingsOpen(false)} onAudioInput={voiceCall.selectAudioInput} onAudioOutput={voiceCall.selectAudioOutput} onCamera={voiceCall.selectCamera} onVolume={voiceCall.changeRemoteVolume} onCallSoundsEnabled={voiceCall.setCallSoundsEnabled} onCallSoundsVolume={voiceCall.setCallSoundsVolume} onProcessing={voiceCall.updateAudioProcessing} onQuality={voiceCall.changeVideoQuality} onRefresh={voiceCall.refreshDevices} />}
    <nav className="icon-rail" aria-label="Main navigation">
      <button className="rail-brand" aria-label="OpenCord home" onClick={() => announce('OpenCord · private space')}><span>O</span></button>
      <div className="rail-group">
        <button className="rail-item rail-item--active" aria-label="Messages" title="Messages"><MessageCircle size={19} /><i /></button>
        <button className="rail-item" aria-label="Contacts" title="Contacts" onClick={() => announce('Contacts are coming soon')}><LayoutGrid size={19} /></button>
        <button className={`rail-item${notificationsOpen ? ' rail-item--active' : ''}`} aria-label="Notifications" title="Notifications" onClick={() => { setNotificationsOpen((value) => !value); setPreferencesOpen(false); setNotifications((items) => items.map((item) => ({ ...item, read: true }))); }}><Bell size={19} />{notifications.some((item) => !item.read) && <i className="notification-badge" />}</button>
      </div>
      <div className="rail-bottom">
        <button className="rail-item" aria-label="Settings" title="Settings" onClick={() => setAudioVideoSettingsOpen(true)}><Settings2 size={19} /></button>
        <button className="rail-profile" aria-label="Your profile and presence" title={`${authUser.displayName} · ${presence}`} onClick={() => { setPreferencesOpen((value) => !value); setNotificationsOpen(false); }}><Avatar name={authUser.displayName} fallback={authUser.displayName.slice(0, 2).toUpperCase()} size="sm" /></button><button className="rail-item" aria-label="Sign out" title="Sign out" disabled={authBusy} onClick={signOut}><LogOut size={17} /></button>
      </div>
    </nav>

    <aside className="inbox-panel" aria-label="Conversations">
      <div className="inbox-topline"><span>PRIVATE SPACE <b>01</b></span><button className="plain-icon" aria-label="New conversation" onClick={() => announce('Your private space is ready for another conversation')}><CirclePlus size={18} /></button></div>
      <div className="inbox-heading"><div><p>YOUR MESSAGES</p><h1>Inbox<span>.</span></h1></div><button className="inbox-more" aria-label="More inbox options" onClick={() => announce('Inbox options')}><MoreHorizontal size={19} /></button></div>
      <label className="conversation-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" /><kbd>⌘ K</kbd></label>
      <div className="inbox-filters" role="group" aria-label="Conversation filter">{['All', 'Unread'].map((filter) => <button key={filter} className={activeFilter === filter ? 'filter-chip filter-chip--active' : 'filter-chip'} onClick={() => setActiveFilter(filter)}>{filter}</button>)}</div>
      <div className="conversation-list-label"><span>RECENT</span><span>01</span></div>
      {filtered ? <button className="conversation-card conversation-card--active" aria-current="page">
        <div className="conversation-card-avatar"><Avatar name={peerName} size="md" status={peerStatus} /></div>
        <div className="conversation-card-main"><div className="conversation-card-title"><strong>{peerName}</strong><time>{lastMessage?.time || ""}</time></div><p>{lastMessage?.text || "No messages yet"}</p><div className="conversation-card-status"><span className={peerStatusPip} />{peerStatusLabel}</div></div>
        <span className="conversation-unread" />
      </button> : <div className="inbox-empty"><Search size={18} /><span>No conversations found</span></div>}
      <div className="inbox-footer"><div className="footer-plan"><ShieldCheck size={16} /><span>{wsConnected ? "Live connection" : "Reconnecting…"}</span><span className={wsConnected ? "secure-dot" : "secure-dot secure-dot--offline"} /></div><div className="footer-user"><Avatar name={authUser.displayName} fallback={authUser.displayName.slice(0, 2).toUpperCase()} size="md" /><div><strong>{authUser.displayName}</strong><span>{presence === 'online' ? 'В сети' : presence === 'busy' ? 'Не беспокоить' : 'Невидимый'}</span></div><ChevronDown size={15} /></div></div>
    </aside>

    <section className="conversation-stage" aria-label={`Conversation with ${peerName}`}>
      <header className="stage-header">
        <div className="stage-identity"><div className="stage-avatar"><Avatar name={peerName} size="md" status={peerStatus} /></div><div><div className="stage-name">{peerName} <span className="verified-mark"><Check size={10} /></span></div><div className="stage-presence"><span className={peerStatusPip} />{peerStatusLabel} <span className="presence-separator">·</span> {peer?.username || "Private contact"}</div></div></div>
        <div className="stage-actions"><button className="stage-action" aria-label="Start voice call" title="Voice call" onClick={() => void voiceCall.start('audio')}><Phone size={17} /></button><button className="stage-action" aria-label="Start video call" title="Video call" onClick={() => void voiceCall.start('video')}><Video size={18} /></button><span className="stage-action-divider" /><button className={infoOpen ? 'stage-action stage-action--selected' : 'stage-action'} aria-label="Toggle contact details" title="Contact details" onClick={() => setInfoOpen((value) => !value)}><Info size={18} /></button></div>
      </header>
      {voiceCall.call.status !== 'idle' ? <div className={`call-stage${voiceCall.call.media === 'video' ? '' : ' call-stage--voice'}`}>{voiceCall.call.media === 'video' ? <VideoCallPanel contactName={peerName} status={voiceCall.call.status} error={voiceCall.call.error} muted={voiceCall.muted} cameraEnabled={voiceCall.cameraEnabled} screenSharing={voiceCall.screenSharing} screenAudioEnabled={voiceCall.screenAudioEnabled} screenAudioVolume={voiceCall.screenAudioVolume} screenAudioAvailable={voiceCall.screenAudioAvailable} screenAudioWarning={voiceCall.screenAudioWarning} screenQualityLabel={voiceCall.screenQualityLabel} onScreenAudioEnabledChange={voiceCall.setScreenAudioEnabled} onScreenAudioVolumeChange={voiceCall.changeScreenAudioVolume} remoteAudioRef={voiceCall.remoteAudioRef} remoteVideoRef={voiceCall.remoteVideoRef} localVideoRef={voiceCall.localVideoRef} onAccept={() => void voiceCall.accept()} onReject={() => void voiceCall.reject()} onToggleMute={voiceCall.toggleMute} onToggleCamera={voiceCall.toggleCamera} onToggleScreenShare={() => { if (voiceCall.screenSharing) void voiceCall.stopScreenShare(); else void voiceCall.startScreenShare().catch((error) => announce(error instanceof Error ? error.message : String(error))); }} onEndCall={() => void voiceCall.end()} /> : <VoiceCallPanel contactName={peerName} status={voiceCall.call.status} error={voiceCall.call.error} muted={voiceCall.muted} speakerEnabled={voiceCall.speakerEnabled} remoteAudioRef={voiceCall.remoteAudioRef} onAccept={() => void voiceCall.accept()} onReject={() => void voiceCall.reject()} onToggleMute={voiceCall.toggleMute} onToggleSpeaker={voiceCall.toggleSpeaker} onEndCall={() => void voiceCall.end()} />}</div> : <>
        <div className="stage-scroll" ref={scrollRef} aria-live="polite">
          <div className="day-marker"><span /> <b>{messages.length ? new Intl.DateTimeFormat([], { day: "2-digit", month: "long", year: "numeric" }).format(new Date(messages[0].createdAt)).toUpperCase() : "PRIVATE CONVERSATION"}</b> <span /></div>
          <div className="chat-intro"><div className="intro-kicker">A PRIVATE CONVERSATION <span>— MADE FOR TWO</span></div><h2>{messages.length ? <>A space for<br /><em>your conversations.</em></> : <>Good conversations<br /><em>start somewhere.</em></>}</h2><p>{messages.length ? `You and ${peerName} are connected.` : `You and ${peerName} are connected. Send the first message.`}</p></div>
          <div className="message-stream">{messagesLoading && <div className="message-state">Loading conversation…</div>}{messagesError && <div className="message-state message-state--error">{messagesError}</div>}{!messagesLoading && !messagesError && messages.length === 0 && <div className="message-state">No messages yet. Say hello.</div>}{messages.map((message, index) => <article key={message.id} className={`stream-message${message.mine ? ' stream-message--mine' : ''}`} onMouseEnter={() => setDismissedHoverActionsFor(null)} onMouseLeave={() => setDismissedHoverActionsFor((current) => current === message.id ? null : current)} onContextMenu={(event) => openMessageMenu(event, message)}>
            {!message.mine && <Avatar name={peerName} size="sm" className="stream-avatar" />}
            <div className="stream-message-body">{message.replyToMessageId && (() => { const original = messages.find((item) => item.id === message.replyToMessageId); const author = message.replyToAuthor || (original ? (original.mine ? authUser.displayName : peerName) : 'Исходное сообщение'); const preview = message.replyToContent ?? (original ? messagePreview(original) : 'Исходное сообщение недоступно'); return <div className="message-reply-preview"><Reply size={12}/><span className="message-reply-content"><b>{author}</b><span>{preview}</span></span></div>; })()}{!message.mine && (index === 0 || messages[index - 1]?.mine) && <div className="stream-author">{peerName.toUpperCase()} <span>·</span> <time>{message.time}</time></div>}{(attachmentsByMessage[message.id]?.length ?? 0) > 0 ? <div className="attachment-list">{attachmentsByMessage[message.id]?.map((attachment) => {
              const isImage = attachment.mimeType.startsWith('image/');
              const isVideo = attachment.mimeType.startsWith('video/');
              const AttachmentIcon = isImage ? FileImage : isVideo ? Film : File;
              const preview = attachmentPreviews[attachment.id];
              return <div className={`attachment-card${preview ? ' attachment-card--preview' : ''}`} key={attachment.id}>
                {preview && isImage ? <button className="attachment-image-preview" onClick={() => setSelectedPreview({ url: preview, name: attachment.originalFilename })} title="Открыть изображение">
                  <img src={preview} alt={attachment.originalFilename} loading="lazy" />
                </button> : preview && isVideo ? <video className="attachment-video-preview" src={preview} controls preload="metadata" /> : <span className="attachment-icon"><AttachmentIcon size={20} /></span>}
                <span className="attachment-info"><strong title={attachment.originalFilename}>{attachment.originalFilename}</strong><small>{formatBytes(attachment.sizeBytes)} · {isImage ? 'IMAGE' : isVideo ? 'VIDEO' : 'FILE'}{(isImage || isVideo) && !preview && attachment.sizeBytes > 20 * 1024 * 1024 ? ' · PREVIEW UNAVAILABLE (>20 MB)' : ''}</small></span>
                <button className="attachment-download" title="Скачать файл" aria-label={`Скачать ${attachment.originalFilename}`} onClick={() => void downloadAttachment(attachment)}><Download size={16} /></button>
              </div>;
            })}</div> : editingMessageId === message.id ? <form className="message-edit-form" onSubmit={(event) => { event.preventDefault(); void saveEdit(); }}><textarea value={editingDraft} autoFocus onChange={(event) => setEditingDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { setEditingMessageId(null); setEditingDraft(''); } }} /><div><button type="button" onClick={() => { setEditingMessageId(null); setEditingDraft(''); }}>Отмена</button><button type="submit" disabled={!editingDraft.trim()}>Сохранить</button></div></form> : <div className={`stream-bubble${message.deletedAt ? ' stream-bubble--deleted' : ''}`} onContextMenu={(event) => openMessageMenu(event, message)}>{message.text}</div>}{message.reactions.length > 0 && <div className="message-reactions">{Object.entries(message.reactions.reduce<Record<string, { count: number; mine: boolean }>>((acc, reaction) => { const item = acc[reaction.emoji] || { count: 0, mine: false }; item.count += 1; item.mine = item.mine || reaction.userId === authUser.id; acc[reaction.emoji] = item; return acc; }, {})).map(([emoji, data]) => <button key={emoji} className={`message-reaction${data.mine ? ' message-reaction--mine' : ''}`} onClick={() => void toggleReaction(message, emoji)} title="Убрать или добавить реакцию">{emoji}<span>{data.count}</span></button>)}</div>}
              <div className={`message-hover-actions${dismissedHoverActionsFor === message.id ? ' message-hover-actions--dismissed' : ''}`}><button title="Ответить" aria-label="Ответить" onClick={(event) => { event.currentTarget.blur(); setDismissedHoverActionsFor(message.id); beginReply(message); }}><Reply size={13}/></button>{['👍','❤️','😂'].map((emoji) => <button key={emoji} title={`Реакция ${emoji}`} aria-label={`Реакция ${emoji}`} onClick={(event) => { event.currentTarget.blur(); setDismissedHoverActionsFor(message.id); void toggleReaction(message, emoji); }}>{emoji}</button>)}</div>
              <div className="stream-meta"><time>{message.time}</time>{message.editedAt && !message.deletedAt && <span className="message-edited-label">изменено</span>}{message.mine && !message.deletedAt && <span className="message-receipt-state">{message.receipts.some((receipt) => receipt.readAt) ? 'Прочитано' : message.receipts.some((receipt) => receipt.deliveredAt) ? 'Доставлено' : 'Отправлено'}</span>}</div></div>
          </article>)}</div>
        </div>
        <div className="composer-zone">{replyTarget && <div className="composer-reply-banner"><Reply size={14}/><span><b>Ответ на сообщение</b><small>{messagePreview(replyTarget)}</small></span><button aria-label="Отменить ответ" onClick={() => setReplyTarget(null)}><X size={14}/></button></div>}<div className="composer-shell"><div className="composer-tools"><button className="composer-tool" aria-label="Attach file" onClick={uploadAttachment} disabled={!conversationId || uploading}>{uploading ? <LoaderCircle size={17} className="attachment-spinner" /> : <Paperclip size={17} />}</button><button className="composer-tool composer-tool--optional" aria-label="Add emoji" onClick={() => announce('Emoji picker is coming soon')}><Smile size={17} /></button></div><textarea ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} placeholder="Write something thoughtful…" rows={1} aria-label="Write a message" /><button className="composer-send" disabled={!draft.trim() || sending || !conversationId} aria-label="Send message" onClick={send}><Send size={16} /><span>{sending ? "Sending…" : "Send"}</span></button></div>{uploading && <div className="attachment-upload-progress" role="status"><div><span>Загрузка файла</span><strong>{uploadProgress}%</strong></div><i><b style={{ width: `${uploadProgress}%` }} /></i></div>}<div className="composer-footnote"><span>ENTER TO SEND</span><span>SHIFT + ENTER FOR A NEW LINE</span><span className="composer-lock"><ShieldCheck size={12} /> PRIVATE BY DESIGN</span></div></div>
      </>}
    </section>

    {preferencesOpen && <section className="presence-popover" role="dialog" aria-label="Профиль и статус"><div className="presence-popover-head"><strong>Мой статус</strong><button className="plain-icon" onClick={() => setPreferencesOpen(false)} aria-label="Закрыть"><X size={15}/></button></div><div className="presence-user"><Avatar name={authUser.displayName} size="lg"/><div><strong>{authUser.displayName}</strong><small>@{authUser.username}</small></div></div><div className="presence-options">{[{id:'online',label:'В сети',hint:'Доступен для общения',icon:<Circle size={13}/>},{id:'busy',label:'Не беспокоить',hint:'Приглушить уведомления',icon:<Moon size={13}/>},{id:'offline',label:'Невидимый',hint:'Показывать статус офлайн',icon:<Circle size={13}/>}].map((item) => <button key={item.id} className={`presence-option${presence===item.id?' presence-option--active':''}`} onClick={() => changePresence(item.id)}>{item.icon}<span><b>{item.label}</b><small>{item.hint}</small></span>{presence===item.id && <Check size={15}/>}</button>)}</div><button className="presence-settings-link" onClick={() => { setPreferencesOpen(false); setNotificationsOpen(true); }}><Settings2 size={14}/> Настройки уведомлений</button></section>}
    {notificationsOpen && <section className="notifications-popover" role="dialog" aria-label="Уведомления"><div className="presence-popover-head"><div><strong>Уведомления</strong><small>Локальные предпочтения приложения</small></div><button className="plain-icon" onClick={() => setNotificationsOpen(false)} aria-label="Закрыть"><X size={15}/></button></div>{notifications.length === 0 ? <div className="notification-empty"><span><BellRing size={20}/></span><b>Пока тихо</b><p>Новых уведомлений в этой сессии нет.</p></div> : <div className="notification-live-list">{notifications.map((item) => <article className={`notification-live-item${item.read ? '' : ' notification-live-item--unread'}`} key={item.id}><span className="notification-live-dot"/><div><strong>{item.senderName}</strong><p>{item.preview}</p><time>{formatMessageTime(item.createdAt)}</time></div></article>)}</div>}<div className="notification-preferences"><strong>Быстрые настройки</strong><label><span><Bell size={15}/> Сообщения</span><input type="checkbox" checked={notifyMessages} onChange={(e) => updateNotification('messages',e.target.checked)}/></label><label><span><Phone size={15}/> Входящие звонки</span><input type="checkbox" checked={notifyCalls} onChange={(e) => updateNotification('calls',e.target.checked)}/></label><label><span><Volume2 size={15}/> Звуки уведомлений</span><input type="checkbox" checked={notifySounds} onChange={(e) => updateNotification('sounds',e.target.checked)}/></label></div></section>}
    <aside className={`context-panel${infoOpen ? ' context-panel--open' : ''}`} aria-hidden={!infoOpen}>
      <div className="context-header"><span>DETAILS</span><button className="plain-icon" aria-label="Close details" onClick={() => setInfoOpen(false)}><X size={16} /></button></div>
      <div className="context-profile"><div className="context-profile-orbit"><Avatar name={peerName} size="xl" status={peerStatus} /></div><h2>{peerName}</h2><p><span className={peerStatusPip} />{peerStatusLabel}</p><div className="context-profile-note">{peer?.username || "Private contact"}</div></div>
      <div className="context-section"><div className="context-section-heading"><span>SHARED SPACE</span><button className="plain-icon" aria-label="Shared space options" onClick={() => announce('Shared space options')}><MoreHorizontal size={17} /></button></div><div className="shared-stat"><span className="shared-stat-icon"><FileText size={16} /></span><span><strong>Files</strong><small>{Object.values(attachmentsByMessage).flat().length} items shared</small></span><b>{Object.values(attachmentsByMessage).flat().filter((item) => !item.mimeType.startsWith('image/') && !item.mimeType.startsWith('video/')).length}</b></div><div className="shared-stat"><span className="shared-stat-icon"><ImageIcon size={16} /></span><span><strong>Media</strong><small>Images and videos</small></span><b>{Object.values(attachmentsByMessage).flat().filter((item) => item.mimeType.startsWith('image/') || item.mimeType.startsWith('video/')).length}</b></div></div>
      <div className="context-section context-security"><div className="context-section-heading"><span>CONNECTION</span></div><div className="security-card"><ShieldCheck size={17} /><div><strong>Private connection</strong><small>Your conversations stay between you two.</small></div></div></div>
      <div className="context-bottom"><span>OPENCORD / 01</span><span>MADE FOR TWO</span></div>
    </aside>
    {messageMenu && <div className="message-context-menu" style={{ left: messageMenu.x, top: messageMenu.y }} onClick={(event) => event.stopPropagation()}><button onClick={() => { const selected = messages.find((item) => item.id === messageMenu.id); if (selected) beginReply(selected); }}><Reply size={14}/> Ответить</button>{messages.find((item) => item.id === messageMenu.id)?.mine && (attachmentsByMessage[messageMenu.id]?.length ?? 0) === 0 && <button onClick={() => { const selected = messages.find((item) => item.id === messageMenu.id); if (selected) { setEditingMessageId(selected.id); setEditingDraft(selected.text); } setMessageMenu(null); }}><Pencil size={14}/> Редактировать</button>}{messages.find((item) => item.id === messageMenu.id)?.mine && <button className="message-context-delete" onClick={() => { setDeleteConfirmMessageId(messageMenu.id); setMessageMenu(null); }}><Trash2 size={14}/> Удалить</button>}</div>}
    {deleteConfirmMessageId && <div className="oc-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteConfirmMessageId(null); }}>
      <section className="oc-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-message-title" aria-describedby="delete-message-description">
        <div className="oc-confirm-icon"><Trash2 size={19}/></div>
        <h2 id="delete-message-title">Удалить сообщение?</h2>
        <p id="delete-message-description">Сообщение будет удалено у всех участников переписки. Это действие нельзя отменить.</p>
        <div className="oc-confirm-actions">
          <button type="button" className="oc-confirm-cancel" onClick={() => setDeleteConfirmMessageId(null)}>Отмена</button>
          <button type="button" className="oc-confirm-delete" onClick={() => void deleteMessage(deleteConfirmMessageId)}>Удалить</button>
        </div>
      </section>
    </div>}
    {selectedPreview && <div className="attachment-lightbox" role="dialog" aria-modal="true" aria-label={selectedPreview.name} onClick={() => setSelectedPreview(null)}>
      <button className="attachment-lightbox-close" aria-label="Закрыть предпросмотр" onClick={() => setSelectedPreview(null)}><X size={20} /></button>
      <img src={selectedPreview.url} alt={selectedPreview.name} onClick={(event) => event.stopPropagation()} />
      <span>{selectedPreview.name}</span>
    </div>}
    <div className="toast" role="status" aria-live="polite" data-visible={Boolean(notice)}>{notice}</div>
  </main>;
}
