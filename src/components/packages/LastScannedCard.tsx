import { RotateCcw } from 'lucide-react';
import { PackageMetadataLines } from './PackageMetadataLines';
import { parsePackageBarcode, resolvePackageParts } from '../../lib/packages';
import { cn } from '../../lib/cn';
import type { ManifestShipment, PackageScan } from '../../types';

interface LastScannedCardProps {
  item: PackageScan;
  manifestByShipment: Map<string, ManifestShipment>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  onUndo: (item: PackageScan) => void;
  onUnlinkContainer: (item: PackageScan) => void;
  onUnlinkOrder: (item: PackageScan) => void;
  embedded?: boolean;
}

export function LastScannedCard({
  item,
  manifestByShipment,
  dispatchByOrder,
  dispatchByContainer,
  onUndo,
  onUnlinkContainer,
  onUnlinkOrder,
  embedded = false,
}: LastScannedCardProps) {
  const parts = resolvePackageParts(item);
  const parsedMain = parsePackageBarcode(item.barcode);
  const formatted = parsedMain.formatted || item.barcode;
  const isContainerOnly = parsedMain.kind === 'container' && !parts.shipment;
  const isOrderOnly = parsedMain.kind === 'order' && !parts.shipment && !parts.containerCode;

  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3',
        embedded
          ? 'py-1'
          : 'rounded-2xl border border-brand/30 bg-surface px-3.5 py-2.5 shadow-2xs',
      )}
    >
      <div className="min-w-0 flex-1">
        {!embedded ? (
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
            {isContainerOnly
              ? 'Último contenedor leído'
              : isOrderOnly
                ? 'Última orden leída'
                : 'Último bulto leído'}
          </p>
        ) : null}
        <p className="break-words font-mono text-base font-bold text-ink sm:text-lg">
          {isOrderOnly ? `Orden ${formatted}` : formatted}
        </p>
        <div className="mt-1">
          <PackageMetadataLines
            item={item}
            parts={parts}
            isContainerOnly={isContainerOnly}
            isOrderOnly={isOrderOnly}
            manifestByShipment={manifestByShipment}
            dispatchByOrder={dispatchByOrder}
            dispatchByContainer={dispatchByContainer}
            trackingLabel="Rastrear en Correos"
            containerOnlyText="Contenedor Knop · escanea etiqueta de transporte u orden para vincular"
            orderOnlyText="Orden de Despacho Knop · escanea contenedor o envío para vincular"
            onUnlinkContainer={onUnlinkContainer}
            onUnlinkOrder={onUnlinkOrder}
          />
        </div>
        <p className="mt-1.5 text-xs text-muted tabular-nums">
          {item.dayLabel} · {item.dateLabel} · {item.timeLabel}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onUndo(item)}
        aria-label="Deshacer último bulto"
        title="Anular última lectura"
        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3.5 py-2 text-xs font-semibold text-muted whitespace-nowrap transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger sm:min-h-[40px]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Deshacer
      </button>
    </div>
  );
}
