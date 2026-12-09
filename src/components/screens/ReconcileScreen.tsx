import { useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Equal,
  FileSpreadsheet,
  Info,
  ListFilter,
  Lock,
  PackageSearch,
  Printer,
  Repeat2,
  RotateCcw,
  Scale,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatCard } from '../ui/StatCard';
import { Progress } from '../ui/Progress';
import { SearchInput } from '../ui/SearchInput';
import { Segmented } from '../ui/Segmented';
import { EmptyState } from '../ui/EmptyState';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { useConfirm } from '../ui/Confirm';
import { useApp, store } from '../../store/appStore';
import type { CatalogProduct, CountSession, ReconciliationRow, ReconStatus } from '../../types';
import { buildReconciliation, filterReconciliation, formatDelta } from '../../lib/aggregation';
import { downloadFile, formatDateTime, formatNumber, formatSigned, percent, safeFilename, toCsv } from '../../lib/format';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';
import { canCloseSession, canManageConnection } from '../../lib/permissions';

const STATUS: Record<ReconStatus, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'info' }> = {
  ok: { label: 'Cuadra', tone: 'success' },
  faltante: { label: 'Faltante', tone: 'danger' },
  sobrante: { label: 'Sobrante', tone: 'warning' },
  pendiente: { label: 'Sin contar', tone: 'neutral' },
  hallazgo: { label: 'Hallazgo', tone: 'info' },
};

type Filter = 'todos' | 'diferencias' | 'sin_contar' | ReconStatus;

