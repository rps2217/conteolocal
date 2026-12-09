import { cn } from '../../lib/cn';

export function Progress({
  value,
  className,
  tone = 'brand',
}: {
  value: number;
  className?: string;
  tone?: 'brand' | 'success' | 'warning' | 'danger';
}) {
  const width = `${Math.max(0, Math.min(1, value)) * 100}%`;
  const color =
    tone === 'success'
      ? 'bg-success'
      : tone === 'warning'
        ? 'bg-warning'
        : tone === 'danger'
          ? 'bg-danger'
          : 'bg-brand';
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-2 dark:bg-white/12', className)}
      role="progressbar"
      aria-valuenow={Math.round(value * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn('h-full rounded-full transition-[width] duration-500', color)}
        style={{ width }}
      />
    </div>
  );
}
