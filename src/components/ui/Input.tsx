import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: ReactNode;
  error?: string;
  icon?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, icon, className, id, ...rest },
  ref,
) {
  const inputId = id ?? rest.name;
  return (
    <label className="block" htmlFor={inputId}>
      {label ? (
        <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
          {label}
        </span>
      ) : null}
      <span className="relative block">
        {icon ? (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
            {icon}
          </span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            'h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-muted/60',
            'focus:border-brand/60 focus:ring-2 focus:ring-brand/20',
            icon ? 'pl-9' : undefined,
            error ? 'border-danger/60 focus:border-danger focus:ring-danger/20' : undefined,
            className,
          )}
          {...rest}
        />
      </span>
      {error ? <span className="mt-1 block text-[11px] font-medium text-danger">{error}</span> : null}
      {!error && hint ? <span className="mt-1 block text-[11px] text-muted">{hint}</span> : null}
    </label>
  );
});

export function Select({
  label,
  value,
  onChange,
  options,
  hint,
  className,
  disabled,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      {label ? (
        <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
          {label}
        </span>
      ) : null}
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition',
          'focus:border-brand/60 focus:ring-2 focus:ring-brand/20 disabled:opacity-60',
          className,
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? <span className="mt-1 block text-[11px] text-muted">{hint}</span> : null}
    </label>
  );
}
