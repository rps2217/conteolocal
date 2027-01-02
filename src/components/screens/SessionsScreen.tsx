import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardList,
  CloudOff,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  KeyRound,
  Layers,
  ListChecks,
  MapPin,
  PackageOpen,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Users,
  WifiOff,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatCard } from '../ui/StatCard';
import { SearchInput } from '../ui/SearchInput';
import { Segmented } from '../ui/Segmented';
import { EmptyState } from '../ui/EmptyState';
import { Progress } from '../ui/Progress';
import { CreateSessionModal } from '../CreateSessionModal';
import { JoinSessionModal } from '../JoinSessionModal';
import { go } from '../../lib/router';

const TransferCountModal = lazy(() =>
  import('../TransferCountModal').then((m) => ({ default: m.TransferCountModal })),
);
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import type { CountEvent, CountSession } from '../../types';
import { downloadFile, formatNumber, percent, relativeTime } from '../../lib/format';
import { cn } from '../../lib/cn';
import { buildReconciliation } from '../../lib/aggregation';
import {
  dimensionReportCsv,
  exportSessionsXlsx,
  operatorReportCsv,
  reportFilename,
  sessionReportCsv,
} from '../../lib/reports';
import { toast } from '../../lib/toast';

type Filter = 'abiertas' | 'cerradas' | 'todas';

function monthKeyOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabelOf(key: string): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  return new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric' }).format(
    new Date(y, m - 1, 1),
  );
}

function sessionSummary(session: CountSession, events: CountEvent[]) {
  const own = events.filter((event) => event.sessionId === session.id);
  const counted = own.reduce((sum, event) => sum + event.delta, 0);
  const skus = new Set(own.map((event) => event.sku));
  const contributors = new Set(own.map((event) => event.userName).filter(Boolean));
  const expectedSkus = Object.keys(session.expected ?? {}).length;
  let covered = 0;
  if (expectedSkus > 0) {
    const bySku = new Map<string, number>();
    for (const event of own) bySku.set(event.sku, (bySku.get(event.sku) ?? 0) + event.delta);
    covered = [...bySku.entries()].filter(([sku, qty]) => qty > 0 && sku in session.expected).length;
  }
  return {
    counted,
    skus: skus.size,
    contributors: contributors.size,
    coverage: expectedSkus > 0 ? Math.min(1, covered / expectedSkus) : null,
    progress:
      session.hasTheoretical && session.expectedTotal > 0
        ? Math.min(1, counted / session.expectedTotal)
        : null,
    lastAt: own.reduce((max, event) => Math.max(max, event.createdAt), 0),
  };
}

