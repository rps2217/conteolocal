import { CheckCircle2, Link2, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn';

export type ScanFeedbackTone = 'duplicate' | 'warning' | 'success' | 'info';

export interface ScanFeedbackAlert {
  key: number;
  tone: ScanFeedbackTone;
  headline: string;
  subtitle: string;
  code?: string;
  /** 'double' = urgent screen flash (duplicates), 'single' = clean single pulse, 'none' = quiet OSD only */
  flash: 'double' | 'single' | 'none';
  /** 'compact' = low-profile confirmation pill for pairing/hints; 'prominent' = large centered OSD */
  size?: 'prominent' | 'compact';
  durationMs?: number;
}

interface ScanFeedbackOverlayProps {
  alert: ScanFeedbackAlert | null;
}

/**
 * Full-screen proportional flash + OSD feedback overlay for package scanning.
 * Always pointer-events-none so continuous camera/laser scanning never stalls.
 */
export function ScanFeedbackOverlay({ alert }: ScanFeedbackOverlayProps) {
  if (!alert) return null;

  const isCompact = alert.size === 'compact';

  const flashClasses =
    alert.tone === 'duplicate'
      ? 'bg-amber-500/35 ring-8 ring-inset ring-amber-500/80 dark:bg-amber-500/25 dark:ring-amber-400/85'
      : alert.tone === 'warning'
        ? 'bg-orange-500/28 ring-8 ring-inset ring-orange-500/75 dark:bg-orange-500/20 dark:ring-orange-400/80'
        : alert.tone === 'success'
          ? 'bg-emerald-500/25 ring-8 ring-inset ring-emerald-500/70 dark:bg-emerald-500/20 dark:ring-emerald-400/75'
          : '';

  const cardClasses =
    alert.tone === 'duplicate'
      ? 'border-amber-300 shadow-amber-500/35'
      : alert.tone === 'warning'
        ? 'border-orange-300 shadow-orange-500/30'
        : alert.tone === 'success'
          ? 'border-emerald-400 shadow-emerald-500/30'
          : 'border-teal-400/80 shadow-teal-500/25';

  const iconBoxClasses =
    alert.tone === 'duplicate'
      ? 'bg-amber-400 text-neutral-950 shadow-amber-500/40'
      : alert.tone === 'warning'
        ? 'bg-orange-400 text-neutral-950 shadow-orange-500/35'
        : alert.tone === 'success'
          ? 'bg-emerald-400 text-neutral-950 shadow-emerald-500/35'
          : 'bg-teal-400 text-neutral-950 shadow-teal-500/30';

  const subtitleClasses =
    alert.tone === 'duplicate'
      ? 'text-amber-300'
      : alert.tone === 'warning'
        ? 'text-orange-300'
        : alert.tone === 'success'
          ? 'text-emerald-300'
          : 'text-teal-300';

  const Icon =
    alert.tone === 'success'
      ? CheckCircle2
      : alert.tone === 'info'
        ? Link2
        : TriangleAlert;

  return (
    <div
      key={alert.key}
      role={alert.tone === 'duplicate' || alert.tone === 'warning' ? 'alert' : 'status'}
      aria-live={alert.tone === 'duplicate' || alert.tone === 'warning' ? 'assertive' : 'polite'}
      className={cn(
        'pointer-events-none fixed inset-0 z-[70] flex justify-center px-4',
        isCompact ? 'items-start pt-16 sm:pt-20' : 'items-start pt-[18vh] sm:items-center sm:pt-0',
      )}
    >
      {alert.flash !== 'none' ? (
        <div
          aria-hidden="true"
          className={cn(
            'fixed inset-0',
            alert.flash === 'double' ? 'dup-screen-flash' : 'scan-screen-flash-single',
            flashClasses,
          )}
        />
      ) : null}

      {isCompact ? (
        <div
          className={cn(
            'scan-osd-compact relative flex max-w-md items-center gap-3 rounded-2xl border-2 bg-neutral-950/92 px-4 py-3 text-left text-white shadow-2xl backdrop-blur-xl',
            cardClasses,
          )}
        >
          <span
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-md',
              iconBoxClasses,
            )}
          >
            <Icon className="h-5 w-5 stroke-[2.3]" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold tracking-tight text-white">
              {alert.headline}
            </p>
            <p className={cn('truncate text-xs font-semibold', subtitleClasses)}>
              {alert.subtitle}
            </p>
          </div>
          {alert.code ? (
            <span className="hidden max-w-[140px] shrink-0 truncate rounded-lg bg-white/10 px-2.5 py-1 font-mono text-[11px] font-bold text-white tabular-nums sm:inline">
              {alert.code}
            </span>
          ) : null}
        </div>
      ) : (
        <div
          className={cn(
            'relative flex w-full max-w-sm flex-col items-center gap-2 rounded-3xl border-2 bg-neutral-950/92 px-6 py-5 text-center text-white shadow-2xl backdrop-blur-xl sm:max-w-md sm:px-8 sm:py-6',
            alert.tone === 'warning' ? 'dup-osd-pop-long' : 'dup-osd-pop',
            cardClasses,
          )}
        >
          <div
            className={cn(
              'flex h-14 w-14 items-center justify-center rounded-2xl shadow-lg',
              iconBoxClasses,
            )}
          >
            <Icon className="h-8 w-8 stroke-[2.4]" />
          </div>

          <div className="space-y-1">
            <p className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {alert.headline}
            </p>
            <p className={cn('text-sm font-semibold sm:text-base', subtitleClasses)}>
              {alert.subtitle}
            </p>
          </div>

          {alert.code ? (
            <p className="mt-0.5 max-w-full truncate rounded-xl bg-white/10 px-3.5 py-1.5 font-mono text-sm font-bold tracking-wide text-white tabular-nums">
              {alert.code}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
