import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/** Subscribe to a media query without leaving stale listeners after a resize. */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])', 'textarea:not([disabled])',
  'select:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

type SheetFocusOptions<T extends HTMLElement, U extends HTMLElement> = {
  open: boolean;
  modal: boolean;
  onClose: () => void;
  panelRef: RefObject<T | null>;
  triggerRef: RefObject<U | null>;
};

/**
 * Focus handoff for an overlay sheet:
 * - opening moves focus to the sheet itself (not an input, so touch keyboards stay closed)
 * - Tab / Shift+Tab stay inside the sheet
 * - Escape closes, and focus returns to the trigger that opened it
 */
export function useSheetFocus<T extends HTMLElement, U extends HTMLElement>({
  open, modal, onClose, panelRef, triggerRef,
}: SheetFocusOptions<T, U>) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const wasModalOpen = useRef(false);

  useEffect(() => {
    if (!open || !modal) {
      if (wasModalOpen.current) {
        wasModalOpen.current = false;
        const trigger = triggerRef.current;
        const panel = panelRef.current;
        const active = document.activeElement;
        const focusWasInSheet = !active || active === document.body || Boolean(panel?.contains(active));
        if (trigger && trigger.isConnected && trigger.getClientRects().length > 0 && focusWasInSheet) {
          trigger.focus({ preventScroll: true });
        }
      }
      return;
    }

    wasModalOpen.current = true;
    const panel = panelRef.current;
    if (!panel) return;
    panel.focus({ preventScroll: true });

    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((item) => item.getClientRects().length > 0 && item.tabIndex >= 0);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [open, modal, panelRef, triggerRef]);
}

type SheetDragOptions<T extends HTMLElement> = {
  panelRef: RefObject<T | null>;
  /** Which axis the sheet travels on, and which signed delta closes it. */
  axis: 'x' | 'y';
  sign: 1 | -1;
  onDismiss: () => void;
};

/**
 * Direct drag-to-dismiss, modelled on Ben Journal's pull-down sheet:
 * the sheet follows the pointer one-to-one, a short drag cancels and settles
 * back, and a long drag or fast flick commits the dismissal. A reduced-motion
 * pointer still gets the commit/cancel decision, but the sheet never travels.
 */
export function useSheetDrag<T extends HTMLElement>({ panelRef, axis, sign, onDismiss }: SheetDragOptions<T>) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startedAt: number;
    engaged: boolean;
    distance: number;
    reduced: boolean;
  } | null>(null);
  const cleanupTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (cleanupTimer.current !== null) window.clearTimeout(cleanupTimer.current);
  }, []);

  const clearDrag = () => {
    const panel = panelRef.current;
    panel?.classList.remove('oc-sheet--dragging');
    panel?.style.removeProperty('--oc-drag');
  };

  const finish = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const target = event.currentTarget;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    const panel = panelRef.current;
    if (!panel) return;
    panel.classList.remove('oc-sheet--dragging');
    if (cancelled || !drag.engaged) {
      panel.style.removeProperty('--oc-drag');
      return;
    }

    const rect = panel.getBoundingClientRect();
    const mainSize = axis === 'y' ? rect.height : rect.width;
    const elapsed = Math.max(1, performance.now() - drag.startedAt);
    const velocity = drag.distance / elapsed;
    const commit = drag.distance > Math.min(112, mainSize * 0.32) || (drag.distance > 24 && velocity > 0.55);

    if (!commit) {
      panel.style.removeProperty('--oc-drag');
      return;
    }

    onDismissRef.current();
    // Let the close transition start from the dragged position before the
    // offset is cleared, so the next opening always starts from its edge.
    if (cleanupTimer.current !== null) window.clearTimeout(cleanupTimer.current);
    cleanupTimer.current = window.setTimeout(() => {
      panel.style.removeProperty('--oc-drag');
      cleanupTimer.current = null;
    }, 360);
  };

  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      const panel = panelRef.current;
      if (!panel) return;
      if (cleanupTimer.current !== null) {
        window.clearTimeout(cleanupTimer.current);
        cleanupTimer.current = null;
      }
      panel.style.removeProperty('--oc-drag');
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startedAt: performance.now(),
        engaged: false,
        distance: 0,
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      };
      event.preventDefault();
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const along = axis === 'y' ? dy : dx;
      const across = axis === 'y' ? dx : dy;
      if (!drag.engaged) {
        if (Math.abs(along) < 6 && Math.abs(across) < 6) return;
        if (Math.abs(across) > Math.abs(along)) {
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          clearDrag();
          return;
        }
        drag.engaged = true;
        panelRef.current?.classList.add('oc-sheet--dragging');
      }
      drag.distance = Math.max(0, along * sign);
      if (!drag.reduced) panelRef.current?.style.setProperty('--oc-drag', `${drag.distance * sign}px`);
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      finish(event, false);
    },
    onPointerCancel(event: ReactPointerEvent<HTMLElement>) {
      finish(event, true);
    },
  };
}
