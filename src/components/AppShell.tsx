import { useEffect, type ReactNode } from 'react';
import {
  LayoutGrid,
  Moon,
  ScanLine,
  Settings,
  Sun,
  UserRound,
  RefreshCw,
} from 'lucide-react';
import { Logo } from './ui/Logo';
import { SyncPill } from './ui/SyncPill';
import { Button } from './ui/Button';
import { useApp, store } from '../store/appStore';
import { go, type Route } from '../lib/router';
import { cn } from '../lib/cn';
import { relativeTime } from '../lib/format';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'OP';
  return `${parts[0][0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

function ThemeToggle() {
  const { config } = useApp();
  const dark =
    config.theme === 'dark' ||
    (config.theme === 'system' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  return (
    <button
      type="button"
      onClick={() => store.updateConfig({ theme: dark ? 'light' : 'dark' })}
      className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink"
      aria-label={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      title={dark ? 'Tema claro' : 'Tema oscuro'}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

function NavLink({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition',
        active
          ? 'bg-brand-soft text-brand-strong dark:text-brand'
          : 'text-muted hover:bg-surface-2 hover:text-ink',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function MobileNav({ route }: { route: Route }) {
  const sessionActive = route.name === 'session';
  const { phase, config } = useApp();
  const syncing = phase === 'syncing';
  if (sessionActive) return null;
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-3 pt-2 shadow-[0_-8px_24px_-18px_rgb(15_23_42/0.35)] backdrop-blur-md lg:hidden" aria-label="Navegación principal">
      <div className="mx-auto grid max-w-md grid-cols-3 gap-1">
        <NavLink active={route.name === 'sessions' || sessionActive} onClick={() => go('/')} icon={<LayoutGrid className="h-5 w-5" />}>
          Conteos
        </NavLink>
        <NavLink active={route.name === 'settings'} onClick={() => go('/settings')} icon={<Settings className="h-5 w-5" />}>
          Ajustes
        </NavLink>
        <button
          type="button"
          onClick={() => void store.syncNow('manual')}
          disabled={syncing || config.demo}
          className="flex w-full flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-semibold text-muted"
          aria-label="Sincronizar"
        >
          <RefreshCw className={cn('h-5 w-5', syncing && 'animate-spin')} />
          Sincronizar
        </button>
      </div>
    </nav>
  );
}

export function AppShell({
  route,
  title,
  subtitle,
  actions,
  children,
}: {
  route: Route;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const state = useApp();
  const { config } = state;
  const sessionActive = route.name === 'session';

  useEffect(() => {
    document.title = `${sessionActive ? '' : ''}${typeof title === 'string' ? title : 'ConteoPro'} · ConteoPro`;
  }, [title, sessionActive]);

  return (
    <div className="min-h-full bg-canvas text-ink">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] flex-col border-r border-line bg-surface px-4 py-5 lg:flex">
        <button type="button" onClick={() => go('/')} className="mb-6 text-left">
          <Logo withWordmark size={38} />
        </button>

        <nav className="space-y-1">
          <NavLink
            active={route.name === 'sessions' || (sessionActive && route.name === 'session')}
            onClick={() => go('/')}
            icon={<LayoutGrid className="h-4 w-4" />}
          >
            Conteos
          </NavLink>
          <NavLink
            active={route.name === 'settings'}
            onClick={() => go('/settings')}
            icon={<Settings className="h-4 w-4" />}
          >
            Ajustes
          </NavLink>
        </nav>

        <div className="mt-4 rounded-2xl border border-line bg-surface-2/70 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Sincronización
            </span>
            <SyncPill compact />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {config.demo
              ? 'Modo demostración: los datos viven solo en este dispositivo.'
              : state.lastSyncAt
                ? `Última sincronización ${relativeTime(state.lastSyncAt)}.`
                : 'Aún no se ha sincronizado con Google Sheets.'}
          </p>
          {state.outboxCount > 0 ? (
            <p className="mt-1 text-[11px] font-semibold text-warning">
              {state.outboxCount} cambio{state.outboxCount === 1 ? '' : 's'} en cola local
            </p>
          ) : null}
          {!config.demo ? (
            <Button
              size="sm"
              variant="secondary"
              block
              className="mt-2.5"
              onClick={() => void store.syncNow('manual')}
            >
              Sincronizar ahora
            </Button>
          ) : null}
        </div>

        <div className="mt-auto pt-4">
          <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-2/50 p-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-xs font-bold text-on-brand">
              {initials(config.userName || 'Operador')}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-ink">
                {config.userName || 'Operador'}
              </p>
              <p className="truncate text-[10px] text-muted">{config.deviceName || 'Este dispositivo'}</p>
            </div>
            <button
              type="button"
              onClick={() => go('/settings')}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
              aria-label="Ajustes de usuario"
            >
              <UserRound className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-h-full min-w-0 flex-col lg:pl-[264px]">
        <header
          className={cn(
            'safe-top sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur-md',
            sessionActive && 'max-sm:hidden',
          )}
        >
          <div className="mx-auto flex w-full max-w-[1480px] items-center gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
            <button type="button" onClick={() => go('/')} className="lg:hidden">
              <Logo size={32} />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[15px] font-bold tracking-tight text-ink sm:text-base">
                  {title}
                </h1>
              </div>
              {subtitle ? (
                <p className="hidden truncate text-[11px] text-muted sm:block">{subtitle}</p>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              {actions}
              <SyncPill />
              <ThemeToggle />
              <button
                type="button"
                onClick={() => go('/settings')}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink lg:hidden"
                aria-label="Ajustes"
              >
                <Settings className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1480px] flex-1 px-4 py-4 pb-24 sm:px-6 sm:py-5 sm:pb-24 lg:px-8 lg:pb-5">
          {children}
        </main>
      </div>
      <MobileNav route={route} />
    </div>
  );
}

export function ScanLineIcon({ className }: { className?: string }) {
  return <ScanLine className={className} />;
}
