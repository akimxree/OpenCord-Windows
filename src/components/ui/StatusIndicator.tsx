import type { HTMLAttributes } from 'react';

export type UserStatus = 'online' | 'do-not-disturb' | 'playing' | 'offline';
export type StatusIndicatorProps = HTMLAttributes<HTMLSpanElement> & { status: UserStatus; label?: string };
const labels: Record<UserStatus, string> = { online: 'Online', 'do-not-disturb': 'Do not disturb', playing: 'Playing', offline: 'Offline' };

export function StatusIndicator({ status, label, className = '', ...props }: StatusIndicatorProps) {
  const accessibleLabel = label ?? labels[status];
  return <span className={`oc-status oc-status--${status} ${className}`.trim()} data-status={status} role="img" aria-label={accessibleLabel} title={accessibleLabel} {...props}><span aria-hidden="true" /></span>;
}
