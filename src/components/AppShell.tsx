import { useEffect, useState, type ReactNode } from 'react';
import {
  LayoutGrid,
  LockKeyhole,
  Moon,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  ScanLine,
  Settings,
  Sun,
  UserRound,
  RefreshCw,
} from 'lucide-react';
import { Logo } from './ui/Logo';
import { SyncPill } from './ui/SyncPill';
import { Button } from './ui/Button';
import { shallowEqual, store, useAppSelector } from '../store/appStore';
import { go, type Route } from '../lib/router';
import { cn } from '../lib/cn';
import { relativeTime } from '../lib/format';
import { APP_BUILD_STAMP } from '../lib/version';
import { lockDevice } from '../lib/authLock';
import { ROLE_LABEL } from '../lib/permissions';

const SIDEBAR_COLLAPSED_KEY = 'conteopro.sidebar.collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'OP';
  return `${parts[0][0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

function ThemeToggle() {
  const theme = useAppSelector((s) => s.config.theme);
  const dark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  return (
    <button
      type="button"
      onClick={() => store.updateConfig({ theme: dark ? 'light' : 'dark' })}
      className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink dark:border-[#50505d] dark:hover:bg-surface-2 lg:h-11 lg:w-11"
      aria-label={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      title={dark ? 'Tema claro' : 'Tema oscuro'}
    >
      {dark ? <Sun className="h-4.5 w-4.5 lg:h-5 lg:w-5" /> : <Moon className="h-4.5 w-4.5 lg:h-5 lg:w-5" />}
    </button>
  );
}

function NavLink({
  active,
  collapsed,
  label,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  collapsed?: boolean;
  label: string;
  onClick: () => void;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={cn(
        'flex w-full items-center rounded-xl font-semibold transition',
        collapsed
          ? 'h-13 justify-center px-0'
          : 'gap-3.5 px-3.5 py-3 text-left text-base',
        active
          ? 'bg-brand-soft text-brand-strong dark:text-brand'
          : 'text-muted hover:bg-surface-2 hover:text-ink',
      )}
    >
      <span className="shrink-0">{icon}</span>
      {collapsed ? null : <span className="truncate">{children}</span>}
    </button>
  );
}

function MobileNav({ route }: { route: Route }) {
  const sessionActive = route.name === 'session';
  const { syncing, demo } = useAppSelector(
    (s) => ({ syncing: s.phase === 'syncing', demo: s.config.demo }),
    shallowEqual,
  );
  if (sessionActive) return null;
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-2 pt-1.5 shadow-[0_-8px_24px_-18px_rgb(15_23_42/0.35)] backdrop-blur-md lg:hidden" aria-label="Navegación principal">
      <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
        <button
          type="button"
          onClick={() => go('/')}
          className={cn(
            'flex min-h-[44px] w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-semibold transition',
            route.name === 'sessions'
              ? 'bg-brand-soft text-brand-strong dark:text-brand'
              : 'text-muted hover:bg-surface-2 hover:text-ink',
          )}
        >
          <LayoutGrid className="h-5 w-5" />
          Conteos
        </button>
        <button
          type="button"
          onClick={() => go('/packages')}
          className={cn(
            'flex min-h-[44px] w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-semibold transition',
            route.name === 'packages'
              ? 'bg-brand-soft text-brand-strong dark:text-brand'
              : 'text-muted hover:bg-surface-2 hover:text-ink',
          )}
        >
          <PackageCheck className="h-5 w-5" />
          Bultos
        </button>
        <button
          type="button"
          onClick={() => go('/settings')}
          className={cn(
            'flex min-h-[44px] w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-semibold transition',
            route.name === 'settings'
              ? 'bg-brand-soft text-brand-strong dark:text-brand'
              : 'text-muted hover:bg-surface-2 hover:text-ink',
          )}
        >
          <Settings className="h-5 w-5" />
          Ajustes
        </button>
        <button
          type="button"
          onClick={() => void store.syncNow('manual')}
          disabled={syncing || demo}
          className="flex min-h-[44px] w-full flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-semibold text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-50"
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
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      phase: s.phase,
      lastSyncAt: s.lastSyncAt,
      outboxCount: s.outboxCount,
    }),
    shallowEqual,
  );
  const { config } = state;
  const sessionActive = route.name === 'session';
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* noop */
      }
      return next;
    });
  };

  useEffect(() => {
    document.title = `${typeof title === 'string' ? title : 'ConteoPro'} · ConteoPro`;
  }, [title]);

  return (
    <div className="min-h-full bg-canvas text-ink">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-line bg-surface py-5 transition-[width,padding] duration-200 lg:flex',
          sidebarCollapsed ? 'w-[88px] px-3' : 'w-[284px] px-4',
        )}
      >
        <div
          className={cn(
            'mb-6 flex items-center',
            sidebarCollapsed ? 'flex-col gap-3' : 'justify-between gap-2',
          )}
        >
          <button
            type="button"
            onClick={() => go('/')}
            className="text-left"
            title="ConteoPro — Inicio"
          >
            <Logo withWordmark={!sidebarCollapsed} size={40} />
          </button>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Contraer barra lateral'}
            title={sidebarCollapsed ? 'Expandir barra lateral' : 'Contraer barra lateral'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:border-brand/40 hover:text-ink"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-5 w-5" />
            ) : (
              <PanelLeftClose className="h-5 w-5" />
            )}
          </button>
        </div>

        <nav className="space-y-1.5">
          <NavLink
            active={route.name === 'sessions' || (sessionActive && route.name === 'session')}
            collapsed={sidebarCollapsed}
            label="Conteos"
            onClick={() => go('/')}
            icon={<LayoutGrid className={sidebarCollapsed ? 'h-6 w-6' : 'h-5 w-5'} />}
          >
            Conteos
          </NavLink>
          <NavLink
            active={route.name === 'packages'}
            collapsed={sidebarCollapsed}
            label="Bultos cerrados"
            onClick={() => go('/packages')}
            icon={<PackageCheck className={sidebarCollapsed ? 'h-6 w-6' : 'h-5 w-5'} />}
          >
            Bultos
          </NavLink>
          <NavLink
            active={route.name === 'settings'}
            collapsed={sidebarCollapsed}
            label="Ajustes"
            onClick={() => go('/settings')}
            icon={<Settings className={sidebarCollapsed ? 'h-6 w-6' : 'h-5 w-5'} />}
          >
            Ajustes
          </NavLink>
        </nav>

        {sidebarCollapsed ? (
          <div className="mt-5 flex flex-col items-center gap-2.5">
            <SyncPill compact />
            {!config.demo ? (
              <button
                type="button"
                onClick={() => void store.syncNow('manual')}
                disabled={state.phase === 'syncing'}
                title="Sincronizar ahora"
                aria-label="Sincronizar ahora"
                className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:border-brand/40 hover:text-ink disabled:opacity-60"
              >
                <RefreshCw className={cn('h-5 w-5', state.phase === 'syncing' && 'animate-spin')} />
              </button>
            ) : null}
          </div>
        ) : (
          <div className="mt-5 rounded-2xl border border-line bg-surface-2 p-4 dark:border-[#50505d]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-muted">
                Sincronización
              </span>
              <SyncPill compact />
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-muted">
              {config.demo
                ? 'Modo demostración: los datos viven solo en este dispositivo.'
                : state.lastSyncAt
                  ? `Última sincronización ${relativeTime(state.lastSyncAt)}.`
                  : 'Aún no se ha sincronizado con Google Sheets.'}
            </p>
            {state.outboxCount > 0 ? (
              <p className="mt-1.5 text-sm font-semibold text-warning">
                {state.outboxCount} cambio{state.outboxCount === 1 ? '' : 's'} en cola local
              </p>
            ) : null}
            {!config.demo ? (
              <Button
                size="sm"
                variant="secondary"
                block
                className="mt-3"
                onClick={() => void store.syncNow('manual')}
              >
                Sincronizar ahora
              </Button>
            ) : null}
          </div>
        )}

        <div className="mt-auto pt-4">
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={lockDevice}
                title="Bloquear / Cambiar acceso"
                aria-label="Bloquear o cambiar acceso"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:border-brand/40 hover:text-ink"
              >
                <LockKeyhole className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={() => go('/settings')}
                title={`${config.userName || 'Operador'} · ${ROLE_LABEL[config.role]} · ${config.deviceName || 'Este dispositivo'}`}
                aria-label="Ajustes de usuario"
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-brand shadow-xs transition hover:opacity-90"
              >
                {initials(config.userName || 'Operador')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-2 p-3 dark:border-[#50505d]">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-brand">
                {initials(config.userName || 'Operador')}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">
                  {config.userName || ROLE_LABEL[config.role]}
                </p>
                <p className="truncate text-xs text-muted">
                  {ROLE_LABEL[config.role]}
                  {config.deviceName ? ` · ${config.deviceName}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={lockDevice}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                aria-label="Bloquear o cambiar acceso"
                title="Bloquear / Cambiar acceso"
              >
                <LockKeyhole className="h-4.5 w-4.5" />
              </button>
              <button
                type="button"
                onClick={() => go('/settings')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink"
                aria-label="Ajustes de usuario"
                title="Ajustes de usuario"
              >
                <UserRound className="h-4.5 w-4.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      <div
        className={cn(
          'flex min-h-full min-w-0 flex-col transition-[padding] duration-200',
          sidebarCollapsed ? 'lg:pl-[88px]' : 'lg:pl-[284px]',
        )}
      >
        <header
          className={cn(
            'safe-top sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur-md',
            sessionActive && 'max-sm:hidden',
          )}
        >
          <div className="mx-auto flex w-full max-w-[1600px] items-center gap-3 px-4 py-3 sm:px-6 lg:px-8 lg:py-3.5">
            <button type="button" onClick={() => go('/')} className="lg:hidden">
              <Logo size={32} />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold tracking-tight text-ink sm:text-lg lg:text-2xl">
                  {title}
                </h1>
                <span
                  className="shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-muted sm:text-[11px]"
                  title={`Última actualización: ${APP_BUILD_STAMP}`}
                >
                  {APP_BUILD_STAMP}
                </span>
              </div>
              {subtitle ? (
                <p className="hidden truncate text-xs text-muted sm:block lg:text-sm">{subtitle}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {actions}
              <div className="hidden sm:block">
                <SyncPill />
              </div>
              <ThemeToggle />
              <button
                type="button"
                onClick={lockDevice}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink dark:border-[#50505d] lg:hidden"
                aria-label="Bloquear o cambiar acceso"
                title="Bloquear / Cambiar acceso"
              >
                <LockKeyhole className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 py-4 pb-24 sm:px-6 sm:py-5 sm:pb-24 lg:px-8 lg:py-6 lg:pb-8">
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
