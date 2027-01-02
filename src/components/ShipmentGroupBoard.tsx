import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  ShipmentGroupCard,
  classifyShipmentState,
  type ShipmentVisualState,
} from './packages/ShipmentGroupCard';
import { UnassignedPackagesSection } from './packages/UnassignedPackagesSection';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';
import { useIsDesktopViewport } from '../lib/useMediaQuery';
import {
  extractReferenceSearchTokens,
  formatContainerDisplay,
  resolvePackageParts,
  type ShipmentSequenceSummary,
} from '../lib/packages';
import type { ParsedStockTransfer } from '../lib/stockTransferEmail';
import type { ManifestShipment, PackageScan } from '../types';

const SHIPMENT_PAGE_SIZE = 40;

export { classifyShipmentState, type ShipmentVisualState };
export type ShipmentStatusFilter = 'all' | 'incomplete' | 'complete' | 'single';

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
  openSessionByShipment?: Record<string, string>;
  hasOpenSessionsForLinking?: boolean;
  onStartTransferCount?: (shipment: string) => void;
  onOpenExistingSession?: (sessionId: string) => void;
  onLinkShipmentToSession?: (entry: ShipmentSequenceSummary) => void;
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
  openSessionByShipment,
  hasOpenSessionsForLinking,
  onStartTransferCount,
  onOpenExistingSession,
  onLinkShipmentToSession,
}: ShipmentGroupBoardProps) {
  const [internalStatusFilter, setInternalStatusFilter] = useState<ShipmentStatusFilter>('all');
  const statusFilter = controlledStatusFilter ?? internalStatusFilter;
  const setStatusFilter = (next: ShipmentStatusFilter) => {
    if (onStatusFilterChange) onStatusFilterChange(next);
    else setInternalStatusFilter(next);
  };
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [highlightedSlot, setHighlightedSlot] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(SHIPMENT_PAGE_SIZE);
  const isWideViewport = useIsDesktopViewport();

  useEffect(() => {
    setVisibleLimit(SHIPMENT_PAGE_SIZE);
  }, [statusFilter, dateFilter, query]);

  const normalizedQuery = query.trim().toLowerCase();
  const compactQuery = normalizedQuery.replace(/[\s+()-]+/g, '');

  // Pre-índice O(1) de guías precargadas para evitar recorrer la caché en cada tarjeta de envío.
  const preloadedTokenSet = useMemo(() => {
    const set = new Set<string>();
    const list = Object.values(preloadedTransfers ?? {});
    for (const transfer of list) {
      const add = (raw?: string) => {
        const clean = String(raw ?? '').trim().toUpperCase();
        if (clean.length >= 4) set.add(clean);
      };
      add(transfer.guideNumber);
      add(transfer.baseDocument);
      for (const tok of transfer.matchedTokens ?? []) add(tok);
      for (const tok of extractReferenceSearchTokens(transfer.subject)) add(tok);
    }
    return set;
  }, [preloadedTransfers]);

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
                <span>
                  {opt.key === 'single' ? (
                    <>
                      <span className="sm:hidden">Sin total</span>
                      <span className="hidden sm:inline">Sin total fijo</span>
                    </>
                  ) : (
                    opt.label
                  )}
                </span>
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
                <span className="font-semibold text-warning">Ámbar</span> faltante (toca para
                rastrear)
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Tarjetas agrupadas por envío */}
      {visibleSummaries.length === 0 && unassignedPackages.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-5 py-8 text-center">
          <p className="text-sm font-semibold text-ink">Sin envíos en esta categoría</p>
          <p className="mt-1 text-xs text-muted">
            Cambia el filtro de estado o de fecha para ver otros bultos registrados.
          </p>
        </div>
      ) : null}

      <div className="space-y-3">
        {(visibleSummaries.length > visibleLimit
          ? visibleSummaries.slice(0, visibleLimit)
          : visibleSummaries
        ).map((entry) => {
          const visualState = classifyShipmentState(entry);
          const pkgs = packagesByShipment.get(entry.shipment) ?? [];
          return (
            <ShipmentGroupCard
              key={entry.shipment}
              entry={entry}
              pkgs={pkgs}
              orderedByDay={orderedByDay}
              dispatchByOrder={dispatchByOrder}
              dispatchByContainer={dispatchByContainer}
              isSelected={selectedShipments.includes(entry.shipment)}
              expanded={isCardExpanded(entry, visualState)}
              isEditing={editingShipment === entry.shipment}
              expectedInput={expectedInput}
              highlightedSlot={highlightedSlot}
              canDeleteBatch={canDeleteBatch}
              gmailBridgeEnabled={gmailBridgeEnabled}
              lookingUpShipment={lookingUpShipment}
              preloadedTransfers={preloadedTransfers}
              preloadedTokenSet={preloadedTokenSet}
              openSessionId={openSessionByShipment?.[entry.shipment]}
              canLinkToSession={hasOpenSessionsForLinking}
              onToggleSelect={onToggleSelect}
              onToggleExpanded={toggleExpanded}
              onSlotClick={handleSlotClick}
              onOpenExpected={onOpenExpected}
              onExpectedInputChange={onExpectedInputChange}
              onSaveExpected={onSaveExpected}
              onRemoveExpected={onRemoveExpected}
              onCancelExpected={onCancelExpected}
              onRemoveShipment={onRemoveShipment}
              onRemoveScan={onRemoveScan}
              onUnlinkContainer={onUnlinkContainer}
              onUnlinkOrder={onUnlinkOrder}
              onLookupShipmentInvoice={onLookupShipmentInvoice}
              onOpenManifests={onOpenManifests}
              onOpenLabelPhoto={onOpenLabelPhoto}
              onStartTransferCount={onStartTransferCount}
              onOpenExistingSession={onOpenExistingSession}
              onLinkToSession={onLinkShipmentToSession}
            />
          );
        })}
        {visibleSummaries.length > visibleLimit ? (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + SHIPMENT_PAGE_SIZE)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-ink shadow-[var(--shadow-card)] transition hover:border-brand/45 hover:text-brand-strong dark:hover:text-brand"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              Mostrar{' '}
              {formatNumber(Math.min(SHIPMENT_PAGE_SIZE, visibleSummaries.length - visibleLimit))}{' '}
              envíos más (quedan {formatNumber(visibleSummaries.length - visibleLimit)})
            </button>
          </div>
        ) : null}
      </div>

      <UnassignedPackagesSection
        packages={unassignedPackages}
        orderedByDay={orderedByDay}
        dispatchByOrder={dispatchByOrder}
        dispatchByContainer={dispatchByContainer}
        onRemoveScan={onRemoveScan}
      />
    </div>
  );
}
