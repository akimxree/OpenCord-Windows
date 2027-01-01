import { SelectionToggle, ForwardedLabel } from '../chat/forwardSelection';
import { DeferredRecordedVideo } from '../chat/DeferredRecordedVideo';
import { isDeferredRecordedVideo } from '../chat/recordedVideo';
import type { PlaybackBinding } from '../chat/sequentialPlayback';
import { MediaPlayer } from '../../components/ui/MediaPlayer';
import { useSurfaceEntrance } from '../../hooks/useSurfaceEntrance';
import { useEffect, useRef, type ReactNode, type RefObject, type MouseEvent } from 'react';
import { Copy, Download, File, FileImage, Film, Reply, X } from 'lucide-react';
import { Avatar } from '../../components/ui';
import type { Attachment, Message } from '../chat/types';
import { formatBytes } from '../chat/types';
import { t, useLocale, e2eeDisplayText } from '../../localization';

export interface CallChatPanelProps {
  contactName: string;
  avatarUrl?: string | null;
  width: number;
  messages: Message[];
  unavailableReplyIds?: ReadonlySet<string>;
  messagesLoading: boolean;
  messagesError: string;
  arrivalIds?: ReadonlySet<string>;
  onArrivalFinish?: (id: string) => void;
  onOpenProfile?: () => void;
  currentUserId: string;
  attachmentsByMessage: Record<string, Attachment[]>;
  attachmentPreviews: Record<string, string>;
  bindPlayback?: (attachment: Attachment) => PlaybackBinding | undefined;
  scrollRef: RefObject<HTMLDivElement | null>;
  composer: ReactNode;
  pinnedMessages?: ReactNode;
  renderCommunityMessage?:(message:Message)=>ReactNode;
  onClose: () => void;
  onReply: (message: Message) => void;
  onMessageContextMenu?: (event:MouseEvent<HTMLElement>,message:Message)=>void;
  selectedIds?:string[]|null;
  onSelect?:(message:Message)=>void;
  canCopy?: (message: Message) => boolean;
  canSelect?: (message: Message) => boolean;
  onCopy?: (message: Message) => void;
  onReaction: (message: Message, emoji: string) => void;
  onDownloadAttachment: (attachment: Attachment) => void;
  onPreviewAttachment: (url: string, name: string) => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '😂'];

/**
 * In-call chat sidebar. It renders the very same `messages` state, reply target,
 * reactions and composer handlers as the main conversation surface; call state
 * lives in the parent hook and is never touched when this panel opens/closes.
 */
