import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

const TONES = {
  brand: 'bg-brand-soft text-brand-strong dark:text-brand',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  neutral: 'bg-surface-2 text-muted',
} as const;

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  className,
  compact = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: keyof typeof TONES;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]',
        compact ? 'px-3 py-2.5' : 'px-4 py-3.5',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
          {label}
        </p>
        {icon ? (
          <span
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
              TONES[tone],
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p
        className={cn(
          'tabular mt-1 font-bold leading-none tracking-tight text-ink',
          compact ? 'text-xl' : 'text-2xl',
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1.5 truncate text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}
