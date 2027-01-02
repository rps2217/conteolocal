import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Trash2 } from 'lucide-react';
import { Card } from '../ui/Card';
import { PackageMetadataLines } from './PackageMetadataLines';
import { formatNumber } from '../../lib/format';
import { parsePackageBarcode, resolvePackageParts } from '../../lib/packages';
import type { ManifestShipment, PackageScan } from '../../types';

const PAGE_SIZE = 60;

export type PackageListSort = 'asc' | 'package' | 'desc';

interface PackageListViewProps {
  items: PackageScan[];
  orderedByDay: Map<string, { indexInDay: number; duplicateInDay: boolean }>;
  manifestByShipment: Map<string, ManifestShipment>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  listSort: PackageListSort;
  canDeleteBatch: boolean;
  onCycleSort: () => void;
  onRemoveFilteredBatch: () => void;
  onRemoveScan: (item: PackageScan) => void;
  onUnlinkContainer: (item: PackageScan) => void;
  onUnlinkOrder: (item: PackageScan) => void;
}

export function PackageListView({
  items,
  orderedByDay,
  manifestByShipment,
  dispatchByOrder,
  dispatchByContainer,
  listSort,
  canDeleteBatch,
  onCycleSort,
  onRemoveFilteredBatch,
  onRemoveScan,
  onUnlinkContainer,
  onUnlinkOrder,
}: PackageListViewProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [listSort]);

  const visibleItems = items.length > visibleCount ? items.slice(0, visibleCount) : items;
  const remaining = items.length - visibleItems.length;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-xs text-muted">
        <span className="font-semibold uppercase tracking-wide">
          Lecturas ({formatNumber(items.length)})
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onCycleSort}
            aria-label="Cambiar orden de lecturas"
            title="Alternar orden: menor a mayor (#), por N° de bulto (001→) o más reciente"
            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 py-1 text-xs font-semibold text-ink transition hover:border-brand/40 hover:text-brand-strong dark:hover:text-brand"
          >
            {listSort === 'desc' ? (
              <ArrowDown className="h-3.5 w-3.5 text-brand" />
            ) : (
              <ArrowUp className="h-3.5 w-3.5 text-brand" />
            )}
            <span>
              {listSort === 'asc'
                ? 'Menor a mayor'
                : listSort === 'package'
                  ? 'Bulto 001→'
                  : 'Más reciente'}
            </span>
          </button>
          {canDeleteBatch && items.length > 1 ? (
            <button
              type="button"
              onClick={onRemoveFilteredBatch}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-danger transition hover:bg-danger-soft"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar lote ({formatNumber(items.length)})
            </button>
          ) : null}
        </div>
      </div>
      <div className="divide-y divide-line">
        {visibleItems.map((item) => {
          const meta = orderedByDay.get(item.id);
          const parts = resolvePackageParts(item);
          const parsedMain = parsePackageBarcode(item.barcode);
          const formatted = parsedMain.formatted || item.barcode;
          const isContainerOnly = parsedMain.kind === 'container' && !parts.shipment;
          const isOrderOnly = parsedMain.kind === 'order' && !parts.shipment && !parts.containerCode;
          return (
            <div
              key={item.id}
              className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-surface-2/60"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="tabular text-xs font-bold text-brand-strong dark:text-brand">
                    #{meta?.indexInDay ?? 1}
                  </span>
                  <span className="break-words font-mono text-sm font-bold text-ink sm:text-base">
                    {isOrderOnly ? `Orden ${formatted}` : formatted}
                  </span>
                  {meta?.duplicateInDay ? (
                    <span className="text-xs font-semibold text-warning">
                      · Repetido
                    </span>
                  ) : null}
                </div>
                <PackageMetadataLines
                  item={item}
                  parts={parts}
                  isContainerOnly={isContainerOnly}
                  isOrderOnly={isOrderOnly}
                  manifestByShipment={manifestByShipment}
                  dispatchByOrder={dispatchByOrder}
                  dispatchByContainer={dispatchByContainer}
                  trackingLabel="Rastrear"
                  containerOnlyText="Contenedor Knop · SSCC válido"
                  orderOnlyText="Orden de Despacho Knop · escanea contenedor o envío"
                  onUnlinkContainer={onUnlinkContainer}
                  onUnlinkOrder={onUnlinkOrder}
                />
                <p className="mt-0.5 truncate text-xs text-muted">
                  {item.dayLabel} · {item.dateLabel} · {item.timeLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemoveScan(item)}
                aria-label={`Anular bulto ${formatted}`}
                title="Anular lectura"
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
      {remaining > 0 ? (
        <div className="border-t border-line bg-surface-2/40 px-4 py-2.5 text-center">
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink transition hover:border-brand/40 hover:text-brand-strong dark:hover:text-brand"
          >
            <ChevronDown className="h-3.5 w-3.5" />
            Mostrar {formatNumber(Math.min(PAGE_SIZE, remaining))} más (quedan {formatNumber(remaining)})
          </button>
        </div>
      ) : null}
    </Card>
  );
}