export function CallChatPanel({
  contactName, avatarUrl, width, messages, unavailableReplyIds, messagesLoading, messagesError, arrivalIds, onArrivalFinish, onOpenProfile, currentUserId, attachmentsByMessage,
  attachmentPreviews, bindPlayback, scrollRef, composer, pinnedMessages, renderCommunityMessage, onClose, onReply, onMessageContextMenu, selectedIds, onSelect, canCopy, canSelect, onCopy, onReaction, onDownloadAttachment, onPreviewAttachment,
}: CallChatPanelProps) {
  useLocale();
  const panelEntranceRef=useRef<HTMLElement>(null);
  useSurfaceEntrance(panelEntranceRef,true);
  const nearBottomRef = useRef(true);
  const initialisedRef = useRef(false);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
      nearBottomRef.current = true;
      initialisedRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollRef]);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !initialisedRef.current || !nearBottomRef.current) return;
    const frame = requestAnimationFrame(() => { element.scrollTop = element.scrollHeight; });
    return () => cancelAnimationFrame(frame);
  }, [messages.length, scrollRef]);
  return (
    <aside ref={panelEntranceRef} className="call-chat-panel" style={{ width }} aria-label={t('callChat.aria', { name: contactName })}>
      <header className="call-chat-header">
        <div className="call-chat-header-title">
          <strong>{t('callChat.title', { name: contactName })}</strong>
          <span><i className="call-chat-typing-dot" />{t('callChat.callContinues')}</span>
        </div>
        <div className="call-chat-header-actions">
          <button type="button" className="call-chat-close" aria-label={t('callChat.close')} title={t('callChat.closeTitle')} onClick={onClose}><X size={16} /></button>
        </div>
      </header>
      {pinnedMessages}
      <div className="call-chat-scroll" ref={scrollRef} aria-live="polite" onAnimationEnd={event=>{if(event.animationName==='oc-060-arrival'&&event.target instanceof HTMLElement){const id=event.target.closest('article')?.id;if(id?.startsWith('message-'))onArrivalFinish?.(id.slice(8));}}} onScroll={(event) => { const element = event.currentTarget; nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48; }}>
        <div className="message-stream">
          {messagesLoading && <div className="message-state">{t('chat.loading')}</div>}
          {messagesError && <div className="message-state message-state--error">{messagesError}</div>}
          {!messagesLoading && !messagesError && messages.length === 0 && <div className="message-state">{t('chat.empty')}</div>}
          {messages.map((message, index) => {
            const attachments = message.messageLifecycle?[]:attachmentsByMessage[message.id] ?? [];
            const reactionSummary = Object.entries(message.reactions.reduce<Record<string, { count: number; mine: boolean }>>((acc, reaction) => {
              const item = acc[reaction.emoji] || { count: 0, mine: false };
              item.count += 1;
              item.mine = item.mine || reaction.userId === currentUserId;
              acc[reaction.emoji] = item;
              return acc;
            }, {}));
            const original = message.replyToMessageId ? messages.find((item) => item.id === message.replyToMessageId) : undefined;
            const replyAuthor = message.replyToAuthor || (original ? (original.mine ? t('chat.you') : contactName) : t('chat.originalMessage'));
            const replyText = message.replyToMessageId&&unavailableReplyIds?.has(message.replyToMessageId)?t('chat.originalUnavailable'):e2eeDisplayText(message.replyToContent ?? (original ? (original.deletedAt ? t('chat.originalUnavailable') : original.text.slice(0, 120)) : t('chat.originalUnavailable')));
            return <article key={message.id} id={'message-'+message.id} onContextMenu={event=>onMessageContextMenu?.(event,message)} className={`stream-message${selectedIds?.includes(message.id)?' is-multi-selected':''}${message.mine ? ' stream-message--mine' : ''}${message.pending ? ' stream-message--pending' : ''}`}>
              {selectedIds!==null&&selectedIds!==undefined&&(canSelect??canCopy)?.(message)&&onSelect&&<SelectionToggle checked={selectedIds.includes(message.id)} onChange={()=>onSelect(message)}/>} {!message.mine && (onOpenProfile ? <button type="button" className="stream-avatar stream-avatar-trigger" aria-label={t('profile.viewPeer') + ': ' + contactName} title={t('profile.viewPeer')} aria-haspopup="dialog" onClick={onOpenProfile}><Avatar src={avatarUrl ?? undefined} name={contactName} size="sm" /></button> : <Avatar src={avatarUrl ?? undefined} name={contactName} size="sm" className="stream-avatar" />)}
              <div className={'stream-message-body' + (arrivalIds?.has(message.id) ? ' oc-message-arrival' : '')}>
                {!message.messageLifecycle&&message.replyToMessageId && <div className="message-reply-preview"><Reply size={11} /><span className="message-reply-content"><b>{replyAuthor}</b><span>{replyText}</span></span></div>}
                {!message.mine && (index === 0 || messages[index - 1]?.mine) && <div className="stream-author">{contactName.toUpperCase()} <span>·</span> <time>{message.time}</time></div>}
                {attachments.length > 0 && <ForwardedLabel metadata={message.forwarded}/>}
                {attachments.length > 0 && <div className="attachment-list">{attachments.map((attachment) => {
                  const isImage = attachment.mimeType.startsWith('image/');
                  const isVideo = attachment.mimeType.startsWith('video/');
                  const isAudio = attachment.mimeType.startsWith('audio/');
                  const AttachmentIcon = isImage ? FileImage : isVideo ? Film : File;
                  const preview = attachmentPreviews[attachment.id];
                  return <div className={`attachment-card${preview || isDeferredRecordedVideo(attachment) ? ' attachment-card--preview' : ''}`} key={attachment.id}>
                    {preview && isImage
                      ? <button type="button" className="attachment-image-preview" onClick={() => onPreviewAttachment(preview, attachment.originalFilename)} title={t('chat.openImage')}><img src={preview} alt={attachment.originalFilename} loading="lazy" /></button>
                      : preview && isVideo
                        ? <MediaPlayer className="attachment-video-preview" src={preview} kind="video" label={attachment.originalFilename} playback={bindPlayback?.(attachment)}/>
                        : preview && isAudio ? <MediaPlayer className="attachment-audio-preview" src={preview} kind="audio" label={attachment.originalFilename} playback={bindPlayback?.(attachment)}/> : isDeferredRecordedVideo(attachment) ? <DeferredRecordedVideo attachment={attachment} accountId={currentUserId} playback={bindPlayback?.(attachment)}/> : <span className="attachment-icon"><AttachmentIcon size={18} /></span>}
                    <span className="attachment-info"><strong title={attachment.originalFilename}>{attachment.originalFilename}</strong><small>{formatBytes(attachment.sizeBytes)}</small></span>
                    <button type="button" className="attachment-download" title={t('chat.downloadFile')} aria-label={t('chat.downloadNamed', { name: attachment.originalFilename })} onClick={() => onDownloadAttachment(attachment)}><Download size={15} /></button>
                  </div>;
                })}</div>}
                {attachments.length === 0 && (renderCommunityMessage?.(message)??<div className={`stream-bubble${message.deletedAt ? ' stream-bubble--deleted' : ''}`}><ForwardedLabel metadata={message.forwarded}/>{message.deletedAt?t('chat.deleted'):e2eeDisplayText(message.text)}</div>)}
                {reactionSummary.length > 0 && <div className="message-reactions">{reactionSummary.map(([emoji, data]) => <button type="button" key={emoji} className={`message-reaction${data.mine ? ' message-reaction--mine' : ''}`} onClick={() => onReaction(message, emoji)} title={t('chat.reactionToggle')}>{emoji}<span>{data.count}</span></button>)}</div>}
                <div className="message-hover-actions" hidden={Boolean(message.messageLifecycle)}>
                  <button type="button" title={t('chat.reply')} aria-label={t('chat.reply')} onClick={() => onReply(message)}><Reply size={12} /></button>
                  {canCopy?.(message)&&onCopy&&<button type="button" title={t('chat.copyMessage')} aria-label={t('chat.copyMessage')} data-testid="copy-message" onClick={()=>onCopy(message)}><Copy size={12}/></button>}
                  {QUICK_REACTIONS.map((emoji) => <button type="button" key={emoji} title={t('chat.reactionLabel', { emoji })} aria-label={t('chat.reactionLabel', { emoji })} onClick={() => onReaction(message, emoji)}>{emoji}</button>)}
                </div>
                <div className="stream-meta">
                  <time>{message.time}</time>
                  {message.editedAt && !message.deletedAt && <span className="message-edited-label">{t('chat.edited')}</span>}
                  {message.mine && !message.deletedAt && (message.pending ? <span className="message-receipt-state">{t('chat.pending')}</span> : <span className="message-receipt-state">{message.receipts.some((receipt) => receipt.readAt) ? t('chat.read') : message.receipts.some((receipt) => receipt.deliveredAt) ? t('chat.delivered') : t('chat.sent')}</span>)}
                </div>
              </div>
            </article>;
          })}
        </div>
      </div>
      {composer}
    </aside>
  );
}
