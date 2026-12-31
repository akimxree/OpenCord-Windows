import type { HTMLAttributes } from 'react';

// Invisible is a local presence choice. Remote users are always represented
// as offline when their presence is hidden; do not infer their private setting.
export type UserStatus = 'online' | 'do-not-disturb' | 'playing' | 'offline' | 'invisible';
export type StatusIndicatorProps = HTMLAttributes<HTMLSpanElement> & { status: UserStatus; label?: string };
const labels: Record<UserStatus, string> = { online: 'Online', 'do-not-disturb': 'Do not disturb', playing: 'Playing', offline: 'Offline', invisible: 'Invisible' };

export function StatusIndicator({ status, label, className = '', ...props }: StatusIndicatorProps) {
  const accessibleLabel = label ?? labels[status];
  return <span className={`oc-status oc-status--${status} ${className}`.trim()} data-status={status} role="img" aria-label={accessibleLabel} title={accessibleLabel} {...props}>
    <svg className="oc-status-glyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {status === 'invisible' ? <>
        <path d="M2 2l12 12M6 3.8A9 9 0 0 1 8 3.5c4.2 0 6.7 4.5 6.7 4.5a11 11 0 0 1-2.1 2.5M9.8 12.3c-.6.1-1.2.2-1.8.2C3.8 12.5 1.3 8 1.3 8a10.5 10.5 0 0 1 2.3-2.7M6.3 6.3a2.4 2.4 0 0 0 3.4 3.4" />
      </> : <>
        <circle cx="8" cy="8" r="6.25" />
        {status === 'online' && <circle cx="8" cy="8" r="2.15" fill="currentColor" stroke="none" />}
        {status === 'do-not-disturb' && <path d="M5.2 8h5.6" />}
        {status === 'playing' && <path d="m6.8 5.3 4.1 2.7-4.1 2.7z" fill="currentColor" stroke="none" />}
      </>}
    </svg>
  </span>;
}
