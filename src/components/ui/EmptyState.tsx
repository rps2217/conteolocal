import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function EmptyState({
  icon,
  title,
  message,
  action,
  className,
}: {
  icon: ReactNode;
  title: string;
  message?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface-2 text-muted lg:h-16 lg:w-16">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-ink lg:text-lg">{title}</h3>
      {message ? <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted lg:text-base">{message}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
