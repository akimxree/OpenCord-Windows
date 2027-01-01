import { getLocale, t, localizeE2eeText, type MessageKey } from '../../localization';

/** Shared client-side chat/message types used by the main chat and in-call chat. */
import type { MessageLifecycle } from '../protected-message/types';
import type { CommunityControl } from '../p2p/communityTransport';
export type ApiMessage = {
  messageLifecycle?:MessageLifecycle|null;
  forwarded?: import('./forwardSelection').ForwardedMetadata|null;
  communityControl?:CommunityControl|null;
  id: string;
  senderId: string;
  content: string;
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  replyToMessageId?: string | null;
  replyToAuthor?: string | null;
  replyToContent?: string | null;
  reactions?: Reaction[];
  receipts?: Receipt[];
};
export type Reaction = { userId: string; emoji: string; createdAt: string };
export type Receipt = { recipientId: string; deliveredAt?: string | null; readAt?: string | null };
export type Message = {
  messageLifecycle?:MessageLifecycle|null;
  forwarded?: import('./forwardSelection').ForwardedMetadata|null;
  id: string;
  text: string;
  time: string;
  mine: boolean;
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  replyToMessageId?: string | null;
  replyToAuthor?: string | null;
  replyToContent?: string | null;
  reactions: Reaction[];
  receipts: Receipt[];
  pending?: boolean;
};
export type OutboxEntry = {
  clientId: string;
  conversationId: string;
  content: string;
  replyToMessageId?: string | null;
  replyToAuthor?: string | null;
  replyToContent?: string | null;
  createdAt: string;
};
export type AuthUser = { id: string; username: string; displayName: string; status: string; bio?: string; showBio?: boolean; showAvatar?: boolean; showBanner?: boolean; showLastSeen?: boolean };
export type Peer = { id: string; username: string; displayName: string; status: string; lastSeenAt?: string | null };
export type DirectConversation = { conversationId: string; peer: Peer; messages: ApiMessage[] };
export type ConversationSummary = { conversationId: string; peer: Peer; lastMessage?: ApiMessage | null; updatedAt?: string; pinned?: boolean; clearedAt?: string | null; hiddenAt?: string | null; pinnedMessageIds?: string[] };
export type MessageCreatedEvent = { event: string; conversationId: string; message: ApiMessage; notify?: boolean; activeElsewhere?: boolean };
export type PresenceUpdatedEvent = { event: 'presence.updated'; userId: string; status: string; lastSeenAt?: string | null };
export type PresenceSnapshot = { userId: string; status: string; lastSeenAt?: string | null };
export type MessageActionEvent = {
  event: string;
  messageId: string;
  conversationId?: string;
  userId?: string;
  recipientId?: string;
  emoji?: string;
  createdAt?: string;
  deliveredAt?: string | null;
  readAt?: string | null;
};
export type InboxNotification = {
  id: string;
  kind?: 'message' | 'friend' | 'update' | 'call';
  conversationId: string;
  senderName: string;
  senderNameKey?:MessageKey;
  preview: string;
  previewLabel?:{key:MessageKey;vars?:Record<string,string|number>};
  createdAt: string;
  read: boolean;
};
export type Attachment = {
  id: string;
  messageId: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};
export type AttachmentUploadResult = { message: ApiMessage; attachment: Attachment };
export type PendingClipboardImage = {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
  previewUrl: string;
};

export const MAX_CLIPBOARD_IMAGE_BYTES = 25 * 1024 * 1024;
export const CLIPBOARD_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'] as const;

export function formatBytes(bytes: number) {
  const isRu = getLocale() === 'ru';
  if (bytes < 1024 * 1024) {
    const value = new Intl.NumberFormat(isRu ? 'ru-RU' : 'en-US').format(Math.max(1, Math.round(bytes / 1024)));
    return `${value} ${isRu ? 'КБ' : 'KB'}`;
  }
  const value = (bytes / (1024 * 1024)).toFixed(1);
  return `${isRu ? value.replace('.', ',') : value} ${isRu ? 'МБ' : 'MB'}`;
}

export function formatMessageTime(value: string) {
  return new Intl.DateTimeFormat(getLocale() === 'ru' ? 'ru-RU' : 'en-US', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function formatMessageDate(value: string) {
  return new Intl.DateTimeFormat(getLocale() === 'ru' ? 'ru-RU' : 'en-US', { day: '2-digit', month: 'long', year: 'numeric' })
    .format(new Date(value)).toUpperCase();
}

export function messagePreviewText(message: Pick<Message, 'deletedAt' | 'text' | 'messageLifecycle'>) {
  return message.deletedAt ? t('chat.deleted') : message.messageLifecycle?t('chat.protectedMessage'):localizeE2eeText(message.text).slice(0, 120);
}
