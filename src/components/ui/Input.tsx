import { forwardRef, useId, type InputHTMLAttributes } from 'react';
export type InputProps = InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string; hint?: string; wrapperClassName?: string };
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, error, hint, id, className = '', wrapperClassName = '', ...props }, ref) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  return <div className={`oc-field ${wrapperClassName}`.trim()}>
    {label && <label className="oc-field__label" htmlFor={inputId}>{label}</label>}
    <input ref={ref} id={inputId} className={`oc-input${error ? ' oc-input--error' : ''} ${className}`.trim()} aria-invalid={Boolean(error) || undefined} aria-describedby={error || hint ? messageId : undefined} {...props} />
    {(error || hint) && <span id={messageId} className={`oc-field__message${error ? ' oc-field__message--error' : ''}`} role={error ? 'alert' : undefined}>{error ?? hint}</span>}
  </div>;
});