export function ReconcileScreen({ session }: { session: CountSession }) {
  const state = useApp();
  const confirm = useConfirm();
  const [filter, setFilter] = useState<Filter>('todos');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [quantityOpen, setQuantityOpen] = useState(false);
  const [quantityTarget, setQuantityTarget] = useState<QuantityTarget | null>(null);
  const [movementOpen, setMovementOpen] = useState(false);
  const [movementProduct, setMovementProduct] = useState<CatalogProduct | null>(null);
  const [busy, setBusy] = useState(false);

  const sessionEvents = useMemo(
    () => state.events.filter((event) => event.sessionId === session.id),
    [state.events, session.id],
  );
  const sessionMovements = useMemo(
    () => state.movements.filter((movement) => movement.sessionId === session.id),
    [state.movements, session.id],
  );

  const reconciliation = useMemo(
    () =>
      buildReconciliation({
        session,
        products: state.products,
        events: sessionEvents,
        movements: sessionMovements,
      }),
    [session, state.products, sessionEvents, sessionMovements],
  );

  const { rows, summary } = reconciliation;
  const productBySku = useMemo(
    () => new Map(state.products.map((product) => [product.sku, product])),
    [state.products],
  );

  const counts = useMemo(() => {
    const base: Record<ReconStatus, number> = {
      ok: 0,
      faltante: 0,
      sobrante: 0,
      pendiente: 0,
      hallazgo: 0,
    };
    for (const row of rows) base[row.status] += 1;
    return base;
  }, [rows]);

  const filtered = useMemo(
    () => filterReconciliation(rows, filter, query),
    [rows, filter, query],
  );
  const visible = filtered.slice(0, limit);
  const differences = counts.faltante + counts.sobrante + counts.hallazgo;

  const openQuantity = (row: ReconciliationRow) => {
    const product = productBySku.get(row.sku);
    setQuantityTarget({
      sku: row.sku,
      name: row.name,
      barcode: row.barcode,
      unit: product?.unit,
      current: row.counted,
      expected: session.hasTheoretical ? row.effectiveExpected : undefined,
    });
    setQuantityOpen(true);
  };

  const openMovement = (row: ReconciliationRow) => {
    const product = productBySku.get(row.sku);
    if (!product) {
      toast.info('Producto no catalogado', 'Los hallazgos no admiten movimientos de stock.');
      return;
    }
    setMovementProduct(product);
    setMovementOpen(true);
  };

  const closeSession = async () => {
    const ok = await confirm({
      title: 'Cerrar el conteo',
      message: (
        <div>
          <p className="mb-2">Este es el resumen antes de bloquear nuevas lecturas:</p>
          <ul className="space-y-1 text-[12px]">
            <li><strong>{sessionEvents.length}</strong> lecturas registradas.</li>
            <li><strong>{summary.pendiente}</strong> SKU sin contar.</li>
            <li><strong>{differences}</strong> diferencias para revisar.</li>
            <li><strong>{sessionMovements.length}</strong> movimientos de stock.</li>
          </ul>
          <p className="mt-2">
            Podrás reabrirla o archivarla en Google Sheets.
          </p>
        </div>
      ),
      confirmLabel: 'Cerrar conteo',
      variant: 'warning',
    });
    if (!ok) return;
    const updated = await store.updateSession(session.id, { status: 'closed' });
    if (updated) toast.success('Conteo cerrado', 'Los resultados quedaron guardados.');
  };

  const reopenSession = async () => {
    const ok = await confirm({
      title: 'Reabrir el conteo',
      message: 'La sesión volverá a aceptar lecturas. Los eventos ya registrados se conservan.',
      confirmLabel: 'Reabrir',
      variant: 'default',
    });
    if (!ok) return;
    const updated = await store.updateSession(session.id, { status: 'open' });
    if (updated) toast.success('Conteo reabierto');
  };

  const archive = async () => {
    setBusy(true);
    try {
      const result = await store.archiveSession(session.id);
      toast.success('Resultados archivados', `${result.rows} filas agregadas a ${result.sheet}.`);
    } catch (caught) {
      toast.error('No se pudo archivar', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const csv = toCsv(
      [
        'SKU',
        'Producto',
        'Código',
        'Stock teórico',
        'Movimientos',
        'Teórico ajustado',
        'Contado',
        'Diferencia',
        'Estado',
        'Operarios',
        'Eventos',
        'Última lectura',
      ],
      rows.map((row) => [
        row.sku,
        row.name,
        row.barcode,
        row.expected,
        row.movements,
        row.effectiveExpected,
        row.counted,
        row.diff,
        STATUS[row.status].label,
        row.contributors.join(' | '),
        row.events,
        row.lastAt ? new Date(row.lastAt).toLocaleString('es-CL') : '',
      ]),
    );
    downloadFile(
      `cuadratura-${safeFilename(session.code || session.name)}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    toast.success('Cuadratura exportada', `${rows.length} SKU en CSV.`);
  };

  const submitMovement = async (draft: MovementDraft) => {
    try {
      await store.addMovement({
        sessionId: session.id,
        sku: draft.product.sku,
        skuName: draft.product.name,
        delta: draft.delta,
        kind: draft.kind,
        note: draft.note || undefined,
      });
      toast.success('Movimiento registrado', `${formatSigned(draft.delta)} ${draft.product.name}`);
    } catch (caught) {
      toast.error('No se pudo registrar', caught instanceof Error ? caught.message : String(caught));
    }
  };

  return (
    <div className="space-y-3">
      {/* Resumen compacto de 1 fila en móvil */}
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-line bg-surface p-2 sm:hidden">
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Contado</p>
          <p className="tabular mt-0.5 truncate text-sm font-black text-ink">
            {formatNumber(summary.countedUnits)}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Teórico</p>
          <p className="tabular mt-0.5 truncate text-sm font-black text-ink">
            {session.hasTheoretical ? formatNumber(summary.expectedUnits) : '—'}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Dif.</p>
          <p
            className={cn(
              'tabular mt-0.5 truncate text-sm font-black',
              !session.hasTheoretical
                ? 'text-muted'
                : summary.diffUnits === 0
                  ? 'text-success'
                  : summary.diffUnits < 0
                    ? 'text-danger'
                    : 'text-warning',
            )}
          >
            {session.hasTheoretical ? formatDelta(summary.diffUnits) : '—'}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Cob.</p>
          <p
            className={cn(
              'tabular mt-0.5 truncate text-sm font-black',
              summary.coverage >= 0.95 ? 'text-success' : 'text-brand-strong dark:text-brand',
            )}
          >
            {session.hasTheoretical ? percent(summary.coverage) : '—'}
          </p>
        </div>
      </div>

      {/* Tarjetas completas en tablet / escritorio */}
      <div className="hidden grid-cols-2 gap-2.5 sm:grid lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Contado"
          value={formatNumber(summary.countedUnits)}
          hint={`${formatNumber(summary.countedSkus)} SKU con lecturas`}
          icon={<Scale className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="brand"
          compact
        />
        <StatCard
          label="Teórico ajustado"
          value={session.hasTheoretical ? formatNumber(summary.expectedUnits) : '—'}
          hint={
            session.hasTheoretical
              ? `${formatNumber(summary.expectedSkus)} SKU en alcance`
              : 'Catálogo sin columna de stock'
          }
          icon={<FileSpreadsheet className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="info"
          compact
        />
        <StatCard
          label="Diferencia"
          value={session.hasTheoretical ? formatDelta(summary.diffUnits) : '—'}
          hint={
            session.hasTheoretical
              ? summary.diffUnits === 0
                ? 'Cuadratura perfecta'
                : summary.diffUnits < 0
                  ? 'Faltan unidades'
                  : 'Sobran unidades'
              : 'Revelada al comparar'
          }
          icon={
            summary.diffUnits === 0 ? (
              <CheckCircle2 className="h-4 w-4 lg:h-5 lg:w-5" />
            ) : (
              <TriangleAlert className="h-4 w-4 lg:h-5 lg:w-5" />
            )
          }
          tone={summary.diffUnits === 0 ? 'success' : 'warning'}
          compact
        />
        <StatCard
          label="Cobertura"
          value={session.hasTheoretical ? percent(summary.coverage) : '—'}
          hint={`${formatNumber(summary.pendiente)} pendientes · ${formatNumber(differences)} diferencias`}
          icon={<ListFilter className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone={summary.coverage >= 0.95 ? 'success' : 'warning'}
          compact
        />
      </div>

      <Card className="p-3 sm:p-4 lg:p-6">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 sm:justify-start lg:gap-3">
              <h2 className="text-sm font-bold tracking-tight text-ink lg:text-lg">Cuadratura</h2>
              <Badge tone={session.status === 'closed' ? 'neutral' : 'success'} dot>
                {session.status === 'closed' ? 'Cerrada' : 'Abierta'}
              </Badge>
            </div>
            <p className="mt-0.5 hidden text-[11px] text-muted sm:block lg:mt-1 lg:text-sm">
              {session.hasTheoretical
                ? 'Teórico ajustado = stock congelado al iniciar + ventas, ingresos y ajustes en curso.'
                : 'Tu catálogo no trae stock teórico: se muestran las cantidades contadas por SKU.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 lg:gap-2">
            <Button size="sm" variant="secondary" onClick={exportCsv} icon={<Download className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
              CSV
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.print()}
              icon={<Printer className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              className="hidden sm:inline-flex"
            >
              Imprimir
            </Button>
            {session.status === 'open' ? (
              <Button size="sm" variant="secondary" onClick={() => void closeSession()} disabled={!canCloseSession(state.config.role)} icon={<Lock className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
                Cerrar conteo
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => void reopenSession()} disabled={!canCloseSession(state.config.role)} icon={<RotateCcw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
                Reabrir
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => void archive()}
              loading={busy}
              disabled={state.config.demo || !state.config.apiUrl || !canManageConnection(state.config.role)}
              icon={<Archive className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              title={
                state.config.demo || !state.config.apiUrl
                  ? 'Conecta Google Sheets para archivar'
                  : 'Agregar los resultados a la planilla'
              }
            >
              <span className="sm:hidden">Sheets</span>
              <span className="hidden sm:inline">Archivar en Sheets</span>
            </Button>
          </div>
        </div>

        {session.hasTheoretical ? (
          <div className="mt-2.5 rounded-xl border border-line bg-surface-2/70 p-2.5 sm:mt-3 sm:p-3 lg:mt-4 lg:p-4">
            <div className="flex items-center justify-between text-[11px] lg:text-sm">
              <span className="font-semibold text-ink">
                {summary.pendiente > 0
                  ? `${formatNumber(summary.pendiente)} SKU sin contar`
                  : 'Cobertura completa'}
              </span>
              <span className="tabular font-bold text-brand-strong dark:text-brand">
                {formatNumber(summary.expectedSkus - summary.pendiente)} / {formatNumber(summary.expectedSkus)}
              </span>
            </div>
            <Progress
              value={summary.coverage}
              tone={summary.coverage >= 0.95 ? 'success' : summary.coverage >= 0.7 ? 'brand' : 'warning'}
              className="mt-1.5 sm:mt-2 lg:mt-2.5"
            />
            <div className="mt-2 hidden flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted sm:flex lg:mt-3 lg:gap-x-5 lg:text-sm">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-danger" /> {summary.faltante} faltantes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-warning" /> {summary.sobrante} sobrantes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-info" /> {summary.hallazgo} hallazgos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-neutral-400" /> {summary.pendiente} pendientes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-success" /> {summary.ok} cuadran
              </span>
            </div>
          </div>
        ) : null}

        {session.hasTheoretical && summary.pendiente > 0 ? (
          <div className="mt-3 hidden items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3 py-2 text-[11px] text-warning sm:flex lg:mt-4 lg:gap-2.5 lg:px-4 lg:py-3 lg:text-sm">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 lg:h-5 lg:w-5" />
            <span>
              Quedan {summary.pendiente} SKU con stock teórico sin lecturas. Revísalos antes de
              cerrar el conteo para no arrastrar faltantes falsos.
            </span>
          </div>
        ) : null}
      </Card>

      <div className="space-y-2 lg:space-y-3">
        <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 lg:gap-2">
          {(
            [
              { value: 'todos' as const, label: 'Todos', count: rows.length, tone: 'neutral' },
              { value: 'diferencias' as const, label: 'Diferencias', count: differences, tone: 'danger' },
              { value: 'sin_contar' as const, label: 'Pendientes', count: counts.pendiente, tone: 'warning' },
              { value: 'faltante' as const, label: 'Faltantes', count: counts.faltante, tone: 'danger' },
              { value: 'sobrante' as const, label: 'Sobrantes', count: counts.sobrante, tone: 'warning' },
              { value: 'hallazgo' as const, label: 'Hallazgos', count: counts.hallazgo, tone: 'info' },
              { value: 'ok' as const, label: 'Cuadran', count: counts.ok, tone: 'success' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.value}
              type="button"
              onClick={() => {
                setFilter(chip.value);
                setLimit(60);
              }}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
                filter === chip.value
                  ? 'border-brand bg-brand text-on-brand'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              {chip.label}
              <span
                className={cn(
                  'tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold lg:px-2 lg:text-xs',
                  filter === chip.value ? 'bg-white/20 text-white' : 'bg-surface-2 text-muted',
                )}
              >
                {chip.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Segmented
            ariaLabel="Vista"
            value="tabla"
            onChange={() => undefined}
            options={[
              { value: 'tabla', label: 'Vista de cuadratura' },
            ]}
            size="sm"
            className="hidden sm:inline-flex"
          />
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setLimit(60);
            }}
            placeholder="Buscar SKU, producto o código…"
            className="sm:max-w-xs lg:max-w-sm"
          />
        </div>
      </div>

      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={<PackageSearch className="h-6 w-6" />}
            title="Sin filas en este filtro"
            message="Cambia el filtro o revisa la búsqueda. La cuadratura se calcula con las lecturas y movimientos de la sesión."
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[900px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-surface-2/70 text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-3.5 font-semibold">Producto</th>
                    <th className="px-3 py-3.5 text-right font-semibold">Teórico</th>
                    <th className="px-3 py-3.5 text-right font-semibold">Mov.</th>
                    <th className="px-3 py-3.5 text-right font-semibold">Ajustado</th>
                    <th className="px-3 py-3.5 text-right font-semibold">Contado</th>
                    <th className="px-3 py-3.5 text-right font-semibold">Dif.</th>
                    <th className="px-3 py-3.5 font-semibold">Estado</th>
                    <th className="px-4 py-3.5 text-right font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const status = STATUS[row.status];
                    return (
                      <tr key={row.sku} className="border-b border-line/70 text-[15px] hover:bg-surface-2/60">
                        <td className="max-w-[300px] px-4 py-3.5">
                          <p className="truncate font-semibold text-ink">{row.name}</p>
                          <p className="mt-0.5 truncate font-mono text-xs text-muted">
                            {row.sku}
                            {row.barcode ? ` · ${row.barcode}` : ''}
                          </p>
                        </td>
                        <td className="tabular px-3 py-3.5 text-right text-muted">
                          {session.hasTheoretical ? formatNumber(row.expected) : '—'}
                        </td>
                        <td className="tabular px-3 py-3.5 text-right">
                          {row.movements === 0 ? (
                            <span className="text-muted">—</span>
                          ) : (
                            <span className={row.movements < 0 ? 'font-semibold text-danger' : 'font-semibold text-success'}>
                              {formatDelta(row.movements)}
                            </span>
                          )}
                        </td>
                        <td className="tabular px-3 py-3.5 text-right font-semibold text-ink">
                          {session.hasTheoretical ? formatNumber(row.effectiveExpected) : '—'}
                        </td>
                        <td className="tabular px-3 py-3.5 text-right text-base font-bold text-ink">{formatNumber(row.counted)}</td>
                        <td
                          className={cn(
                            'tabular px-3 py-3.5 text-right text-base font-bold',
                            !session.hasTheoretical
                              ? 'text-muted'
                              : row.diff === 0
                                ? 'text-success'
                                : row.diff < 0
                                  ? 'text-danger'
                                  : 'text-warning',
                          )}
                        >
                          {session.hasTheoretical ? formatDelta(row.diff) : '—'}
                        </td>
                        <td className="px-3 py-3.5">
                          <Badge tone={status.tone}>{status.label}</Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openQuantity(row)}
                              icon={<Equal className="h-4 w-4" />}
                              title="Fijar cantidad contada"
                            >
                              Fijar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openMovement(row)}
                              icon={<Repeat2 className="h-4 w-4" />}
                              title="Registrar movimiento de stock"
                            >
                              Mov.
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-line lg:hidden">
              {visible.map((row) => {
                const status = STATUS[row.status];
                return (
                  <div key={row.sku} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-ink">{row.name}</p>
                        <p className="truncate font-mono text-[10px] text-muted">
                          {row.sku}
                          {row.barcode ? ` · ${row.barcode}` : ''}
                        </p>
                      </div>
                      <Badge tone={status.tone} className="shrink-0">
                        {status.label}
                      </Badge>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                        <p className="text-[9px] uppercase text-muted">Teórico</p>
                        <p className="tabular text-xs font-bold text-ink">
                          {session.hasTheoretical ? formatNumber(row.effectiveExpected) : '—'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                        <p className="text-[9px] uppercase text-muted">Mov.</p>
                        <p className="tabular text-xs font-bold text-ink">
                          {row.movements === 0 ? '—' : formatDelta(row.movements)}
                        </p>
                      </div>
                      <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                        <p className="text-[9px] uppercase text-muted">Contado</p>
                        <p className="tabular text-xs font-bold text-ink">{formatNumber(row.counted)}</p>
                      </div>
                      <div
                        className={cn(
                          'rounded-lg px-1.5 py-1 text-center',
                          !session.hasTheoretical
                            ? 'bg-surface-2'
                            : row.diff === 0
                              ? 'bg-success-soft'
                              : row.diff < 0
                                ? 'bg-danger-soft'
                                : 'bg-warning-soft',
                        )}
                      >
                        <p className="text-[9px] uppercase text-muted">Dif.</p>
                        <p
                          className={cn(
                            'tabular text-xs font-bold',
                            !session.hasTheoretical
                              ? 'text-muted'
                              : row.diff === 0
                                ? 'text-success'
                                : row.diff < 0
                                  ? 'text-danger'
                                  : 'text-warning',
                          )}
                        >
                          {session.hasTheoretical ? formatDelta(row.diff) : '—'}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <p className="truncate text-[10px] text-muted">
                        {row.events > 0
                          ? `${row.contributors.join(', ')} · ${formatDateTime(row.lastAt)}`
                          : 'Sin lecturas'}
                      </p>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openQuantity(row)}
                          icon={<Equal className="h-3.5 w-3.5" />}
                        >
                          Fijar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openMovement(row)}
                          icon={<Repeat2 className="h-3.5 w-3.5" />}
                          aria-label="Movimiento"
                        >
                          Mov.
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col items-center justify-between gap-2 border-t border-line bg-surface-2/50 px-3 py-2.5 text-[11px] text-muted sm:flex-row lg:px-5 lg:py-3.5 lg:text-sm">
              <span>
                Mostrando {formatNumber(visible.length)} de {formatNumber(filtered.length)} SKU
              </span>
              {visible.length < filtered.length ? (
                <Button size="sm" variant="secondary" onClick={() => setLimit((value) => value + 80)}>
                  Cargar más
                </Button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-success">
                  <CheckCircle2 className="h-3 w-3 lg:h-4 lg:w-4" /> Fin de la lista
                </span>
              )}
            </div>
          </>
        )}
      </Card>

      <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-[11px] text-muted lg:items-center lg:gap-3 lg:px-5 lg:py-3.5 lg:text-sm">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand lg:mt-0 lg:h-5 lg:w-5" />
        <span className="flex-1">
          La cuadratura es una fotografía en vivo. Si registras ventas o ingresos durante el conteo,
          usa «Mov.» para que el stock teórico refleje la realidad.
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setMovementOpen(true)}
          icon={<SlidersHorizontal className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
          className="hidden sm:inline-flex"
        >
          Agregar movimiento
        </Button>
      </div>

      {session.status === 'closed' ? (
        <div className="flex items-start gap-2 rounded-2xl border border-success/25 bg-success-soft px-3.5 py-2.5 text-[11px] text-success lg:gap-3 lg:px-5 lg:py-3.5 lg:text-sm">
          <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
          <span>
            Este conteo está cerrado. Puedes reabrirlo para corregir lecturas o archivarlo en Google
            Sheets como respaldo definitivo.
          </span>
        </div>
      ) : null}

      <QuantityModal
        open={quantityOpen}
        onClose={() => setQuantityOpen(false)}
        product={quantityTarget}
        initialMode="set"
        showExpected={!session.mode.includes('blind')}
        onSet={(target) => {
          if (!quantityTarget) return;
          void store
            .setCountedQuantity(
              session.id,
              { sku: quantityTarget.sku, skuName: quantityTarget.name, barcode: quantityTarget.barcode },
              target,
            )
            .then((event) => {
              if (event) toast.success('Cantidad actualizada', `${quantityTarget.name}: ${formatNumber(target)}`);
            })
            .catch((caught) => toast.error('No se pudo actualizar', String(caught)));
        }}
        onDelta={(delta) => {
          if (!quantityTarget) return;
          void store
            .addCount({
              sessionId: session.id,
              sku: quantityTarget.sku,
              skuName: quantityTarget.name,
              barcode: quantityTarget.barcode,
              delta,
              kind: 'adjust',
              note: 'Ajuste manual desde cuadratura',
            })
            .then((event) => {
              if (event) toast.success('Ajuste registrado', `${formatDelta(delta)} ${quantityTarget.name}`);
            })
            .catch((caught) => toast.error('No se pudo ajustar', String(caught)));
        }}
      />

      <MovementModal
        open={movementOpen}
        onClose={() => setMovementOpen(false)}
        session={session}
        products={state.products}
        movements={sessionMovements}
        initialProduct={movementProduct}
        showExpected={!session.mode.includes('blind')}
        onSubmit={(draft) => void submitMovement(draft)}
      />
    </div>
  );
}
