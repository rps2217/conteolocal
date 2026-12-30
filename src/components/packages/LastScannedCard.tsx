import { RotateCcw } from 'lucide-react';
import { PackageMetadataLines } from './PackageMetadataLines';
import { parsePackageBarcode, resolvePackageParts } from '../../lib/packages';
import type { ManifestShipment, PackageScan } from '../../types';

interface LastScannedCardProps {
  item: PackageScan;
  manifestByShipment: Map<string, ManifestShipment>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  onUndo: (item: PackageScan) => void;
  onUnlinkContainer: (item: PackageScan) => void;
  onUnlinkOrder: (item: PackageScan) => void;
}

export function LastScannedCard({
  item,
  manifestByShipment,
  dispatchByOrder,
  dispatchByContainer,
  onUndo,
  onUnlinkContainer,
  onUnlinkOrder,
}: LastScannedCardProps) {
  const parts = resolvePackageParts(item);
  const parsedMain = parsePackageBarcode(item.barcode);
  const formatted = parsedMain.formatted || item.barcode;
  const isContainerOnly = parsedMain.kind === 'container' && !parts.shipment;
  const isOrderOnly = parsedMain.kind === 'order' && !parts.shipment && !parts.containerCode;

  return (
    <div className="flex items-start justify-between gap-3 rounded-2xl border border-brand/30 bg-surface px-3.5 py-2.5 shadow-2xs">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
          {isContainerOnly
            ? 'Último contenedor leído'
            : isOrderOnly
              ? 'Última orden leída'
              : 'Último bulto leído'}
        </p>
        <p className="mt-0.5 break-words font-mono text-sm font-bold text-ink sm:text-base">
          {isOrderOnly ? `Orden ${formatted}` : formatted}
        </p>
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
        <p className="mt-0.5 truncate text-xs text-muted">
          {item.dayLabel} · {item.dateLabel} · {item.timeLabel}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onUndo(item)}
        aria-label="Deshacer último bulto"
        title="Anular última lectura"
        className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Deshacer
      </button>
    </div>
  );
}
