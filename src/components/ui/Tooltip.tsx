import { cloneElement, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

export type TooltipProps = { content: ReactNode; children: ReactElement; side?: 'top' | 'right' | 'bottom' | 'left'; delay?: number; disabled?: boolean };
export function Tooltip({ content, children, side = 'top', delay = 450, disabled = false }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useRef(`oc-tooltip-${Math.random().toString(36).slice(2)}`);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = () => { if (disabled) return; timer.current = setTimeout(() => setOpen(true), Math.max(0, delay)); };
  const hide = () => { if (timer.current) clearTimeout(timer.current); setOpen(false); };
  if (!isValidElement(children)) return children;
  const trigger = cloneElement(children as ReactElement<Record<string, unknown>>, {
    onPointerEnter: (event: React.PointerEvent) => { (children.props as { onPointerEnter?: (event: React.PointerEvent) => void }).onPointerEnter?.(event); show(); },
    onPointerLeave: (event: React.PointerEvent) => { (children.props as { onPointerLeave?: (event: React.PointerEvent) => void }).onPointerLeave?.(event); hide(); },
    onFocus: (event: React.FocusEvent) => { (children.props as { onFocus?: (event: React.FocusEvent) => void }).onFocus?.(event); show(); },
    onBlur: (event: React.FocusEvent) => { (children.props as { onBlur?: (event: React.FocusEvent) => void }).onBlur?.(event); hide(); },
    'aria-describedby': open ? id.current : (children.props as { 'aria-describedby'?: string })['aria-describedby'],
  });
  return <span className="oc-tooltip-anchor">{trigger}{open && <span id={id.current} role="tooltip" className={`oc-tooltip oc-tooltip--${side}`}>{content}</span>}</span>;
}
