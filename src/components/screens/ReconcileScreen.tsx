import { lazy, Suspense, useMemo, useState } from 'react';
import { ClipboardCheck, Info, SlidersHorizontal } from 'lucide-react';
import { Button } from '../ui/Button';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { SkuReviewModal } from '../SkuReviewModal';
import { ProductPicker } from '../ProductPicker';
import { useConfirm } from '../ui/Confirm';
import { ReconcileSummaryHeader } from '../reconcile/ReconcileSummaryHeader';
import { ReconcileFiltersBar, type ReconcileFilter } from '../reconcile/ReconcileFiltersBar';
import { RECON_STATUS, ReconcileTable } from '../reconcile/ReconcileTable';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';

const ThermalCountTicketModal = lazy(() =>
  import('../ThermalCountTicketModal').then((m) => ({ default: m.ThermalCountTicketModal })),
);
import type { CatalogProduct, CountSession, ReconciliationRow, ReconStatus } from '../../types';
import { buildReconciliation, filterReconciliation, formatDelta } from '../../lib/aggregation';
import {
  allocateCountAcrossGuides,
  resolveSessionTransferSnapshot,
} from '../../lib/thermalCountTicket';
import { downloadFile, formatNumber, formatSigned, safeFilename, toCsv } from '../../lib/format';
import { exportReconciliationXlsx } from '../../lib/reports';
import { go } from '../../lib/router';
import { toast } from '../../lib/toast';
import { canCloseSession, canEditReconciliation, canManageConnection } from '../../lib/permissions';

export function ReconcileScreen({ session }: { session: CountSession }) {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      products: s.products,
      events: s.events,
      movements: s.movements,
      skuReviews: s.skuReviews,
      sessionTransferMeta: s.sessionTransferMeta,
      preloadedTransfers: s.preloadedTransfers,
    }),
    shallowEqual,
  );
  const confirm = useConfirm();
  const readOnly = !canEditReconciliation(state.config.role);
  const [filter, setFilter] = useState<ReconcileFilter>('todos');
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
          RECON_STATUS[row.status].label,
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
      await exportReconciliationXlsx(session, reconciliation, sessionReviews, {
        snapshot: transferSnapshot,
      });
      const guideCount = transferSnapshot?.guides?.length ?? 0;
      const summaryText =
        guideCount > 1
          ? `${rows.length} SKU en Resumen, Cuadratura, ${guideCount} guías y Diferencias.`
          : `${rows.length} SKU en hojas Resumen, Cuadratura y Diferencias.`;
      toast.success('Excel descargado', summaryText);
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
      <ReconcileSummaryHeader
        session={session}
        summary={summary}
        differences={differences}
        recountableCount={recountableCount}
        readOnly={readOnly}
        canClose={canCloseSession(state.config.role)}
        canManageSheets={canManageConnection(state.config.role)}
        isDemoOrNoApi={Boolean(state.config.demo || !state.config.apiUrl)}
        exportingXlsx={exportingXlsx}
        recounting={recounting}
        archiving={busy}
        onExportExcel={() => void exportExcel()}
        onExportCsv={exportCsv}
        onOpenTicket={() => setTicketOpen(true)}
        onPrintA4={() => window.print()}
        onCreateRecount={() => void createRecount()}
        onCloseSession={() => void closeSession()}
        onReopenSession={() => void reopenSession()}
        onArchive={() => void archive()}
      />

      <ReconcileFiltersBar
        multiGuideAlloc={multiGuideAlloc}
        selectedGuideScope={selectedGuideScope}
        allCountedUnits={allSummary.countedUnits}
        allExpectedUnits={allSummary.expectedUnits}
        filter={filter}
        totalRowsCount={rows.length}
        differences={differences}
        counts={counts}
        providers={providers}
        locations={locations}
        providerFilter={providerFilter}
        locationFilter={locationFilter}
        verifiedCount={verifiedCount}
        onlyUnverified={onlyUnverified}
        query={query}
        onSelectGuideScope={(scope) => {
          setSelectedGuideScope(scope);
          setLimit(60);
        }}
        onSelectFilter={(nextFilter) => {
          setFilter(nextFilter);
          setLimit(60);
        }}
        onProviderChange={(provider) => {
          setProviderFilter(provider);
          setLimit(60);
        }}
        onLocationChange={(loc) => {
          setLocationFilter(loc);
          setLimit(60);
        }}
        onToggleOnlyUnverified={() => setOnlyUnverified((current) => !current)}
        onQueryChange={(value) => {
          setQuery(value);
          setLimit(60);
        }}
      />

      <ReconcileTable
        filteredCount={filtered.length}
        visibleRows={visible}
        hasTheoretical={Boolean(session.hasTheoretical)}
        isSessionClosed={session.status === 'closed'}
        hasCatalogProducts={state.products.length > 0}
        readOnly={readOnly}
        sessionReviews={sessionReviews}
        guideAllocBySku={
          multiGuideAlloc && selectedGuideScope === 'all' ? multiGuideAlloc.bySku : null
        }
        onOpenQuantity={openQuantity}
        onOpenMovement={openMovement}
        onOpenReview={setReviewRow}
        onLinkHallazgo={setLinkHallazgoRow}
        onLoadMore={() => setLimit((value) => value + 80)}
      />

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
