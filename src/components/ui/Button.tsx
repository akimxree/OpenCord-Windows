import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, disabled, leadingIcon, trailingIcon, children, className = '', ...props }, ref,
) {
  return <button ref={ref} className={`oc-button oc-button--${variant} oc-button--${size} ${className}`.trim()} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
    {loading ? <span className="oc-spinner" aria-hidden="true" /> : leadingIcon}
    {children}
    {!loading && trailingIcon}
  </button>;
});
