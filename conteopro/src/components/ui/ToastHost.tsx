import { useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import {
  dismiss,
  getToasts,
  subscribeToasts,
  type ToastKind,
} from '../../lib/toast';
import { cn } from '../../lib/cn';

const STYLES: Record<ToastKind, { box: string; icon: typeof CheckCircle2 }> = {
  success: { box: 'border-success/30 bg-surface text-ink', icon: CheckCircle2 },
  error: { box: 'border-danger/30 bg-surface text-ink', icon: XCircle },
  warning: { box: 'border-warning/30 bg-surface text-ink', icon: AlertTriangle },
  info: { box: 'border-info/30 bg-surface text-ink', icon: Info },
};

const ICON_COLOR: Record<ToastKind, string> = {
  success: 'text-success',
  error: 'text-danger',
  warning: 'text-warning',
  info: 'text-info',
};

export function ToastHost() {
  const items = useSyncExternalStore(subscribeToasts, getToasts, getToasts);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:right-4 sm:top-4 sm:items-end">
      {items.map((item) => {
        const style = STYLES[item.kind];
        const Icon = style.icon;
        return (
          <div
            key={item.id}
            role="status"
            className={cn(
              'rise pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border px-4 py-3 shadow-[var(--shadow-lift)]',
              style.box,
            )}
          >
            <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', ICON_COLOR[item.kind])} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight">{item.title}</p>
              {item.message ? (
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.message}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="-mr-1 -mt-1 flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
              aria-label="Cerrar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
