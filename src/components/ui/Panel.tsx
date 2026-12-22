import type { HTMLAttributes } from 'react';

export type PanelProps = HTMLAttributes<HTMLDivElement> & { variant?: 'default' | 'raised' | 'subtle'; padded?: boolean };
export function Panel({ variant = 'default', padded = true, className = '', ...props }: PanelProps) {
  return <div className={`oc-panel oc-panel--${variant}${padded ? ' oc-panel--padded' : ''} ${className}`.trim()} {...props} />;
}
