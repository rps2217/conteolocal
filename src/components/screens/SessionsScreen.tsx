import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CloudOff,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Layers,
  ListChecks,
  MapPin,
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
import { useApp, store } from '../../store/appStore';
import type { CountSession } from '../../types';
import { downloadFile, formatDateTime, formatNumber, percent, relativeTime, safeFilename, toCsv } from '../../lib/format';
import { cn } from '../../lib/cn';
import { buildReconciliation } from '../../lib/aggregation';

type Filter = 'abiertas' | 'cerradas' | 'todas';

function sessionSummary(session: CountSession, events: ReturnType<typeof useApp>['events']) {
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
  const state = useApp();
  const [filter, setFilter] = useState<Filter>('abiertas');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);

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
    const rows = liveSessions.map((session) => {
      const events = state.events.filter((event) => event.sessionId === session.id);
      const movements = state.movements.filter((movement) => movement.sessionId === session.id);
      const summary = buildReconciliation({ session, products: state.products, events, movements }).summary;
      const lastAt = events.reduce((max, event) => Math.max(max, event.createdAt), session.updatedAt);
      return [
        session.name,
        session.code,
        session.status === 'open' ? 'Abierta' : 'Cerrada',
        session.location,
        events.length,
        events.reduce((sum, event) => sum + event.delta, 0),
        new Set(events.map((event) => event.sku)).size,
        summary.pendiente,
        summary.faltante,
        summary.sobrante,
        summary.hallazgo,
        movements.length,
        formatDateTime(lastAt),
      ];
    });
    const csv = toCsv(
      ['Sesión', 'Código', 'Estado', 'Ubicación', 'Lecturas', 'Unidades', 'SKU', 'Pendientes', 'Faltantes', 'Sobrantes', 'Hallazgos', 'Movimientos', 'Última actividad'],
      rows,
    );
    downloadFile(`conteopro-reporte-sesiones-${safeFilename(new Date().toISOString().slice(0, 10))}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportOperatorReport = () => {
    const sessionsById = new Map(liveSessions.map((session) => [session.id, session]));
    const operators = new Map<string, { readings: number; units: number; sessions: Set<string>; movements: number }>();
    for (const event of state.events) {
      if (!sessionsById.has(event.sessionId)) continue;
      const name = event.userName || 'Operador';
      const current = operators.get(name) ?? { readings: 0, units: 0, sessions: new Set<string>(), movements: 0 };
      current.readings += 1;
      current.units += event.delta;
      current.sessions.add(event.sessionId);
      operators.set(name, current);
    }
    for (const movement of state.movements) {
      if (!sessionsById.has(movement.sessionId)) continue;
      const name = movement.userName || 'Operador';
      const current = operators.get(name) ?? { readings: 0, units: 0, sessions: new Set<string>(), movements: 0 };
      current.movements += 1;
      operators.set(name, current);
    }
    const csv = toCsv(
      ['Operador', 'Lecturas', 'Unidades', 'Sesiones', 'Movimientos'],
      [...operators.entries()]
        .sort((a, b) => b[1].readings - a[1].readings)
        .map(([name, item]) => [name, item.readings, item.units, item.sessions.size, item.movements]),
    );
    downloadFile(`conteopro-reporte-operadores-${safeFilename(new Date().toISOString().slice(0, 10))}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const exportDimensionReport = (dimension: 'location' | 'provider') => {
    const productsBySku = new Map(state.products.map((product) => [product.sku, product]));
    const groups = new Map<string, { readings: number; units: number; skus: Set<string>; sessions: Set<string>; movements: number }>();
    const label = dimension === 'location' ? 'Ubicación' : 'Proveedor';
    const getKey = (sku: string) => {
      const product = productsBySku.get(sku);
      const value = dimension === 'location' ? product?.location : product?.provider;
      return value?.trim() || `Sin ${dimension === 'location' ? 'ubicación' : 'proveedor'}`;
    };
    for (const event of state.events) {
      if (!liveSessions.some((session) => session.id === event.sessionId)) continue;
      const key = getKey(event.sku);
      const current = groups.get(key) ?? { readings: 0, units: 0, skus: new Set<string>(), sessions: new Set<string>(), movements: 0 };
      current.readings += 1;
      current.units += event.delta;
      current.skus.add(event.sku);
      current.sessions.add(event.sessionId);
      groups.set(key, current);
    }
    for (const movement of state.movements) {
      if (!liveSessions.some((session) => session.id === movement.sessionId)) continue;
      const key = getKey(movement.sku);
      const current = groups.get(key) ?? { readings: 0, units: 0, skus: new Set<string>(), sessions: new Set<string>(), movements: 0 };
      current.movements += 1;
      groups.set(key, current);
    }
    const csv = toCsv(
      [label, 'Lecturas', 'Unidades contadas', 'SKU', 'Sesiones', 'Movimientos'],
      [...groups.entries()]
        .sort((a, b) => b[1].units - a[1].units)
        .map(([name, item]) => [name, item.readings, item.units, item.skus.size, item.sessions.size, item.movements]),
    );
    downloadFile(
      `conteopro-reporte-${dimension === 'location' ? 'ubicaciones' : 'proveedores'}-${safeFilename(new Date().toISOString().slice(0, 10))}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
  };

  const sessions = useMemo(() => {
    const term = query.trim().toLowerCase();
    return [...liveSessions]
      .filter((session) => {
        if (filter === 'abiertas' && session.status !== 'open') return false;
        if (filter === 'cerradas' && session.status !== 'closed') return false;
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
  }, [liveSessions, filter, query, state.events]);

  return (
    <AppShell
      route={{ name: 'sessions' }}
      title="Conteos"
      subtitle={`${openSessions.length} sesión${openSessions.length === 1 ? '' : 'es'} abierta${
        openSessions.length === 1 ? '' : 's'
      } · ${formatNumber(activeUnits)} unidades contadas`}
      actions={
        <Button size="sm" onClick={() => setCreateOpen(true)} icon={<Plus className="h-4 w-4" />} className="hidden sm:inline-flex">
          Nuevo conteo
        </Button>
      }
    >
      <div className="space-y-4">
        {state.config.demo ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-info/25 bg-info-soft px-3.5 py-2.5 text-[11px] text-info">
            <FlaskConical className="h-4 w-4 shrink-0" />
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
          <div className="flex items-center gap-2 rounded-2xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[11px] text-warning">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              Sin conexión. Puedes seguir contando: las lecturas se guardan y se enviarán solas al
              recuperar la señal.
            </span>
          </div>
        ) : null}

        {state.syncError ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-[11px] text-danger">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1">No se pudo sincronizar: {state.syncError}</span>
            <button
              type="button"
              onClick={() => void store.syncNow('manual')}
              className="inline-flex items-center gap-1 font-bold underline underline-offset-2"
            >
              <RefreshCw className="h-3 w-3" /> Reintentar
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

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              ariaLabel="Filtrar sesiones"
              value={filter}
              onChange={(next) => setFilter(next)}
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
          </div>
            <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Buscar por nombre, código, ubicación…"
            className="sm:max-w-xs"
          />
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
                  <Button variant="secondary" onClick={() => setJoinOpen(true)} icon={<KeyRound className="h-4 w-4" />}>
                    Unirme por código
                  </Button>
                </div>
              }
            />
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="ghost" onClick={exportSessionReport} icon={<Download className="h-4 w-4" />}>
                Sesiones CSV
              </Button>
              <Button size="sm" variant="ghost" onClick={exportOperatorReport} icon={<Users className="h-4 w-4" />}>
                Operadores CSV
              </Button>
              <Button size="sm" variant="ghost" onClick={() => exportDimensionReport('location')} icon={<MapPin className="h-4 w-4" />}>
                Ubicaciones CSV
              </Button>
              <Button size="sm" variant="ghost" onClick={() => exportDimensionReport('provider')} icon={<Layers className="h-4 w-4" />}>
                Proveedores CSV
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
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
                    'group flex flex-col rounded-2xl border border-line bg-surface p-4 text-left shadow-[var(--shadow-card)] transition',
                    'hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-[var(--shadow-lift)]',
                    closed && 'opacity-90',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge tone={closed ? 'neutral' : 'success'} dot>
                        {closed ? 'Cerrada' : 'Abierta'}
                      </Badge>
                      <Badge
                        tone={blind ? 'warning' : 'info'}
                        icon={blind ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      >
                        {blind ? 'A ciegas' : 'Guiado'}
                      </Badge>
                    </div>
                    <span className="font-mono text-[10px] font-semibold text-muted">{session.code}</span>
                  </div>

                  <h3 className="mt-2 line-clamp-2 text-[15px] font-bold leading-snug tracking-tight text-ink">
                    {session.name}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    {session.location ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" /> {session.location}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" /> {summary.contributors || 1}
                    </span>
                    <span>{relativeTime(summary.lastAt || session.updatedAt)}</span>
                  </div>

                  <div className="mt-3 flex items-end justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                        Contado
                      </p>
                      <p className="tabular text-2xl font-bold leading-none text-ink">
                        {formatNumber(summary.counted)}
                        <span className="ml-1 text-[11px] font-semibold text-muted">
                          un · {summary.skus} SKU
                        </span>
                      </p>
                    </div>
                    {!blind && session.hasTheoretical && summary.coverage !== null ? (
                      <div className="text-right">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                          Cobertura SKU
                        </p>
                        <p className="tabular text-lg font-bold leading-none text-brand-strong dark:text-brand">
                          {percent(summary.coverage)}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  {!blind && summary.progress !== null ? (
                    <div className="mt-2.5">
                      <div className="mb-1 flex items-center justify-between text-[10px] text-muted">
                        <span>Avance sobre teórico</span>
                        <span className="tabular font-semibold text-ink">
                          {formatNumber(summary.counted)} / {formatNumber(session.expectedTotal)}
                        </span>
                      </div>
                      <Progress value={summary.progress} tone={summary.progress >= 1 ? 'success' : 'brand'} />
                    </div>
                  ) : (
                    <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-warning-soft/70 px-2 py-1.5 text-[10px] font-medium text-warning">
                      <EyeOff className="h-3 w-3 shrink-0" /> El stock teórico se revela en la
                      cuadratura.
                    </div>
                  )}

                  <div className="mt-auto pt-3">
                    <span className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3 py-2 text-[11px] font-semibold text-muted transition group-hover:border-brand/30 group-hover:text-brand-strong dark:group-hover:text-brand">
                      {closed ? 'Ver resultados' : 'Continuar conteo'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {!state.config.onboarded ? null : (
          <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-[11px] text-muted">
            <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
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
        className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-[var(--shadow-lift)] transition active:scale-95 sm:hidden"
      >
        <Plus className="h-6 w-6" />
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
    </AppShell>
  );
}