export function SessionsScreen() {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      sessions: s.sessions,
      events: s.events,
      movements: s.movements,
      products: s.products,
      pendingTransferCode: s.pendingTransferCode,
      online: s.online,
      syncError: s.syncError,
      outboxCount: s.outboxCount,
    }),
    shallowEqual,
  );
  const [filter, setFilter] = useState<Filter>('abiertas');
  const [monthFilter, setMonthFilter] = useState('');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferInitialCode, setTransferInitialCode] = useState<string | undefined>(undefined);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const reportsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!state.pendingTransferCode) return;
    setTransferInitialCode(state.pendingTransferCode);
    setTransferOpen(true);
    store.setPendingTransferCode(null);
  }, [state.pendingTransferCode]);

  useEffect(() => {
    if (!reportsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (reportsRef.current && !reportsRef.current.contains(event.target as Node)) {
        setReportsOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [reportsOpen]);

  const liveSessions = state.sessions.filter((session) => !session.deletedAt);
  const openSessions = liveSessions.filter((session) => session.status === 'open');
  const activeIds = new Set(openSessions.map((session) => session.id));
  const activeEvents = state.events.filter((event) => activeIds.has(event.sessionId));
  const activeUnits = activeEvents.reduce((sum, event) => sum + event.delta, 0);
  const activeSkus = new Set(activeEvents.map((event) => event.sku)).size;
  const activeContributors = new Set(activeEvents.map((event) => event.userName)).size;
  const dashboard = useMemo(() => {
    let differences = 0;
    let pending = 0;
    let hallazgos = 0;
    for (const session of liveSessions) {
      const result = buildReconciliation({
        session,
        products: state.products,
        events: state.events.filter((event) => event.sessionId === session.id),
        movements: state.movements.filter((movement) => movement.sessionId === session.id),
      });
      differences += result.summary.faltante + result.summary.sobrante;
      pending += result.summary.pendiente;
      hallazgos += result.summary.hallazgo;
    }
    return { differences, pending, hallazgos };
  }, [liveSessions, state.events, state.movements, state.products]);

  const exportSessionReport = () => {
    downloadFile(
      reportFilename('sesiones'),
      sessionReportCsv({ sessions: liveSessions, products: state.products, events: state.events, movements: state.movements }),
      'text/csv;charset=utf-8',
    );
  };

  const exportOperatorReport = () => {
    downloadFile(
      reportFilename('operadores'),
      operatorReportCsv({ sessions: liveSessions, products: state.products, events: state.events, movements: state.movements }),
      'text/csv;charset=utf-8',
    );
  };

  const exportDimensionReport = (dimension: 'location' | 'provider') => {
    const kind = dimension === 'location' ? 'ubicaciones' : 'proveedores';
    downloadFile(
      reportFilename(kind),
      dimensionReportCsv(dimension, { sessions: liveSessions, products: state.products, events: state.events, movements: state.movements }),
      'text/csv;charset=utf-8',
    );
  };

  const exportAllExcel = async () => {
    setExportingXlsx(true);
    try {
      await exportSessionsXlsx({
        sessions: liveSessions,
        products: state.products,
        events: state.events,
        movements: state.movements,
      });
      toast.success('Excel de reportes descargado', 'Incluye Sesiones, Operadores, Ubicaciones y Proveedores.');
      setReportsOpen(false);
    } catch (caught) {
      toast.error('No se pudo exportar Excel', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setExportingXlsx(false);
    }
  };

  const closedMonths = useMemo(() => {
    const keys = new Set<string>();
    for (const s of liveSessions) {
      if (s.status === 'closed') {
        keys.add(monthKeyOf(s.closedAt || s.updatedAt || s.createdAt));
      }
    }
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [liveSessions]);

  const sessions = useMemo(() => {
    const term = query.trim().toLowerCase();
    return [...liveSessions]
      .filter((session) => {
        if (filter === 'abiertas' && session.status !== 'open') return false;
        if (filter === 'cerradas' && session.status !== 'closed') return false;
        if (monthFilter && (filter === 'cerradas' || filter === 'todas')) {
          const refTs = session.closedAt || session.updatedAt || session.createdAt;
          if (session.status === 'closed' && monthKeyOf(refTs) !== monthFilter) return false;
        }
        if (!term) return true;
        const summary = sessionSummary(session, state.events);
        return `${session.name} ${session.code} ${session.location} ${session.notes} ${session.createdBy} ${
          summary.skus
        }`
          .toLowerCase()
          .includes(term);
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        const aAt = sessionSummary(a, state.events).lastAt || a.updatedAt;
        const bAt = sessionSummary(b, state.events).lastAt || b.updatedAt;
        return bAt - aAt;
      });
  }, [liveSessions, filter, monthFilter, query, state.events]);

  return (
    <AppShell
      route={{ name: 'sessions' }}
      title="Conteos"
      subtitle={`${openSessions.length} sesión${openSessions.length === 1 ? '' : 'es'} abierta${
        openSessions.length === 1 ? '' : 's'
      } · ${formatNumber(activeUnits)} unidades contadas`}
      actions={
        <div className="hidden items-center gap-2 sm:flex">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setTransferOpen(true)}
            icon={<PackageOpen className="h-4 w-4" />}
          >
            Desde bulto / guía
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)} icon={<Plus className="h-4 w-4" />}>
            Nuevo conteo
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {state.config.demo ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-info/25 bg-info-soft px-3.5 py-2.5 text-xs text-info lg:px-4 lg:py-3 lg:text-[15px]">
            <FlaskConical className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
            <span className="flex-1">
              Estás explorando el <strong>modo demo</strong>. Los cambios viven solo en este equipo.
            </span>
            <button
              type="button"
              onClick={() => go('/settings')}
              className="font-bold underline underline-offset-2"
            >
              Conectar Google Sheets
            </button>
          </div>
        ) : null}

        {!state.online && !state.config.demo ? (
          <div className="flex items-center gap-2 rounded-2xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-xs text-warning lg:px-4 lg:py-3 lg:text-[15px]">
            <WifiOff className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
            <span>
              Sin conexión. Puedes seguir contando: las lecturas se guardan y se enviarán solas al
              recuperar la señal.
            </span>
          </div>
        ) : null}

        {state.syncError ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger lg:px-4 lg:py-3 lg:text-[15px]">
            <AlertTriangle className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
            <span className="flex-1">No se pudo sincronizar: {state.syncError}</span>
            <button
              type="button"
              onClick={() => void store.syncNow('manual')}
              className="inline-flex items-center gap-1 font-bold underline underline-offset-2"
            >
              <RefreshCw className="h-3.5 w-3.5 lg:h-4 lg:w-4" /> Reintentar
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2.5 max-sm:hidden lg:grid-cols-5">
          <StatCard
            label="Conteos abiertos"
            value={formatNumber(openSessions.length)}
            hint={`${formatNumber(liveSessions.length)} en total`}
            icon={<ClipboardList className="h-4 w-4" />}
            tone="brand"
          />
          <StatCard
            label="Unidades contadas"
            value={formatNumber(activeUnits)}
            hint="En sesiones abiertas"
            icon={<ScanLine className="h-4 w-4" />}
            tone="success"
          />
          <StatCard
            label="SKUs contados"
            value={formatNumber(activeSkus)}
            hint={`${formatNumber(activeContributors)} operario${activeContributors === 1 ? '' : 's'}`}
            icon={<ListChecks className="h-4 w-4" />}
            tone="info"
          />
          <StatCard
            label="Cambios en cola"
            value={formatNumber(state.outboxCount)}
            hint={
              state.outboxCount === 0
                ? state.config.demo
                  ? 'Modo demo local'
                  : 'Todo respaldado'
                : 'Se enviarán al sincronizar'
            }
            icon={
              state.outboxCount === 0 ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <CloudOff className="h-4 w-4" />
              )
            }
            tone={state.outboxCount === 0 ? 'success' : 'warning'}
          />
          <StatCard
            label="Diferencias"
            value={formatNumber(dashboard.differences + dashboard.hallazgos)}
            hint={`${formatNumber(dashboard.pending)} pendientes`}
            icon={<AlertTriangle className="h-4 w-4" />}
            tone={dashboard.differences + dashboard.hallazgos > 0 ? 'warning' : 'success'}
          />
        </div>

        <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-line bg-surface p-2.5 sm:hidden">
          <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Abiertos</p>
            <p className="tabular mt-0.5 text-lg font-black text-ink">{formatNumber(openSessions.length)}</p>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Contadas</p>
            <p className="tabular mt-0.5 truncate text-lg font-black text-ink">{formatNumber(activeUnits)}</p>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wide text-muted">En cola</p>
            <p className={cn('tabular mt-0.5 text-lg font-black', state.outboxCount ? 'text-warning' : 'text-success')}>
              {formatNumber(state.outboxCount)}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Alertas</p>
            <p className={cn('tabular mt-0.5 text-lg font-black', dashboard.differences + dashboard.hallazgos ? 'text-warning' : 'text-success')}>
              {formatNumber(dashboard.differences + dashboard.hallazgos)}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              ariaLabel="Filtrar sesiones"
              value={filter}
              onChange={(next) => {
                setFilter(next);
                if (next === 'abiertas') setMonthFilter('');
              }}
              options={[
                { value: 'abiertas', label: `Abiertas ${openSessions.length || ''}`.trim() },
                {
                  value: 'cerradas',
                  label: `Cerradas ${liveSessions.length - openSessions.length || ''}`.trim(),
                },
                { value: 'todas', label: 'Todas' },
              ]}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setJoinOpen(true)}
              icon={<KeyRound className="h-4 w-4" />}
            >
              Unirme por código
            </Button>
            <Button
              size="sm"
              variant="soft"
              onClick={() => setTransferOpen(true)}
              icon={<PackageOpen className="h-4 w-4" />}
              className="sm:hidden"
            >
              Desde bulto / guía
            </Button>
            {(filter === 'cerradas' || filter === 'todas') && closedMonths.length > 1 ? (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 dark:border-[#525260]">
                <Calendar className="h-3.5 w-3.5 text-muted" />
                <select
                  value={monthFilter}
                  onChange={(event) => setMonthFilter(event.target.value)}
                  aria-label="Filtrar cerradas por mes"
                  className="bg-transparent text-xs font-semibold text-ink outline-none lg:text-sm"
                >
                  <option value="">Todos los meses</option>
                  {closedMonths.map((key) => (
                    <option key={key} value={key}>
                      {monthLabelOf(key)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Buscar por nombre, código, ubicación…"
              className="flex-1 sm:w-64"
            />
            <div ref={reportsRef} className="relative hidden sm:block">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setReportsOpen((prev) => !prev)}
                icon={<Download className="h-4 w-4" />}
                aria-expanded={reportsOpen}
              >
                Reportes
              </Button>
              {reportsOpen ? (
                <div className="absolute right-0 top-11 z-30 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)] dark:border-[#525260]">
                  <button
                    type="button"
                    disabled={exportingXlsx}
                    onClick={() => void exportAllExcel()}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold text-brand-strong transition hover:bg-brand-soft dark:text-brand lg:text-sm"
                  >
                    <FileSpreadsheet className="h-4 w-4 shrink-0" />
                    <span>{exportingXlsx ? 'Generando Excel…' : 'Todo en Excel (.xlsx)'}</span>
                  </button>
                  <div className="my-1 border-t border-line" />
                  <button
                    type="button"
                    onClick={() => {
                      exportSessionReport();
                      setReportsOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-2 lg:text-sm"
                  >
                    <ClipboardList className="h-4 w-4 text-muted" /> Sesiones (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportOperatorReport();
                      setReportsOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-2 lg:text-sm"
                  >
                    <Users className="h-4 w-4 text-muted" /> Operadores (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportDimensionReport('location');
                      setReportsOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-2 lg:text-sm"
                  >
                    <MapPin className="h-4 w-4 text-muted" /> Ubicaciones (.csv)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportDimensionReport('provider');
                      setReportsOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-2 lg:text-sm"
                  >
                    <Layers className="h-4 w-4 text-muted" /> Proveedores (.csv)
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {sessions.length === 0 ? (
          <div className="rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
            <EmptyState
              icon={<Search className="h-6 w-6" />}
              title={query ? 'Sin resultados' : filter === 'cerradas' ? 'Aún no hay conteos cerrados' : 'Empieza tu primer conteo'}
              message={
                query
                  ? 'Prueba con otro nombre, código o ubicación.'
                  : 'Crea una sesión, escanea con la cámara o usa la pistola de tu PDA. También puedes unirte a una sesión existente con su código.'
              }
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setCreateOpen(true)} icon={<Plus className="h-4 w-4" />}>
                    Nuevo conteo
                  </Button>
                  <Button variant="soft" onClick={() => setTransferOpen(true)} icon={<PackageOpen className="h-4 w-4" />}>
                    Desde bulto / guía
                  </Button>
                  <Button variant="secondary" onClick={() => setJoinOpen(true)} icon={<KeyRound className="h-4 w-4" />}>
                    Unirme por código
                  </Button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sessions.map((session) => {
              const summary = sessionSummary(session, state.events);
              const closed = session.status === 'closed';
              const blind = session.mode === 'blind';
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => go({ name: 'session', sessionId: session.id, tab: 'count' })}
                  className={cn(
                    'group flex flex-col rounded-2xl border border-line bg-surface p-4 text-left shadow-[var(--shadow-card)] transition dark:ring-1 dark:ring-white/[0.05] lg:p-5',
                    'hover:-translate-y-0.5 hover:border-brand/45 hover:shadow-[var(--shadow-lift)]',
                    closed && 'opacity-90',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={closed ? 'neutral' : 'success'} dot>
                        {closed ? 'Cerrada' : 'Abierta'}
                      </Badge>
                      <Badge
                        tone={blind ? 'warning' : 'info'}
                        icon={blind ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      >
                        {blind ? 'A ciegas' : 'Guiado'}
                      </Badge>
                    </div>
                    <span className="font-mono text-xs font-semibold text-muted lg:text-sm">{session.code}</span>
                  </div>

                  <h3 className="mt-2.5 line-clamp-2 text-base font-bold leading-snug tracking-tight text-ink lg:text-lg">
                    {session.name}
                  </h3>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted lg:text-sm">
                    {session.location ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" /> {session.location}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" /> {summary.contributors || 1}
                    </span>
                    <span>{relativeTime(summary.lastAt || session.updatedAt)}</span>
                  </div>

                  <div className="mt-4 flex items-end justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                        Contado
                      </p>
                      <p className="tabular mt-0.5 text-2xl font-bold leading-none text-ink lg:text-3xl">
                        {formatNumber(summary.counted)}
                        <span className="ml-1.5 text-xs font-semibold text-muted lg:text-sm">
                          un · {summary.skus} SKU
                        </span>
                      </p>
                    </div>
                    {!blind && session.hasTheoretical && summary.coverage !== null ? (
                      <div className="text-right">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                          Cobertura SKU
                        </p>
                        <p className="tabular mt-0.5 text-lg font-bold leading-none text-brand-strong dark:text-brand lg:text-2xl">
                          {percent(summary.coverage)}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {!blind && summary.progress !== null ? (
                    <div className="mt-3">
                      <div className="mb-1.5 flex items-center justify-between text-xs text-muted lg:text-sm">
                        <span>Avance sobre teórico</span>
                        <span className="tabular font-semibold text-ink">
                          {formatNumber(summary.counted)} / {formatNumber(session.expectedTotal)}
                        </span>
                      </div>
                      <Progress value={summary.progress} tone={summary.progress >= 1 ? 'success' : 'brand'} />
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-warning-soft/70 px-2.5 py-2 text-xs font-medium text-warning lg:text-sm">
                      <EyeOff className="h-3.5 w-3.5 shrink-0 lg:h-4 lg:w-4" /> El stock teórico se revela en la
                      cuadratura.
                    </div>
                  )}

                  <div className="mt-auto pt-3.5">
                    <span className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-xs font-semibold text-ink/85 transition group-hover:border-brand/40 group-hover:text-brand-strong dark:border-[#4e4e5c] dark:group-hover:text-brand lg:text-sm">
                      {closed ? 'Ver resultados' : 'Continuar conteo'}
                      <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {!state.config.onboarded ? null : (
          <div className="hidden items-start gap-2.5 rounded-2xl border border-line bg-surface-2/60 px-4 py-3 text-xs text-muted sm:flex lg:text-sm">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-brand lg:h-5 lg:w-5" />
            <span>
              Varios equipos pueden trabajar en la misma sesión compartiendo su código. Cada lectura
              guarda operario, equipo y hora para auditoría.
            </span>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        aria-label="Nuevo conteo"
        title="Nuevo conteo"
        className="fixed bottom-21 right-4 z-40 flex h-15 w-15 items-center justify-center rounded-2xl border-2 border-white/90 bg-brand text-on-brand shadow-[0_14px_32px_-6px_rgb(0_0_0/0.65)] ring-4 ring-canvas/85 transition hover:brightness-105 active:scale-95 dark:border-teal-200 sm:hidden"
      >
        <Plus className="h-7 w-7 stroke-[2.5]" />
      </button>

      <CreateSessionModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        products={state.products}
        onCreate={async (input) => {
          const session = await store.createSession(input);
          go({ name: 'session', sessionId: session.id, tab: 'count' });
          return session;
        }}
      />
      <JoinSessionModal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        onJoin={async (code) => {
          const session = await store.joinByCode(code);
          if (!session) return false;
          go({ name: 'session', sessionId: session.id, tab: 'count' });
          return true;
        }}
      />
      {transferOpen ? (
        <Suspense fallback={null}>
          <TransferCountModal
            open={transferOpen}
            initialCode={transferInitialCode}
            onClose={() => {
              setTransferOpen(false);
              setTransferInitialCode(undefined);
            }}
            onCreated={(session) => {
              go({ name: 'session', sessionId: session.id, tab: 'count' });
            }}
            onOpenExisting={(session) => {
              go({ name: 'session', sessionId: session.id, tab: 'count' });
            }}
          />
        </Suspense>
      ) : null}
    </AppShell>
  );
}
