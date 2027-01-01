import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useSurfaceEntrance } from '../../hooks/useSurfaceEntrance';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export type ModalProps = {
  /** Visible heading rendered in the dialog header. */
  title: string;
  /** Small uppercase brand line above the title (e.g. "OPENCORD / SECURITY"). */
  eyebrow?: string;
  /** Optional one-line explanation under the title. */
  description?: string;
  /** Accessible label for the close button. */
  closeLabel: string;
  onClose: () => void;
  size?: ModalSize;
  /** Extra class on the dialog surface (`.oc-modal`). */
  className?: string;
  /** Extra class on the scrollable body. */
  bodyClassName?: string;
  /** Optional icon badge shown before the title (e.g. a danger action). */
  icon?: ReactNode;
  /** Renders the brand ember dot after the title (editorial headings only). */
  titleDot?: boolean;
  /** Optional pinned footer inside the dialog. */
  footer?: ReactNode;
  /** When true the body gets its own padding (forms, lists). */
  padded?: boolean;
  children: ReactNode;
};

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

let scrollLocks = 0;
let previousOverflow = '';

function lockScroll() {
  if (scrollLocks === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = previousOverflow;
}

/**
 * Single modal primitive for every large dialog in OpenCord:
 * portal backdrop, header with close button, scrollable body, focus trap,
 * Escape / backdrop click to close and body scroll locking.
 */
export function Modal({
  title, eyebrow, description, closeLabel, onClose, size = 'lg', className = '',
  bodyClassName = '', footer, icon, titleDot = true, padded = true, children,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  useSurfaceEntrance(dialogRef,true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    lockScroll();
    const dialog = dialogRef.current;
    if (dialog) dialog.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const node = dialogRef.current;
      if (!node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((item) => item.offsetParent !== null || item === document.activeElement);
      if (items.length === 0) { event.preventDefault(); node.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      unlockScroll();
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  const content = <div
    className="oc-modal-backdrop"
    role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
  >
    <section
      ref={dialogRef}
      className={`oc-dialog oc-dialog--${size} ${className}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      tabIndex={-1}
    >
      <header className="oc-dialog__header">
        <div className={`oc-dialog__heading${icon ? ' oc-dialog__heading--with-icon' : ''}`}>
          {icon && <span className="oc-dialog__icon">{icon}</span>}
          <div className="oc-dialog__heading-text">
            {eyebrow && <span className="oc-dialog__eyebrow">{eyebrow}</span>}
            <h2 id={titleId} className="oc-dialog__title">{title}{titleDot && <span>.</span>}</h2>
            {description && <p id={descriptionId} className="oc-dialog__description">{description}</p>}
          </div>
        </div>
        <button type="button" className="oc-dialog__close" onClick={onClose} aria-label={closeLabel} title={closeLabel}>
          <X size={18} />
        </button>
      </header>
      <div className={`oc-dialog__body${padded ? '' : ' oc-dialog__body--flush'} ${bodyClassName}`.trim()}>
        {children}
      </div>
      {footer && <footer className="oc-dialog__footer">{footer}</footer>}
    </section>
  </div>;

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
