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
        'rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] dark:ring-1 dark:ring-white/[0.05]',
        compact ? 'px-3.5 py-3 lg:px-5 lg:py-4' : 'px-4 py-3.5 lg:px-5 lg:py-4.5',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-muted lg:text-xs">
          {label}
        </p>
        {icon ? (
          <span
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg lg:h-9 lg:w-9 lg:[&>svg]:h-5 lg:[&>svg]:w-5',
              TONES[tone],
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p
        className={cn(
          'tabular mt-1.5 font-bold leading-none tracking-tight text-ink',
          compact ? 'text-xl lg:text-2xl' : 'text-2xl lg:text-3xl',
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-1.5 truncate text-[11px] text-muted lg:text-sm">{hint}</p> : null}
    </div>
  );
}
