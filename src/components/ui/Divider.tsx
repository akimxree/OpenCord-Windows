import type { HTMLAttributes } from 'react';
export type DividerProps = HTMLAttributes<HTMLDivElement> & { orientation?: 'horizontal' | 'vertical'; decorative?: boolean };
export function Divider({ orientation = 'horizontal', decorative = true, className = '', ...props }: DividerProps) {
  return <div className={`oc-divider oc-divider--${orientation} ${className}`.trim()} role={decorative ? 'presentation' : 'separator'} aria-orientation={decorative ? undefined : orientation} {...props} />;
}
