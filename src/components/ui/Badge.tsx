import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'outline';

const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-ink/85 border-line dark:border-[#50505d]',
  brand: 'bg-brand-soft text-brand-strong border-brand/25 dark:text-brand dark:border-brand/35',
  success: 'bg-success-soft text-success border-success/25 dark:border-success/35',
  warning: 'bg-warning-soft text-warning border-warning/25 dark:border-warning/35',
  danger: 'bg-danger-soft text-danger border-danger/25 dark:border-danger/35',
  info: 'bg-info-soft text-info border-info/25 dark:border-info/35',
  outline: 'bg-surface-2/40 text-ink/85 border-line dark:border-[#50505d]',
};

export function Badge({
  tone = 'neutral',
  children,
  icon,
  className,
  dot,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 tracking-wide lg:px-3 lg:py-1 lg:text-[13px]',
        TONES[tone],
        className,
      )}
    >
      {dot ? <span className="h-2 w-2 rounded-full bg-current" aria-hidden /> : null}
      {icon}
      {children}
    </span>
  );
}
