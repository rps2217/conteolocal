import { lazy, Suspense, useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Equal,
  FileSpreadsheet,
  Info,
  Link2,
  ListFilter,
  Lock,
  MessageSquareText,
  PackageSearch,
  Printer,
  RefreshCw,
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
import { EmptyState } from '../ui/EmptyState';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { SkuReviewModal } from '../SkuReviewModal';
import { ProductPicker } from '../ProductPicker';
import { useConfirm } from '../ui/Confirm';
import { useApp, store } from '../../store/appStore';

const ThermalCountTicketModal = lazy(() =>
  import('../ThermalCountTicketModal').then((m) => ({ default: m.ThermalCountTicketModal })),
);
import type { CatalogProduct, CountSession, ReconciliationRow, ReconStatus } from '../../types';
import { buildReconciliation, filterReconciliation, formatDelta } from '../../lib/aggregation';
import {
  allocateCountAcrossGuides,
  formatGuideAllocationHint,
  resolveSessionTransferSnapshot,
} from '../../lib/thermalCountTicket';
import { downloadFile, formatDateTime, formatNumber, formatSigned, percent, safeFilename, toCsv } from '../../lib/format';
import { exportReconciliationXlsx } from '../../lib/reports';
import { go } from '../../lib/router';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';
import { canCloseSession, canEditReconciliation, canManageConnection } from '../../lib/permissions';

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
  const readOnly = !canEditReconciliation(state.config.role);
  const [filter, setFilter] = useState<Filter>('todos');
  const [providerFilter, setProviderFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [onlyUnverified, setOnlyUnverified] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [quantityOpen, setQuantityOpen] = useState(false);
  const [quantityTarget, setQuantityTarget] = useState<QuantityTarget | null>(null);
  const [movementOpen, setMovementOpen] = useState(false);
  const [movementProduct, setMovementProduct] = useState<CatalogProduct | null>(null);
  const [reviewRow, setReviewRow] = useState<ReconciliationRow | null>(null);
  const [linkHallazgoRow, setLinkHallazgoRow] = useState<ReconciliationRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [recounting, setRecounting] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [selectedGuideScope, setSelectedGuideScope] = useState<'all' | 'unassigned' | string>('all');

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

  const { rows: allRows, summary: allSummary } = reconciliation;
  const transferSnapshot = useMemo(
    () =>
      resolveSessionTransferSnapshot(
        session,
        state.sessionTransferMeta,
        state.preloadedTransfers,
      ),
    [session, state.preloadedTransfers, state.sessionTransferMeta],
  );
  const multiGuideAlloc = useMemo(() => {
    if (!transferSnapshot?.guides || transferSnapshot.guides.length < 2) return null;
    return allocateCountAcrossGuides(transferSnapshot, allRows);
  }, [allRows, transferSnapshot]);

  const activeGuideSummary = useMemo(() => {
    if (!multiGuideAlloc) return null;
    if (selectedGuideScope === 'all' || selectedGuideScope === 'unassigned') return null;
    return multiGuideAlloc.guides.find((g) => g.guide.id === selectedGuideScope) ?? null;
  }, [multiGuideAlloc, selectedGuideScope]);

  const rows = useMemo(() => {
    if (!multiGuideAlloc) return allRows;
    if (selectedGuideScope === 'unassigned') return multiGuideAlloc.unassignedRows;
    if (activeGuideSummary) return activeGuideSummary.rows;
    return allRows;
  }, [activeGuideSummary, allRows, multiGuideAlloc, selectedGuideScope]);

  const summary = useMemo(() => {
    if (!activeGuideSummary) return allSummary;
    return {
      ...allSummary,
      countedUnits: activeGuideSummary.countedUnits,
      expectedUnits: activeGuideSummary.expectedUnits,
      diffUnits: activeGuideSummary.diffUnits,
      expectedSkus: activeGuideSummary.expectedSkus,
      countedSkus: activeGuideSummary.expectedSkus - activeGuideSummary.pendienteCount,
      ok: activeGuideSummary.okCount,
      faltante: activeGuideSummary.faltanteCount,
      sobrante: activeGuideSummary.sobranteCount,
      pendiente: activeGuideSummary.pendienteCount,
      hallazgo: 0,
      coverage: activeGuideSummary.coverage,
    };
  }, [activeGuideSummary, allSummary]);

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

  const sessionReviews = useMemo(
    () => state.skuReviews[session.id] ?? {},
    [state.skuReviews, session.id],
  );
  const providers = useMemo(
    () =>
      [...new Set(rows.map((row) => row.provider).filter((value): value is string => Boolean(value)))]
        .sort((a, b) => a.localeCompare(b, 'es')),
    [rows],
  );
  const locations = useMemo(
    () =>
      [...new Set(rows.map((row) => row.location).filter((value): value is string => Boolean(value)))]
        .sort((a, b) => a.localeCompare(b, 'es')),
    [rows],
  );
  const verifiedCount = useMemo(
    () => Object.values(sessionReviews).filter((rev) => rev?.verified).length,
    [sessionReviews],
  );

  const filtered = useMemo(() => {
    const base = filterReconciliation(rows, filter, query, {
      provider: providerFilter,
      location: locationFilter,
    });
    if (!onlyUnverified) return base;
    return base.filter((row) => !sessionReviews[row.sku]?.verified);
  }, [rows, filter, query, providerFilter, locationFilter, onlyUnverified, sessionReviews]);
  const visible = filtered.slice(0, limit);
  const differences = counts.faltante + counts.sobrante + counts.hallazgo;
  const recountableCount = counts.faltante + counts.sobrante + counts.pendiente;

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
        'Proveedor',
        'Ubicación',
        'Stock teórico',
        'Movimientos',
        'Teórico ajustado',
        'Contado',
        'Diferencia',
        'Estado',
        'Verificado',
        'Observación',
        'Operarios',
        'Eventos',
        'Última lectura',
      ],
      rows.map((row) => {
        const rev = sessionReviews[row.sku];
        return [
          row.sku,
          row.name,
          row.barcode,
          row.provider ?? '',
          row.location ?? '',
          row.expected,
          row.movements,
          row.effectiveExpected,
          row.counted,
          row.diff,
          STATUS[row.status].label,
          rev?.verified ? 'Sí' : 'No',
          rev?.note ?? '',
          row.contributors.join(' | '),
          row.events,
          row.lastAt ? new Date(row.lastAt).toLocaleString('es-CL') : '',
        ];
      }),
    );
    downloadFile(
      `cuadratura-${safeFilename(session.code || session.name)}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    toast.success('Cuadratura exportada', `${rows.length} SKU en CSV.`);
  };

  const exportExcel = async () => {
    setExportingXlsx(true);
    try {
      await exportReconciliationXlsx(session, reconciliation, sessionReviews);
      toast.success('Excel descargado', `${rows.length} SKU en hojas Resumen, Cuadratura y Diferencias.`);
    } catch (caught) {
      toast.error('No se pudo exportar Excel', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setExportingXlsx(false);
    }
  };

  const createRecount = async () => {
    if (recountableCount === 0) return;
    const ok = await confirm({
      title: 'Recontar diferencias',
      message: `Se abrirá una nueva sesión enfocada en los ${recountableCount} SKU con diferencia o pendientes (faltantes, sobrantes y sin contar).`,
      confirmLabel: 'Crear reconteo',
      variant: 'default',
    });
    if (!ok) return;
    setRecounting(true);
    try {
      const recount = await store.createRecountSession(session.id);
      toast.success('Reconteo creado', `${recountableCount} SKU cargados en «${recount.name}».`);
      go({ name: 'session', sessionId: recount.id, tab: 'count' });
    } catch (caught) {
      toast.error('No se pudo crear el reconteo', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRecounting(false);
    }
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
            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start lg:gap-3">
              <h2 className="text-sm font-bold tracking-tight text-ink lg:text-lg">Cuadratura</h2>
              <Badge tone={session.status === 'closed' ? 'neutral' : 'success'} dot>
                {session.status === 'closed' ? 'Cerrada' : 'Abierta'}
              </Badge>
              {readOnly ? (
                <Badge tone="warning" icon={<Lock className="h-3 w-3" />}>
                  Solo lectura
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 hidden text-[11px] text-muted sm:block lg:mt-1 lg:text-sm">
              {session.hasTheoretical
                ? 'Teórico ajustado = stock congelado al iniciar + ventas, ingresos y ajustes en curso.'
                : 'Tu catálogo no trae stock teórico: se muestran las cantidades contadas por SKU.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 lg:gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={exportingXlsx}
              onClick={() => void exportExcel()}
              icon={<FileSpreadsheet className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
            >
              Excel
            </Button>
            <Button size="sm" variant="secondary" onClick={exportCsv} icon={<Download className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
              CSV
            </Button>
            <Button
              size="sm"
              variant={session.status === 'closed' ? 'primary' : 'secondary'}
              onClick={() => setTicketOpen(true)}
              icon={<Printer className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              className="hidden md:inline-flex"
            >
              Ticket 80 mm
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.print()}
              icon={<Printer className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              className="hidden sm:inline-flex"
              title="Imprimir reporte en hoja A4 / Carta"
            >
              Imprimir A4
            </Button>
            {!readOnly && session.hasTheoretical && recountableCount > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                loading={recounting}
                onClick={() => void createRecount()}
                icon={<RefreshCw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                title="Crear una sesión solo con los SKU que tienen diferencia o pendientes"
              >
                Recontar dif.
              </Button>
            ) : null}
            {!readOnly ? (
              session.status === 'open' ? (
                <Button size="sm" variant="secondary" onClick={() => void closeSession()} disabled={!canCloseSession(state.config.role)} icon={<Lock className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
                  Cerrar conteo
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void reopenSession()} disabled={!canCloseSession(state.config.role)} icon={<RotateCcw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}>
                  Reabrir
                </Button>
              )
            ) : null}
            {!readOnly ? (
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
            ) : null}
          </div>
        </div>

        {readOnly ? (
          <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs text-muted lg:mt-3 lg:text-sm">
            <Lock className="h-3.5 w-3.5 shrink-0 text-warning lg:h-4 lg:w-4" />
            <span>
              Vista en <strong>solo lectura</strong> para Operador. Puedes consultar diferencias y exportar; los ajustes, notas y cierres requieren acceso de Administrador.
            </span>
          </div>
        ) : null}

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
        {multiGuideAlloc ? (
          <div className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 lg:gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedGuideScope('all');
                setLimit(60);
              }}
              className={cn(
                'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
                selectedGuideScope === 'all'
                  ? 'border-brand/60 bg-brand-soft text-brand-strong dark:text-brand'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              Todas ({multiGuideAlloc.guides.length} guías)
              <span className="tabular text-[11px] opacity-80">
                {formatNumber(allSummary.countedUnits)}/{formatNumber(allSummary.expectedUnits)}
              </span>
            </button>
            {multiGuideAlloc.guides.map((g) => {
              const active = selectedGuideScope === g.guide.id;
              const label = g.guide.guideNumber
                ? `Guía ${g.guide.guideNumber}`
                : g.guide.baseDocument
                  ? `Doc. ${g.guide.baseDocument}`
                  : 'Guía';
              return (
                <button
                  key={g.guide.id}
                  type="button"
                  onClick={() => {
                    setSelectedGuideScope(g.guide.id);
                    setLimit(60);
                  }}
                  className={cn(
                    'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
                    active
                      ? 'border-brand/60 bg-brand-soft text-brand-strong dark:text-brand'
                      : 'border-line bg-surface text-muted hover:text-ink',
                  )}
                >
                  <span>{label}</span>
                  <span
                    className={cn(
                      'tabular text-[11px]',
                      g.diffUnits === 0 && g.expectedUnits > 0
                        ? 'text-success'
                        : g.diffUnits > 0
                          ? 'text-warning'
                          : 'opacity-80',
                    )}
                  >
                    {formatNumber(g.countedUnits)}/{formatNumber(g.expectedUnits)}
                  </span>
                </button>
              );
            })}
            {multiGuideAlloc.unassignedRows.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedGuideScope('unassigned');
                  setLimit(60);
                }}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
                  selectedGuideScope === 'unassigned'
                    ? 'border-info/60 bg-info-soft text-info'
                    : 'border-line bg-surface text-muted hover:text-ink',
                )}
              >
                Sin guía ({multiGuideAlloc.unassignedRows.length})
              </button>
            ) : null}
          </div>
        ) : null}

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

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {providers.length > 1 ? (
              <select
                value={providerFilter}
                onChange={(event) => {
                  setProviderFilter(event.target.value);
                  setLimit(60);
                }}
                aria-label="Filtrar por proveedor"
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-brand dark:border-[#525260] lg:h-10 lg:text-sm"
              >
                <option value="">Todos los proveedores</option>
                {providers.map((provider) => (
                  <option key={provider} value={provider}>
                    {provider}
                  </option>
                ))}
              </select>
            ) : null}
            {locations.length > 1 ? (
              <select
                value={locationFilter}
                onChange={(event) => {
                  setLocationFilter(event.target.value);
                  setLimit(60);
                }}
                aria-label="Filtrar por ubicación"
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-brand dark:border-[#525260] lg:h-10 lg:text-sm"
              >
                <option value="">Todas las ubicaciones</option>
                {locations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            ) : null}
            {verifiedCount > 0 ? (
              <button
                type="button"
                onClick={() => setOnlyUnverified((current) => !current)}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition lg:h-10 lg:text-sm',
                  onlyUnverified
                    ? 'border-brand bg-brand-soft text-brand-strong dark:text-brand'
                    : 'border-line bg-surface text-muted hover:text-ink',
                )}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Solo sin verificar
              </button>
            ) : null}
          </div>
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setLimit(60);
            }}
            placeholder="Buscar SKU, producto, proveedor…"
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
                    {!readOnly ? <th className="px-4 py-3.5 text-right font-semibold">Acciones</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const status = STATUS[row.status];
                    const review = sessionReviews[row.sku];
                    return (
                      <tr key={row.sku} className="border-b border-line/70 text-[15px] hover:bg-surface-2/60">
                        <td className="max-w-[320px] px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-semibold text-ink">{row.name}</p>
                            {review?.verified ? (
                              <span
                                title="Verificado"
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-success-soft px-1.5 py-0.5 text-[10px] font-bold text-success"
                              >
                                <CheckCircle2 className="h-3 w-3" /> OK
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate font-mono text-xs text-muted">
                            {row.sku}
                            {row.barcode ? ` · ${row.barcode}` : ''}
                            {row.provider ? ` · ${row.provider}` : ''}
                          </p>
                          {multiGuideAlloc && selectedGuideScope === 'all' ? (
                            <p className="mt-0.5 truncate text-[11px] font-semibold text-brand-strong dark:text-brand">
                              {formatGuideAllocationHint(multiGuideAlloc.bySku.get(row.sku)) || 'Sin guía'}
                            </p>
                          ) : null}
                          {review?.note ? (
                            <p className="mt-1 truncate text-xs italic text-brand-strong dark:text-brand">
                              Nota: {review.note}
                            </p>
                          ) : null}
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
                        {!readOnly ? (
                          <td className="px-4 py-3.5">
                            <div className="flex justify-end gap-1">
                              {row.status === 'hallazgo' ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={session.status === 'closed' || state.products.length === 0}
                                  onClick={() => setLinkHallazgoRow(row)}
                                  icon={<Link2 className="h-4 w-4" />}
                                  title="Asociar este hallazgo a un producto del catálogo"
                                >
                                  Vincular
                                </Button>
                              ) : null}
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
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setReviewRow(row)}
                                icon={
                                  <MessageSquareText
                                    className={cn(
                                      'h-4 w-4',
                                      (review?.verified || review?.note) && 'text-brand',
                                    )}
                                  />
                                }
                                title="Marcar como verificado o agregar nota"
                              />
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-line lg:hidden">
              {visible.map((row) => {
                const status = STATUS[row.status];
                const review = sessionReviews[row.sku];
                return (
                  <div key={row.sku} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-[13px] font-semibold text-ink">{row.name}</p>
                          {review?.verified ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                          ) : null}
                        </div>
                        <p className="truncate font-mono text-[10px] text-muted">
                          {row.sku}
                          {row.barcode ? ` · ${row.barcode}` : ''}
                          {row.provider ? ` · ${row.provider}` : ''}
                        </p>
                        {multiGuideAlloc && selectedGuideScope === 'all' ? (
                          <p className="mt-0.5 truncate text-[10px] font-semibold text-brand-strong dark:text-brand">
                            {formatGuideAllocationHint(multiGuideAlloc.bySku.get(row.sku)) || 'Sin guía'}
                          </p>
                        ) : null}
                        {review?.note ? (
                          <p className="mt-0.5 truncate text-[11px] italic text-brand-strong dark:text-brand">
                            Nota: {review.note}
                          </p>
                        ) : null}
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
                      {!readOnly ? (
                        <div className="flex shrink-0 gap-1">
                          {row.status === 'hallazgo' ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={session.status === 'closed' || state.products.length === 0}
                              onClick={() => setLinkHallazgoRow(row)}
                              icon={<Link2 className="h-3.5 w-3.5" />}
                            >
                              Vincular
                            </Button>
                          ) : null}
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
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setReviewRow(row)}
                            aria-label="Revisar o agregar nota"
                            icon={
                              <MessageSquareText
                                className={cn(
                                  'h-3.5 w-3.5',
                                  (review?.verified || review?.note) && 'text-brand',
                                )}
                              />
                            }
                          />
                        </div>
                      ) : null}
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
        {!readOnly ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setMovementOpen(true)}
            icon={<SlidersHorizontal className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
            className="hidden sm:inline-flex"
          >
            Agregar movimiento
          </Button>
        ) : null}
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

      <SkuReviewModal
        open={Boolean(reviewRow)}
        row={reviewRow}
        review={reviewRow ? sessionReviews[reviewRow.sku] : undefined}
        onClose={() => setReviewRow(null)}
        onSave={(patch) => {
          if (!reviewRow) return;
          return store.setSkuReview(session.id, reviewRow.sku, patch);
        }}
      />

      <ProductPicker
        open={Boolean(linkHallazgoRow)}
        onClose={() => setLinkHallazgoRow(null)}
        products={state.products}
        title="Vincular hallazgo a catálogo"
        subtitle={
          linkHallazgoRow
            ? `Transfiere las ${formatNumber(linkHallazgoRow.counted)} u. de ${linkHallazgoRow.barcode || linkHallazgoRow.sku} y aprende el código.`
            : undefined
        }
        scannedCode={linkHallazgoRow?.barcode || linkHallazgoRow?.sku.replace(/^NC-/i, '')}
        showExpected={!session.mode.includes('blind')}
        onSelect={(product) => {
          if (!linkHallazgoRow) return;
          void store
            .resolveHallazgoToSku(session.id, linkHallazgoRow.sku, product)
            .then(({ movedUnits, learnedCode }) => {
              toast.success(
                'Hallazgo vinculado',
                `${formatNumber(movedUnits)} u. sumadas a ${product.name}${learnedCode ? ` · código ${learnedCode} aprendido` : ''}.`,
              );
            })
            .catch((caught) =>
              toast.error('No se pudo vincular', caught instanceof Error ? caught.message : String(caught)),
            );
        }}
      />
      {ticketOpen ? (
        <Suspense fallback={null}>
          <ThermalCountTicketModal
            open={ticketOpen}
            onClose={() => setTicketOpen(false)}
            session={session}
            rows={allRows}
            initialGuideId={
              selectedGuideScope !== 'all' && selectedGuideScope !== 'unassigned'
                ? selectedGuideScope
                : undefined
            }
          />
        </Suspense>
      ) : null}
    </div>
  );
}
