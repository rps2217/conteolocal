import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Hash,
  Link2,
  MapPin,
  Package,
  PackageOpen,
  Trash2,
  Unlink,
} from 'lucide-react';
import { Button } from './ui/Button';
import { CorreosTrackingLink } from './CorreosTrackingLink';
import { ReferenceGmailLinks } from './ReferenceGmailLinks';
import { ShipmentGmailLookup } from './packages/ShipmentGmailLookup';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';
import { useIsDesktopViewport } from '../lib/useMediaQuery';
import {
  extractReferenceSearchTokens,
  findDispatchForPackage,
  formatContainerDisplay,
  formatPackageNumber,
  parsePackageBarcode,
  resolveFullCarrierBarcode,
  resolveMissingPackageBarcode,
  resolvePackageParts,
  type ShipmentSequenceSummary,
} from '../lib/packages';
import {
  findPreloadedTransfersForTokens,
  type ParsedStockTransfer,
} from '../lib/stockTransferEmail';
import type { ManifestShipment, PackageScan } from '../types';

export type ShipmentVisualState = 'complete' | 'incomplete' | 'single';
export type ShipmentStatusFilter = 'all' | 'incomplete' | 'complete' | 'single';

export function classifyShipmentState(entry: ShipmentSequenceSummary): ShipmentVisualState {
  if (entry.missingNumbers.length > 0) return 'incomplete';
  if (entry.expectedTotal > 1 || entry.manifestExpectedPackages || entry.declaredTotal) {
    return 'complete';
  }
  return 'single';
}

interface ShipmentGroupBoardProps {
  summaries: ShipmentSequenceSummary[];
  allPackages: PackageScan[];
  orderedByDay: Map<string, { indexInDay: number; duplicateInDay: boolean }>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  selectedShipments: string[];
  editingShipment: string | null;
  expectedInput: string;
  query: string;
  dateFilter: string;
  canDeleteBatch: boolean;
  statusFilter?: ShipmentStatusFilter;
  onStatusFilterChange?: (filter: ShipmentStatusFilter) => void;
  onToggleSelect: (shipment: string) => void;
  onOpenExpected: (shipment: string, currentValue: number) => void;
  onExpectedInputChange: (value: string) => void;
  onSaveExpected: (shipment: string) => void;
  onRemoveExpected: (shipment: string) => void;
  onCancelExpected: () => void;
  onRemoveShipment: (shipment: string) => void;
  onRemoveScan: (item: PackageScan) => void;
  onUnlinkContainer: (item: PackageScan) => void;
  onUnlinkOrder: (item: PackageScan) => void;
  gmailBridgeEnabled?: boolean;
  lookingUpShipment?: string | null;
  onLookupShipmentInvoice?: (target: {
    shipment: string;
    orders: string[];
    containers: string[];
  }) => void;
  onOpenManifests?: () => void;
  onOpenLabelPhoto?: (target: {
    shipment: string;
    currentExpected: number;
    currentReference?: string;
  }) => void;
  preloadedTransfers?: Record<string, ParsedStockTransfer>;
  onStartTransferCount?: (shipment: string) => void;
}

