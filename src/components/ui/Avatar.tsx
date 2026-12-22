import { type HTMLAttributes, type ReactNode } from 'react';
import { StatusIndicator, type UserStatus } from './StatusIndicator';

export type AvatarProps = HTMLAttributes<HTMLSpanElement> & {
  src?: string;
  alt?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: UserStatus;
  showStatus?: boolean;
  fallback?: ReactNode;
};

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
}

export function Avatar({ src, alt, name, size = 'md', status, showStatus = status !== undefined, fallback, className = '', ...props }: AvatarProps) {
  return <span className={`oc-avatar oc-avatar--${size} ${className}`.trim()} role="img" aria-label={alt ?? name} {...props}>
    {src ? <img src={src} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }} /> : <span aria-hidden="true">{fallback ?? initials(name)}</span>}
    {showStatus && status && <StatusIndicator status={status} className="oc-avatar__status" />}
  </span>;
}
