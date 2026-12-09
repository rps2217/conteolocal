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
        <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
          {label}
        </span>
      ) : null}
      <span className="relative block">
        {icon ? (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted lg:left-3.5 lg:[&>svg]:h-5 lg:[&>svg]:w-5">
            {icon}
          </span>
        ) : null}
        <input
          ref={ref}
          id={inputId}
          className={cn(
            'h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-muted/65 lg:h-12 lg:px-3.5 lg:text-base',
            'dark:border-[#525260] dark:bg-[#101013] dark:placeholder:text-muted/75',
            'focus:border-brand/70 focus:ring-2 focus:ring-brand/25',
            icon ? 'pl-9 lg:pl-11' : undefined,
            error ? 'border-danger/60 focus:border-danger focus:ring-danger/20' : undefined,
            className,
          )}
          {...rest}
        />
      </span>
      {error ? <span className="mt-1 block text-xs font-medium text-danger lg:text-sm">{error}</span> : null}
      {!error && hint ? <span className="mt-1 block text-xs text-muted lg:text-sm">{hint}</span> : null}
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
        <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
          {label}
        </span>
      ) : null}
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition lg:h-12 lg:px-3.5 lg:text-base',
          'dark:border-[#525260] dark:bg-[#101013]',
          'focus:border-brand/70 focus:ring-2 focus:ring-brand/25 disabled:opacity-60',
          className,
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? <span className="mt-1 block text-xs text-muted lg:text-sm">{hint}</span> : null}
    </label>
  );
}