export function ShipmentGroupBoard({
  summaries,
  allPackages,
  orderedByDay,
  dispatchByOrder,
  dispatchByContainer,
  selectedShipments,
  editingShipment,
  expectedInput,
  query,
  dateFilter,
  canDeleteBatch,
  statusFilter: controlledStatusFilter,
  onStatusFilterChange,
  onToggleSelect,
  onOpenExpected,
  onExpectedInputChange,
  onSaveExpected,
  onRemoveExpected,
  onCancelExpected,
  onRemoveShipment,
  onRemoveScan,
  onUnlinkContainer,
  onUnlinkOrder,
  gmailBridgeEnabled = false,
  lookingUpShipment = null,
  onLookupShipmentInvoice,
  onOpenManifests,
  onOpenLabelPhoto,
  preloadedTransfers,
  onStartTransferCount,
}: ShipmentGroupBoardProps) {
  const [internalStatusFilter, setInternalStatusFilter] = useState<ShipmentStatusFilter>('all');
  const statusFilter = controlledStatusFilter ?? internalStatusFilter;
  const setStatusFilter = (next: ShipmentStatusFilter) => {
    if (onStatusFilterChange) onStatusFilterChange(next);
    else setInternalStatusFilter(next);
  };
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [highlightedSlot, setHighlightedSlot] = useState<string | null>(null);
  const [unassignedExpanded, setUnassignedExpanded] = useState(true);
  const isWideViewport = useIsDesktopViewport();

  const normalizedQuery = query.trim().toLowerCase();
  const compactQuery = normalizedQuery.replace(/[\s+()-]+/g, '');

  const packagesByShipment = useMemo(() => {
    const map = new Map<string, PackageScan[]>();
    for (const pkg of allPackages) {
      const shipment = resolvePackageParts(pkg).shipment;
      if (!shipment) continue;
      const list = map.get(shipment);
      if (list) list.push(pkg);
      else map.set(shipment, [pkg]);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        const numA = Number.parseInt(resolvePackageParts(a).packageNumber ?? '0', 10);
        const numB = Number.parseInt(resolvePackageParts(b).packageNumber ?? '0', 10);
        if (numA !== numB) return numA - numB;
        return a.createdAt - b.createdAt;
      });
    }
    return map;
  }, [allPackages]);

  const unassignedPackages = useMemo(() => {
    return allPackages
      .filter((pkg) => {
        if (dateFilter !== 'all' && pkg.dateLabel !== dateFilter) return false;
        const parts = resolvePackageParts(pkg);
        if (parts.shipment) return false;
        if (!normalizedQuery) return true;
        const containerDisplay = parts.containerCode
          ? formatContainerDisplay(parts.containerCode).toLowerCase()
          : '';
        return (
          pkg.barcode.toLowerCase().includes(normalizedQuery) ||
          Boolean(parts.containerCode?.toLowerCase().includes(compactQuery)) ||
          containerDisplay.includes(normalizedQuery) ||
          Boolean(parts.orderNumber?.toLowerCase().includes(normalizedQuery))
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [allPackages, dateFilter, normalizedQuery, compactQuery]);

  const matchingSummaries = useMemo(() => {
    return summaries.filter((entry) => {
      if (!normalizedQuery) return true;
      const pkgs = packagesByShipment.get(entry.shipment) ?? [];
      if (entry.shipment.toLowerCase().includes(normalizedQuery)) return true;
      if (entry.manifestRecipient?.toLowerCase().includes(normalizedQuery)) return true;
      if (entry.manifestCommune?.toLowerCase().includes(normalizedQuery)) return true;
      if (entry.manifestReference?.toLowerCase().includes(normalizedQuery)) return true;
      if (entry.manifestNumber?.toLowerCase().includes(normalizedQuery)) return true;
      if (entry.dispatchOrders?.some((ord) => ord.toLowerCase().includes(normalizedQuery))) {
        return true;
      }
      if (entry.dispatchInvoices?.some((inv) => inv.toLowerCase().includes(normalizedQuery))) {
        return true;
      }
      return pkgs.some((pkg) => {
        const parts = resolvePackageParts(pkg);
        return (
          pkg.barcode.toLowerCase().includes(normalizedQuery) ||
          Boolean(parts.containerCode?.toLowerCase().includes(compactQuery)) ||
          Boolean(parts.orderNumber?.toLowerCase().includes(normalizedQuery)) ||
          Boolean(parts.packageNumber?.toLowerCase().includes(normalizedQuery))
        );
      });
    });
  }, [summaries, packagesByShipment, normalizedQuery, compactQuery]);

  const counts = useMemo(() => {
    let incomplete = 0;
    let complete = 0;
    let single = 0;
    let missingPackages = 0;
    for (const entry of matchingSummaries) {
      const state = classifyShipmentState(entry);
      if (state === 'incomplete') {
        incomplete += 1;
        missingPackages += entry.missingNumbers.length;
      } else if (state === 'complete') {
        complete += 1;
      } else {
        single += 1;
      }
    }
    return {
      all: matchingSummaries.length,
      incomplete,
      complete,
      single,
      missingPackages,
    };
  }, [matchingSummaries]);

  const visibleSummaries = useMemo(() => {
    const filtered =
      statusFilter === 'all'
        ? matchingSummaries
        : matchingSummaries.filter((entry) => classifyShipmentState(entry) === statusFilter);
    const rank: Record<ShipmentVisualState, number> = {
      incomplete: 0,
      complete: 1,
      single: 2,
    };
    return [...filtered].sort((a, b) => {
      const diff = rank[classifyShipmentState(a)] - rank[classifyShipmentState(b)];
      if (diff !== 0) return diff;
      const pkgsA = packagesByShipment.get(a.shipment) ?? [];
      const pkgsB = packagesByShipment.get(b.shipment) ?? [];
      const lastA = pkgsA.length > 0 ? Math.max(...pkgsA.map((p) => p.createdAt)) : 0;
      const lastB = pkgsB.length > 0 ? Math.max(...pkgsB.map((p) => p.createdAt)) : 0;
      return lastB - lastA;
    });
  }, [matchingSummaries, statusFilter, packagesByShipment]);

  const isCardExpanded = (entry: ShipmentSequenceSummary, state: ShipmentVisualState) => {
    if (normalizedQuery.length > 0) return true;
    if (entry.shipment in expandedMap) return expandedMap[entry.shipment];
    return isWideViewport && state === 'incomplete';
  };

  const toggleExpanded = (shipment: string, currentlyExpanded: boolean) => {
    setExpandedMap((prev) => ({ ...prev, [shipment]: !currentlyExpanded }));
  };

  const handleSlotClick = (shipment: string, pkgNumStr: string, currentlyExpanded: boolean) => {
    if (!currentlyExpanded) {
      setExpandedMap((prev) => ({ ...prev, [shipment]: true }));
    }
    const key = `${shipment}:${pkgNumStr}`;
    setHighlightedSlot(key);
    window.setTimeout(() => {
      setHighlightedSlot((current) => (current === key ? null : current));
    }, 1800);
  };

  const filterOptions: Array<{
    key: ShipmentStatusFilter;
    label: string;
    count: number;
    tone?: 'warning' | 'success';
  }> = [
    { key: 'all', label: 'Todos', count: counts.all },
    {
      key: 'incomplete',
      label: 'Incompletos',
      count: counts.incomplete,
      tone: counts.incomplete > 0 ? 'warning' : undefined,
    },
    {
      key: 'complete',
      label: 'Completos',
      count: counts.complete,
      tone: counts.complete > 0 ? 'success' : undefined,
    },
    {
      key: 'single',
      label: 'Sin total',
      count: counts.single,
    },
  ];

  return (
    <div className="space-y-3">
      {/* Barra de estado por grupo (filtros interactivos en una sola línea en móvil) */}
      <div className="space-y-2">
        <div
          className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1 sm:inline-flex sm:w-auto sm:max-w-full"
          role="tablist"
          aria-label="Filtrar envíos por estado"
        >
          {filterOptions.map((opt) => {
            const active = statusFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(opt.key)}
                className={cn(
                  'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition active:scale-[0.98] sm:min-h-[34px]',
                  active
                    ? opt.tone === 'warning'
                      ? 'bg-warning-soft text-warning ring-1 ring-warning/35'
                      : opt.tone === 'success'
                        ? 'bg-success-soft text-success ring-1 ring-success/35'
                        : 'bg-surface-2 text-ink shadow-2xs ring-1 ring-line'
                    : 'text-muted hover:bg-surface-2/70 hover:text-ink',
                )}
              >
                <span>{opt.key === 'single' ? (
                  <>
                    <span className="sm:hidden">Sin total</span>
                    <span className="hidden sm:inline">Sin total fijo</span>
                  </>
                ) : (
                  opt.label
                )}</span>
                <span
                  className={cn(
                    'tabular font-mono text-[11px]',
                    active ? 'opacity-100' : 'opacity-75',
                  )}
                >
                  {formatNumber(opt.count)}
                </span>
              </button>
            );
          })}
        </div>

        {unassignedPackages.length > 0 || counts.incomplete > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-0.5 text-xs text-muted">
            {unassignedPackages.length > 0 ? (
              <span className="tabular font-semibold text-info">
                {formatNumber(unassignedPackages.length)} sin envío aún
              </span>
            ) : (
              <span />
            )}
            {counts.incomplete > 0 ? (
              <span className="text-[11px] text-muted">
                <span className="font-semibold text-success">Verde</span> leído ·{' '}
                <span className="font-semibold text-warning">Ámbar</span> faltante (toca para rastrear)
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Tarjetas agrupadas por envío */}
      {visibleSummaries.length === 0 && unassignedPackages.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8 text-center">
          <p className="text-sm font-semibold text-ink">
            Sin envíos en esta categoría
          </p>
          <p className="mt-1 text-xs text-muted">
            Cambia el filtro de estado o de fecha para ver otros bultos registrados.
          </p>
        </div>
      ) : null}

      <div className="space-y-3">
        {visibleSummaries.map((entry) => {
          const visualState = classifyShipmentState(entry);
          const isComplete = visualState === 'complete';
          const isIncomplete = visualState === 'incomplete';
          const pkgs = packagesByShipment.get(entry.shipment) ?? [];
          const expanded = isCardExpanded(entry, visualState);
          const isSelected = selectedShipments.includes(entry.shipment);
          const isEditing = editingShipment === entry.shipment;
          const spansMultipleDays = entry.dates.length > 1;
          const scannedSet = new Set(entry.scannedNumbers);
          const missingSet = new Set(entry.missingNumbers);

          const pkgByNumber = new Map<number, PackageScan>();
          let linkedContainerCount = 0;
          let linkedOrderCount = 0;
          const uniqueContainers = new Set<string>();
          const uniqueOrders = new Set<string>(entry.dispatchOrders ?? []);
          for (const pkg of pkgs) {
            const parts = resolvePackageParts(pkg);
            if (parts.packageNumber) {
              const num = Number.parseInt(parts.packageNumber, 10);
              if (Number.isFinite(num) && !pkgByNumber.has(num)) {
                pkgByNumber.set(num, pkg);
              }
            }
            if (parts.containerCode) {
              linkedContainerCount += 1;
              uniqueContainers.add(parts.containerCode);
            }
            if (parts.orderNumber) {
              linkedOrderCount += 1;
              uniqueOrders.add(parts.orderNumber);
            }
          }
          const shipmentContainers = [...uniqueContainers];
          const shipmentOrders = [...uniqueOrders];
          const canLookupInvoice =
            gmailBridgeEnabled && (shipmentOrders.length > 0 || shipmentContainers.length > 0);
          const preloadedTokens = [
            ...extractReferenceSearchTokens(entry.manifestReference),
            ...(entry.dispatchInvoices ?? []).flatMap((inv) => extractReferenceSearchTokens(inv)),
          ];
          const hasPreloadedGuide =
            Boolean(onStartTransferCount) &&
            findPreloadedTransfersForTokens(preloadedTransfers, preloadedTokens).length > 0;

          const showSlotMatrix =
            entry.expectedTotal > 0 &&
            entry.expectedTotal <= 36 &&
            (isComplete || isIncomplete);
          const progressPct =
            entry.expectedTotal > 0
              ? Math.min(100, Math.round((entry.scannedNumbers.length / entry.expectedTotal) * 100))
              : 0;

          return (
            <section
              key={entry.shipment}
              aria-label={`Envío ${entry.shipment}`}
              className={cn(
                'overflow-hidden rounded-2xl border transition-colors',
                isComplete
                  ? 'border-success/40 bg-success-soft/55 dark:border-success/35 dark:bg-success-soft/45'
                  : isIncomplete
                    ? 'border-warning/45 bg-warning-soft/65 dark:border-warning/40 dark:bg-warning-soft/45'
                    : 'border-line bg-surface',
                isSelected && 'ring-2 ring-brand/50',
              )}
            >
              {/* Cabecera del envío */}
              <div className="p-3.5 sm:p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => onToggleSelect(entry.shipment)}
                      aria-label={`Seleccionar envío ${entry.shipment} para imprimir`}
                      aria-pressed={isSelected}
                      title={
                        isSelected
                          ? 'Quitar de la impresión 80 mm'
                          : 'Seleccionar para imprimir en ticket 80 mm'
                      }
                      className="hidden md:flex mt-0.5 h-7 w-7 shrink-0 items-center justify-center rounded-lg transition hover:bg-surface/80"
                    >
                      <span
                        className={cn(
                          'flex h-5 w-5 items-center justify-center rounded border transition',
                          isSelected
                            ? 'border-brand bg-brand text-on-brand'
                            : 'border-line bg-surface text-transparent',
                        )}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {isComplete ? (
                          <span className="inline-flex items-center gap-1 text-sm font-bold text-success sm:order-2">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            Completo ({formatNumber(entry.scannedNumbers.length)}/
                            {formatNumber(entry.expectedTotal)})
                          </span>
                        ) : isIncomplete ? (
                          <span className="inline-flex items-center gap-1 text-sm font-bold text-warning sm:order-2">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            Incompleto · {formatNumber(entry.scannedNumbers.length)}/
                            {formatNumber(entry.expectedTotal)}
                          </span>
                        ) : (
                          <span className="text-sm font-semibold text-muted tabular sm:order-2">
                            {formatNumber(entry.scannedNumbers.length)} bulto
                            {entry.scannedNumbers.length === 1 ? '' : 's'}
                          </span>
                        )}
                        <h3 className="font-mono text-base font-bold tracking-tight text-ink tabular sm:order-1">
                          Envío {entry.shipment}
                        </h3>
                        <CorreosTrackingLink
                          code={entry.shipment}
                          label="Rastrear guía"
                          compact
                          className="min-h-[30px] text-[11px] sm:order-1 sm:min-h-0"
                          title={`Copiar envío ${entry.shipment} y abrir seguimiento en línea de Correos de Chile`}
                        />
                        {entry.declaredTotal ? (
                          <span className="hidden text-xs text-muted sm:order-3 sm:inline">
                            · total fijado
                          </span>
                        ) : entry.manifestExpectedPackages ? (
                          <span className="hidden text-xs text-muted sm:order-3 sm:inline">
                            · según manifiesto
                          </span>
                        ) : null}
                        {spansMultipleDays ? (
                          <span className="text-xs text-muted tabular sm:order-3">
                            · {entry.dates.length} días
                          </span>
                        ) : null}
                      </div>

                      {/* Destino, referencia, factura y vínculos en texto limpio sin pastillas */}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                        {entry.manifestRecipient || entry.manifestCommune ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-ink/90">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-brand" />
                            {[entry.manifestRecipient, entry.manifestCommune]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        ) : null}
                        {entry.manifestReference ? (
                          <>
                            {(entry.manifestRecipient || entry.manifestCommune) ? (
                              <span aria-hidden="true">·</span>
                            ) : null}
                            <span>
                              Ref.{' '}
                              <span className="font-mono font-semibold text-ink">
                                {entry.manifestReference}
                              </span>
                            </span>
                          </>
                        ) : null}
                        {linkedContainerCount > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Link2 className="h-3 w-3 text-brand" />
                              {linkedContainerCount} cont.
                              <span className="hidden sm:inline">
                                enedor{linkedContainerCount === 1 ? '' : 'es'}
                              </span>
                            </span>
                          </>
                        ) : null}
                        {linkedOrderCount > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <Hash className="h-3 w-3 text-brand" />
                              {linkedOrderCount} orden
                              {linkedOrderCount === 1 ? '' : 'es'}
                            </span>
                          </>
                        ) : null}
                        {entry.dispatchInvoices && entry.dispatchInvoices.length > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-semibold text-success">
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              Factura{' '}
                              <span className="font-mono font-bold">
                                {entry.dispatchInvoices.join(', ')}
                              </span>
                            </span>
                          </>
                        ) : entry.dispatchOrders && entry.dispatchOrders.length > 0 ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              Orden{' '}
                              <span className="font-mono font-semibold text-ink">
                                {entry.dispatchOrders.join(', ')}
                              </span>{' '}
                              (sin factura aún)
                            </span>
                          </>
                        ) : null}
                      </div>

                      {/* Accesos directos a Gmail (referencia, factura o datos pisteados) */}
                      <ShipmentGmailLookup
                        shipment={entry.shipment}
                        manifestReference={entry.manifestReference}
                        dispatchOrders={shipmentOrders}
                        dispatchInvoices={entry.dispatchInvoices}
                        containerCodes={shipmentContainers}
                        canLookupInvoice={canLookupInvoice}
                        lookingUpInvoice={lookingUpShipment === entry.shipment}
                        onLookupInvoice={
                          onLookupShipmentInvoice
                            ? () =>
                                onLookupShipmentInvoice({
                                  shipment: entry.shipment,
                                  orders: shipmentOrders,
                                  containers: shipmentContainers,
                                })
                            : undefined
                        }
                        onOpenManifests={onOpenManifests}
                      />
                    </div>
                  </div>

                  {/* Acciones compactas (en móvil ocupan todo el ancho con blanco táctil >= 40px) */}
                  <div className="flex w-full shrink-0 flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap">
                    {hasPreloadedGuide && onStartTransferCount ? (
                      <button
                        type="button"
                        onClick={() => onStartTransferCount(entry.shipment)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-brand/45 bg-brand-soft px-3 text-xs font-semibold text-brand-strong whitespace-nowrap transition hover:bg-brand-soft/80 active:scale-[0.98] dark:text-brand sm:min-h-[34px] sm:rounded-lg sm:px-2.5"
                        title="Abrir Conteos con la guía precargada para este envío"
                      >
                        <PackageOpen className="h-3.5 w-3.5" />
                        <span>Contar guía</span>
                      </button>
                    ) : null}
                    {onOpenLabelPhoto ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenLabelPhoto({
                            shipment: entry.shipment,
                            currentExpected: entry.declaredTotal ?? entry.expectedTotal,
                            currentReference: entry.manifestReference,
                          })
                        }
                        className={cn(
                          'inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition active:scale-[0.98] sm:min-h-[34px] sm:rounded-lg sm:px-2.5',
                          entry.manifestReference
                            ? 'border-line bg-surface text-muted hover:text-ink'
                            : 'border-brand/40 bg-brand-soft text-brand-strong hover:bg-brand-soft/80 dark:text-brand',
                        )}
                        title="Tomar foto de una etiqueta para leer referencia y total de bultos"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>Foto</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        onOpenExpected(
                          entry.shipment,
                          entry.declaredTotal ?? entry.expectedTotal,
                        )
                      }
                      className={cn(
                        'inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition active:scale-[0.98] sm:min-h-[34px] sm:rounded-lg sm:px-2.5',
                        entry.declaredTotal
                          ? 'border-brand/40 bg-brand-soft text-brand-strong dark:text-brand'
                          : 'border-line bg-surface text-muted hover:text-ink',
                      )}
                      title="Fijar cantidad total impresa en la guía (ej. 16 de 1/16)"
                    >
                      <Hash className="h-3.5 w-3.5" />
                      <span>
                        {entry.declaredTotal ? `Total: ${entry.declaredTotal}` : 'Total guía'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleExpanded(entry.shipment, expanded)}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink whitespace-nowrap transition hover:bg-surface-2 active:scale-[0.98] sm:min-h-[34px] sm:flex-none sm:rounded-lg sm:px-2.5"
                    >
                      <span>
                        {expanded
                          ? 'Ocultar detalle'
                          : `Ver ${pkgs.length} ${pkgs.length === 1 ? 'bulto' : 'bultos'}`}
                      </span>
                      {expanded ? (
                        <ChevronUp className="h-3.5 w-3.5 text-muted" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-muted" />
                      )}
                    </button>
                    {canDeleteBatch ? (
                      <button
                        type="button"
                        onClick={() => onRemoveShipment(entry.shipment)}
                        aria-label={`Eliminar envío ${entry.shipment}`}
                        title="Eliminar todas las lecturas de este envío"
                        className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger active:scale-[0.98] sm:min-h-[34px] sm:min-w-[34px] sm:rounded-lg"
                      >
                        <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Franja destacada de bultos faltantes */}
                {isIncomplete ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/15 px-3 py-2 text-warning">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold sm:text-sm">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        {entry.missingNumbers.length === 1
                          ? 'Falta 1 bulto:'
                          : `Faltan ${formatNumber(entry.missingNumbers.length)} bultos:`}{' '}
                        <span className="font-mono text-sm font-extrabold tracking-tight sm:text-base tabular">
                          {entry.missingSummary}
                        </span>
                      </span>
                    </span>
                    <span className="text-[11px] font-semibold opacity-90 sm:hidden">
                      Toca un recuadro ámbar
                    </span>
                  </div>
                ) : null}

                {/* Mapa visual de bultos (001, 002, ..., 00N) */}
                {showSlotMatrix ? (
                  <div className="mt-3 grid grid-cols-4 gap-1.5 min-[390px]:grid-cols-5 sm:flex sm:flex-wrap sm:items-center">
                    {Array.from({ length: entry.expectedTotal }, (_, idx) => {
                      const num = idx + 1;
                      const label = formatPackageNumber(num);
                      const isScanned = scannedSet.has(num);
                      const isMissing = missingSet.has(num);
                      const slotPkg = pkgByNumber.get(num);
                      const slotParts = slotPkg ? resolvePackageParts(slotPkg) : null;
                      const hasLink = Boolean(slotParts?.containerCode || slotParts?.orderNumber);
                      if (isScanned) {
                        return (
                          <button
                            key={num}
                            type="button"
                            onClick={() => handleSlotClick(entry.shipment, label, expanded)}
                            title={[
                              `Bulto ${label} pistoleado`,
                              slotPkg ? `${slotPkg.dateLabel} ${slotPkg.timeLabel}` : '',
                              slotParts?.containerCode
                                ? `Contenedor ${formatContainerDisplay(slotParts.containerCode)}`
                                : '',
                              slotParts?.orderNumber ? `Orden ${slotParts.orderNumber}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                            className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-xl border border-success/45 bg-success/15 px-1.5 font-mono text-xs font-bold text-success tabular transition hover:bg-success/25 active:scale-95 sm:h-8 sm:w-auto sm:min-w-[44px] sm:rounded-lg sm:px-2"
                          >
                            <span>{label}</span>
                            {hasLink ? (
                              <Link2 className="h-3 w-3 shrink-0 opacity-85" />
                            ) : (
                              <Check className="h-3 w-3 shrink-0 stroke-[2.5] opacity-85" />
                            )}
                          </button>
                        );
                      }
                      if (isMissing) {
                        const missingCode = resolveMissingPackageBarcode(entry, num);
                        return (
                          <CorreosTrackingLink
                            key={num}
                            code={missingCode}
                            label={label}
                            compact
                            tone="warning"
                            title={`Bulto faltante ${label}: copiar código de 26 dígitos (${missingCode}) y abrir seguimiento en Correos de Chile`}
                            className="h-10 w-full justify-center rounded-xl font-mono text-xs font-bold tabular sm:h-8 sm:w-auto sm:min-w-[52px] sm:rounded-lg"
                          />
                        );
                      }
                      return null;
                    })}
                  </div>
                ) : entry.expectedTotal > 36 ? (
                  <div className="mt-3 flex items-center gap-3">
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface/90 ring-1 ring-line/60">
                      <div
                        className={cn(
                          'h-full transition-all',
                          isComplete ? 'bg-success' : 'bg-warning',
                        )}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <span className="font-mono text-xs font-bold text-ink tabular">
                      {progressPct}%
                    </span>
                  </div>
                ) : !isComplete ? (
                  <p className="mt-2.5 text-xs text-muted">
                    Bulto 001 registrado. Si esperas más cajas, pulsa{' '}
                    <span className="font-semibold text-ink">Total guía</span> para controlar los
                    faltantes.
                  </p>
                ) : null}

                {/* Editor inline de total de guía */}
                {isEditing ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      onSaveExpected(entry.shipment);
                    }}
                    className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3"
                  >
                    <label className="text-xs font-semibold text-muted">
                      Total impreso en etiqueta (ej. 16):
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={999}
                      value={expectedInput}
                      onChange={(event) => onExpectedInputChange(event.target.value)}
                      autoFocus
                      className="h-9 w-20 rounded-lg border border-line bg-surface px-2.5 text-sm font-bold text-ink outline-none focus:border-brand"
                    />
                    <Button type="submit" size="sm" variant="primary">
                      Guardar
                    </Button>
                    {entry.declaredTotal ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onRemoveExpected(entry.shipment)}
                      >
                        Quitar
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={onCancelExpected}
                    >
                      Cancelar
                    </Button>
                  </form>
                ) : null}
              </div>

              {/* Detalle tabular limpio de los bultos dentro del envío */}
              {expanded && pkgs.length > 0 ? (
                <div className="border-t border-line/70 bg-surface/80 dark:bg-surface/65">
                  <div className="hidden xl:grid xl:grid-cols-[78px_minmax(0,1.15fr)_minmax(0,1.15fr)_98px_112px_36px] xl:gap-3 border-b border-line/60 px-4 py-2 text-[11px] font-semibold text-muted">
                    <span>Bulto</span>
                    <span>Contenedor Knop</span>
                    <span>Orden / Factura</span>
                    <span>CorreosChile</span>
                    <span>Registrado</span>
                    <span className="sr-only">Acción</span>
                  </div>
                  <div className="divide-y divide-line/55">
                    {pkgs.map((pkg) => {
                      const meta = orderedByDay.get(pkg.id);
                      const parts = resolvePackageParts(pkg);
                      const parsedMain = parsePackageBarcode(pkg.barcode);
                      const formatted = parsedMain.formatted || pkg.barcode;
                      const bultoLabel = parts.packageNumber || '—';
                      const isSlotHighlighted =
                        highlightedSlot === `${entry.shipment}:${bultoLabel}`;
                      const dispatch =
                        parts.orderNumber || parts.containerCode
                          ? findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer)
                          : undefined;

                      const fullCarrierCode = resolveFullCarrierBarcode(pkg, entry.routing);

                      return (
                        <div
                          key={pkg.id}
                          className={cn(
                            'grid grid-cols-1 gap-1.5 px-4 py-2.5 text-xs transition sm:grid-cols-2 sm:gap-x-4 xl:grid-cols-[78px_minmax(0,1.15fr)_minmax(0,1.15fr)_98px_112px_36px] xl:items-center xl:gap-3',
                            isSlotHighlighted
                              ? 'bg-brand-soft/75'
                              : 'hover:bg-surface-2/65',
                          )}
                        >
                          {/* Bulto + índice del día */}
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-ink tabular">
                              {bultoLabel}
                            </span>
                            <span className="tabular text-[11px] font-semibold text-muted">
                              #{meta?.indexInDay ?? 1}
                            </span>
                            {meta?.duplicateInDay ? (
                              <span className="text-[11px] font-semibold text-warning">
                                Repetido
                              </span>
                            ) : null}
                          </div>

                          {/* Contenedor vinculado */}
                          <div className="min-w-0">
                            {parts.containerCode ? (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span
                                  className="inline-flex min-w-0 items-center gap-1 font-mono text-xs font-semibold text-ink"
                                  title={formatted}
                                >
                                  <Link2 className="h-3.5 w-3.5 shrink-0 text-brand" />
                                  <span className="truncate">
                                    {formatContainerDisplay(parts.containerCode)}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onUnlinkContainer(pkg)}
                                  title="Desvincular este contenedor"
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-muted hover:text-danger hover:underline"
                                >
                                  <Unlink className="h-3 w-3" />
                                  Quitar
                                </button>
                              </div>
                            ) : (
                              <span className="text-muted/60">Sin contenedor</span>
                            )}
                          </div>

                          {/* Orden y Factura */}
                          <div className="min-w-0 space-y-0.5">
                            {parts.orderNumber ? (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="inline-flex items-center gap-1 font-medium text-ink">
                                  <Hash className="h-3 w-3 shrink-0 text-brand" />
                                  <span className="font-mono font-semibold">
                                    {parts.orderNumber}
                                  </span>
                                </span>
                                {dispatch?.reference ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-success">
                                    · Factura{' '}
                                    <span className="font-mono font-bold">
                                      {dispatch.reference}
                                    </span>
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => onUnlinkOrder(pkg)}
                                  title="Desvincular esta orden"
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-muted hover:text-danger hover:underline"
                                >
                                  <Unlink className="h-3 w-3" />
                                  Quitar
                                </button>
                              </div>
                            ) : dispatch?.reference ? (
                              <span className="font-semibold text-success">
                                Factura{' '}
                                <span className="font-mono font-bold">{dispatch.reference}</span>
                              </span>
                            ) : (
                              <span className="text-muted/60">Sin orden</span>
                            )}
                            {dispatch?.reference ? (
                              <ReferenceGmailLinks reference={dispatch.reference} />
                            ) : null}
                          </div>

                          {/* Rastreo en línea CorreosChile (26 dígitos continuos) */}
                          <div className="min-w-0">
                            {fullCarrierCode ? (
                              <CorreosTrackingLink
                                code={fullCarrierCode}
                                label="Rastrear"
                                compact
                                title={`Copiar código de 26 dígitos ${fullCarrierCode} y abrir seguimiento en Correos de Chile`}
                              />
                            ) : (
                              <span className="text-muted/50">—</span>
                            )}
                          </div>

                          {/* Fecha / hora */}
                          <div className="tabular text-[11px] text-muted">
                            <span className="font-medium text-ink/85">{pkg.timeLabel}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{pkg.dateLabel}</span>
                          </div>

                          {/* Eliminar lectura */}
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => onRemoveScan(pkg)}
                              aria-label={`Anular bulto ${bultoLabel} del envío ${entry.shipment}`}
                              title="Anular lectura"
                              className="flex h-10 w-10 items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger xl:h-8 xl:w-8 xl:rounded-lg"
                            >
                              <Trash2 className="h-4 w-4 xl:h-3.5 xl:w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </section>
          );
        })}
      </div>

      {/* Etiquetas sueltas (Contenedor u Orden aún sin etiqueta de transporte) */}
      {unassignedPackages.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-info/35 bg-info-soft/45 dark:bg-info-soft/35">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div className="min-w-0">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <Package className="h-4 w-4 shrink-0 text-info" />
                Sin envío de transporte aún ({formatNumber(unassignedPackages.length)})
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                Escanea la etiqueta de CorreosChile para agruparlos dentro de su envío.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setUnassignedExpanded((prev) => !prev)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink whitespace-nowrap"
            >
              <span>{unassignedExpanded ? 'Ocultar' : 'Ver'}</span>
              {unassignedExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-muted" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-muted" />
              )}
            </button>
          </div>
          {unassignedExpanded ? (
            <div className="divide-y divide-line/60 border-t border-line/70 bg-surface/80 dark:bg-surface/65">
              {unassignedPackages.map((pkg) => {
                const meta = orderedByDay.get(pkg.id);
                const parts = resolvePackageParts(pkg);
                const parsedMain = parsePackageBarcode(pkg.barcode);
                const formatted = parsedMain.formatted || pkg.barcode;
                const dispatch = findDispatchForPackage(
                  parts,
                  dispatchByOrder,
                  dispatchByContainer,
                );
                return (
                  <div
                    key={pkg.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tabular font-semibold text-info">
                          #{meta?.indexInDay ?? 1}
                        </span>
                        <span className="font-mono text-sm font-bold text-ink">
                          {parsedMain.kind === 'order' ? `Orden ${formatted}` : formatted}
                        </span>
                        {parts.orderNumber && parsedMain.kind !== 'order' ? (
                          <span className="text-muted">
                            · Orden{' '}
                            <span className="font-mono font-semibold text-ink">
                              {parts.orderNumber}
                            </span>
                          </span>
                        ) : null}
                        {dispatch?.reference ? (
                          <span className="font-semibold text-success">
                            · Factura{' '}
                            <span className="font-mono font-bold">{dispatch.reference}</span>
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-muted tabular">
                        {pkg.dayLabel} · {pkg.dateLabel} · {pkg.timeLabel}
                      </p>
                      {dispatch?.reference ? (
                        <ReferenceGmailLinks reference={dispatch.reference} />
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveScan(pkg)}
                      aria-label={`Anular lectura ${formatted}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
