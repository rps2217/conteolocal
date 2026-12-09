import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Card({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] dark:ring-1 dark:ring-white/[0.05]',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  icon,
  action,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start gap-3 px-4 pt-4 sm:px-5 lg:gap-4 lg:px-6 lg:pt-6', className)}>
      {icon ? (
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-strong dark:text-brand lg:h-11 lg:w-11 lg:[&>svg]:h-5 lg:[&>svg]:w-5">
          {icon}
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-bold tracking-tight text-ink sm:text-base lg:text-lg">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-muted lg:text-sm">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}
