import { useMemo, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  List,
  Lock,
  Scale,
  ScanLine,
  SlidersHorizontal,
} from 'lucide-react';
import type { CountSession } from '../types';
import { Badge } from './ui/Badge';
import { SyncPill } from './ui/SyncPill';
import { go, type SessionTab } from '../lib/router';
import { aggregateEvents } from '../lib/aggregation';
import { cn } from '../lib/cn';
import { copyText, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import { useAppSelector } from '../store/appStore';

const TABS: Array<{ id: SessionTab; label: string; icon: typeof ScanLine }> = [
  { id: 'count', label: 'Conteo', icon: ScanLine },
  { id: 'readings', label: 'Lecturas', icon: List },
  { id: 'reconcile', label: 'Cuadratura', icon: Scale },
  { id: 'settings', label: 'Sesión', icon: SlidersHorizontal },
];

export function SessionShell({
  session,
  active,
  children,
}: {
  session: CountSession;
  active: SessionTab;
  children: ReactNode;
}) {
  const allEvents = useAppSelector((s) => s.events);
  const { units, skuCount } = useMemo(() => {
    const own = allEvents.filter((event) => event.sessionId === session.id);
    const totals = aggregateEvents(own);
    let totalUnits = 0;
    for (const item of totals.values()) totalUnits += item.qty;
    return { units: totalUnits, skuCount: totals.size };
  }, [allEvents, session.id]);

  const copyCode = async () => {
    const ok = await copyText(session.code);
    if (ok) toast.success('Código copiado', session.code);
  };

  return (
    <div className="pb-20 lg:pb-2">
      <div className="mb-3 rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-card)] max-sm:-mx-1 max-sm:mb-2.5 max-sm:rounded-2xl max-sm:border-0 max-sm:bg-[#121214] max-sm:px-3 max-sm:py-2.5 max-sm:text-white max-sm:shadow-none dark:max-sm:border dark:max-sm:border-line sm:mb-4 sm:p-5">
        <div className="flex items-center gap-2.5 sm:items-start sm:gap-3.5">
          <button
            type="button"
            onClick={() => go('/')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:text-ink max-sm:border-white/15 max-sm:bg-white/10 max-sm:text-white lg:h-11 lg:w-11"
            aria-label="Volver a conteos"
          >
            <ArrowLeft className="h-4 w-4 lg:h-5 lg:w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 max-sm:hidden">
              <Badge tone={session.status === 'open' ? 'success' : 'neutral'} dot>
                {session.status === 'open' ? 'Abierta' : 'Cerrada'}
              </Badge>
              {session.mode === 'blind' ? (
                <Badge tone="warning" icon={<EyeOff className="h-3.5 w-3.5" />}>
                  A ciegas
                </Badge>
              ) : (
                <Badge tone="info" icon={<Eye className="h-3.5 w-3.5" />}>
                  Guiado
                </Badge>
              )}
              {session.location ? <Badge tone="outline">{session.location}</Badge> : null}
            </div>

            <h1 className="truncate text-[15px] font-bold tracking-tight text-ink max-sm:text-white sm:mt-2 sm:text-xl lg:text-2xl">
              {session.name}
            </h1>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted max-sm:text-neutral-300 sm:mt-1.5 sm:text-xs lg:text-sm">
              <button
                type="button"
                onClick={() => void copyCode()}
                className="inline-flex items-center gap-1.5 font-mono font-semibold text-ink/80 hover:text-brand max-sm:text-teal-300"
                title="Copiar código para unir desde otro dispositivo"
              >
                #{session.code}
                <Copy className="h-3.5 w-3.5" />
              </button>
              {session.mode === 'blind' ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300 sm:hidden">
                  <EyeOff className="h-3 w-3" /> A ciegas
                </span>
              ) : null}
              <span className="hidden items-center gap-1.5 sm:inline-flex">
                <ClipboardList className="h-4 w-4" />
                {formatNumber(units)} un · {formatNumber(skuCount)} SKU
              </span>
              <span className="hidden items-center gap-1.5 sm:inline-flex">
                {session.status === 'open' ? (
                  <>
                    <Lock className="h-4 w-4" />
                    Código de unión activo
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    Cerrada
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="shrink-0 sm:hidden">
            <SyncPill compact />
          </div>
        </div>

        <div className="mt-3.5 hidden gap-1.5 rounded-xl border border-line bg-surface-2/60 p-1.5 sm:flex">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => go({ name: 'session', sessionId: session.id, tab: tab.id })}
                className={cn(
                  'inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition lg:py-2.5 lg:text-[15px]',
                  isActive
                    ? 'bg-surface text-ink shadow-sm'
                    : 'text-muted hover:text-ink',
                )}
              >
                <Icon className="h-4 w-4 lg:h-4.5 lg:w-4.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {children}

      <nav
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 shadow-[0_-8px_24px_-18px_rgb(15_23_42/0.35)] backdrop-blur-md sm:hidden"
        aria-label="Navegación de sesión"
      >
        <div className="grid grid-cols-4">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => go({ name: 'session', sessionId: session.id, tab: tab.id })}
                className={cn(
                  'flex flex-col items-center gap-0.5 px-1 py-2 text-[10px] font-semibold transition',
                  isActive ? 'text-brand-strong dark:text-brand' : 'text-muted',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-10 items-center justify-center rounded-lg',
                    isActive && 'bg-brand-soft',
                  )}
                >
                  <Icon className="h-4 w-4" />
                </span>
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
