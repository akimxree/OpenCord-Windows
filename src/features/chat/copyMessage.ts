import { isE2eeReplyPlaceholderText, isE2eeUndecryptableText, t } from '../../localization';

// Only normal user text is offered for copying. Native typed controls are
// projected to fixed captions; refuse those too while their receipt loads.
const NATIVE_CONTROL_CAPTIONS = new Set([
  '[Community invitation]', '[Community connection request]', '[Community connection response]',
  '[Community deletion notice]', '[Community control message]', '[Community control unavailable]',
]);
const RESERVED_MARKER = /(?:OCE2E1|OCMDE1|OCMDE2|OCATT1|OCP2P-CTRL1|ocp2p1|OCFWD1|OCFWDATT1):/i;

export function copyableUserText(text: string): string | null {
  if(text==='[Protected message]')return null;
  const trimmed = text.trim();
  if (!trimmed || isE2eeUndecryptableText(trimmed) || isE2eeReplyPlaceholderText(trimmed)
    || trimmed===t('chat.undecryptable') || trimmed===t('chat.encryptedReply')
    || NATIVE_CONTROL_CAPTIONS.has(trimmed) || trimmed==='Сообщение 0.6.1' || trimmed==='Message 0.6.1' || RESERVED_MARKER.test(trimmed) || trimmed.startsWith('📎 ')) return null;
  return text;
}

/** Explicit user gesture only: use the WebView Clipboard API when supported;
 * a temporary text-only textarea provides a fallback without exposing markup.
 * Restore the existing focus/selection and report failure rather than pretend. */
export async function copyUserMessage(text: string): Promise<void> {
  if (copyableUserText(text) === null) throw new Error('Message cannot be copied.');
  try {
    if (typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch { /* WebView permission or insecure-context fallback */ }
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const input = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : null;
  const inputSelection = input ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection } : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(field);
  let copied = false;
  try {
    field.focus({ preventScroll: true });
    field.select();
    copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  } finally {
    field.remove();
    if (focused?.isConnected) {
      focused.focus({ preventScroll: true });
      if (input && inputSelection?.start !== null && inputSelection?.end !== null && inputSelection) {
        try { input.setSelectionRange(inputSelection.start, inputSelection.end, inputSelection.direction ?? undefined); } catch { /* non-text input */ }
      }
    }
    if (selection && ranges.length) {
      try { selection.removeAllRanges(); ranges.forEach(range => selection.addRange(range)); } catch { /* detached selection */ }
    }
  }
  if (!copied) throw new Error('Clipboard unavailable.');
}
