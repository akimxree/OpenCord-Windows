import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Tooltip } from './Tooltip';

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  tooltip?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tooltip, size = 'md', className = '', children, ...props }, ref,
) {
  const button = <button ref={ref} type="button" className={`oc-icon-button oc-icon-button--${size} ${className}`.trim()} aria-label={label} title={tooltip ? undefined : label} {...props}>{children}</button>;
  return tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
});
