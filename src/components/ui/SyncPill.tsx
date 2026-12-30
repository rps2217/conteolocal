import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  FlaskConical,
  RefreshCw,
  Wifi,
} from 'lucide-react';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import { cn } from '../../lib/cn';

export function SyncPill({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const state = useAppSelector(
    (s) => ({
      phase: s.phase,
      outboxCount: s.outboxCount,
      demo: s.config.demo,
      syncError: s.syncError,
      online: s.online,
      lastSyncAt: s.lastSyncAt,
    }),
    shallowEqual,
  );
  const { phase, outboxCount, demo, syncError } = state;
  const syncing = phase === 'syncing';

  let tone = 'text-muted border-line bg-surface-2';
  let label = 'Listo';
  let icon = <Wifi className="h-3.5 w-3.5" />;

  if (demo) {
    tone = 'text-info border-info/25 bg-info-soft';
    label = 'Demo';
    icon = <FlaskConical className="h-3.5 w-3.5" />;
  } else if (!state.online) {
    tone = 'text-warning border-warning/25 bg-warning-soft';
    label = outboxCount > 0 ? `Offline · ${outboxCount} en cola` : 'Sin conexión';
    icon = <CloudOff className="h-3.5 w-3.5" />;
  } else if (phase === 'syncing') {
    tone = 'text-brand-strong border-brand/25 bg-brand-soft dark:text-brand';
    label = 'Sincronizando';
    icon = <RefreshCw className="h-3.5 w-3.5 animate-spin" />;
  } else if (phase === 'error') {
    tone = 'text-danger border-danger/25 bg-danger-soft';
    label = 'Error de sync';
    icon = <AlertTriangle className="h-3.5 w-3.5" />;
  } else if (outboxCount > 0) {
    tone = 'text-warning border-warning/25 bg-warning-soft';
    label = `${outboxCount} pendiente${outboxCount === 1 ? '' : 's'}`;
    icon = <RefreshCw className="h-3.5 w-3.5" />;
  } else if (phase === 'ok' || state.lastSyncAt) {
    tone = 'text-success border-success/25 bg-success-soft';
    label = 'Sincronizado';
    icon = <CheckCircle2 className="h-3.5 w-3.5" />;
  }

  return (
    <button
      type="button"
      onClick={() => void store.syncNow('manual')}
      disabled={syncing}
      aria-live="polite"
      title={syncError ?? (syncing ? 'Sincronización en curso' : 'Toca para sincronizar ahora')}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition hover:opacity-90 disabled:cursor-wait disabled:opacity-80 lg:px-3.5 lg:py-1.5 lg:text-sm',
        compact && 'px-2.5 py-1 text-xs lg:px-2.5 lg:py-1',
        tone,
        className,
      )}
    >
      {icon}
      <span className={cn(compact && 'sr-only')}>{label}</span>
    </button>
  );
}
