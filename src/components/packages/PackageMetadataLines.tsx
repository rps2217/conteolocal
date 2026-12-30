import { Hash, Link2, MapPin, Unlink } from 'lucide-react';
import { CorreosTrackingLink } from '../CorreosTrackingLink';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import {
  findDispatchForPackage,
  formatContainerDisplay,
  resolveFullCarrierBarcode,
  resolvePackageParts,
} from '../../lib/packages';
import type { ManifestShipment, PackageScan } from '../../types';

interface PackageMetadataLinesProps {
  item: PackageScan;
  parts: ReturnType<typeof resolvePackageParts>;
  isContainerOnly: boolean;
  isOrderOnly: boolean;
  manifestByShipment: Map<string, ManifestShipment>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  trackingLabel: string;
  containerOnlyText: string;
  orderOnlyText: string;
  onUnlinkContainer: (item: PackageScan) => void;
  onUnlinkOrder: (item: PackageScan) => void;
}

export function PackageMetadataLines({
  item,
  parts,
  isContainerOnly,
  isOrderOnly,
  manifestByShipment,
  dispatchByOrder,
  dispatchByContainer,
  trackingLabel,
  containerOnlyText,
  orderOnlyText,
  onUnlinkContainer,
  onUnlinkOrder,
}: PackageMetadataLinesProps) {
  const mf = parts.shipment ? manifestByShipment.get(parts.shipment) : undefined;
  const dispatch =
    parts.orderNumber && !isOrderOnly
      ? findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer)
      : undefined;

  return (
    <>
      {parts.routing && parts.shipment && parts.packageNumber ? (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          <span>
            Encam. <span className="font-mono text-ink/90">{parts.routing}</span> · Envío{' '}
            <span className="font-mono font-semibold text-ink">{parts.shipment}</span> · Bulto{' '}
            <span className="font-mono font-semibold text-brand-strong dark:text-brand">
              {parts.packageNumber}
            </span>
          </span>
          <CorreosTrackingLink
            code={resolveFullCarrierBarcode(item)}
            label={trackingLabel}
            compact
            title="Copiar código de 26 dígitos y abrir Correos de Chile"
          />
        </div>
      ) : null}

      {mf ? (
        <div className="mt-0.5 space-y-1">
          <p className="flex items-center gap-1 text-xs font-semibold text-brand-strong dark:text-brand">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {[mf.recipient, mf.commune, mf.reference ? `Ref. ${mf.reference}` : '']
                .filter(Boolean)
                .join(' · ')}
            </span>
          </p>
          {mf.reference ? <ReferenceGmailLinks reference={mf.reference} /> : null}
        </div>
      ) : null}

      {parts.containerCode && !isContainerOnly ? (
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1 font-medium text-ink">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-brand" />
            Contenedor{' '}
            <span className="font-mono font-semibold">
              {formatContainerDisplay(parts.containerCode)}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onUnlinkContainer(item)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
            title="Quitar vínculo con este contenedor"
          >
            <Unlink className="h-3 w-3" />
            Desvincular
          </button>
        </div>
      ) : isContainerOnly ? (
        <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-info">
          <Link2 className="h-3.5 w-3.5 shrink-0" />
          {containerOnlyText}
        </p>
      ) : null}

      {parts.orderNumber && !isOrderOnly ? (
        <div className="mt-0.5 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="inline-flex items-center gap-1 font-medium text-ink">
              <Hash className="h-3.5 w-3.5 shrink-0 text-brand" />
              Orden <span className="font-mono font-semibold">{parts.orderNumber}</span>
            </span>
            {dispatch?.reference ? (
              <span className="inline-flex items-center gap-1 font-semibold text-success">
                · Factura{' '}
                <span className="font-mono font-bold">{dispatch.reference}</span>
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => onUnlinkOrder(item)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
              title="Quitar vínculo con esta orden"
            >
              <Unlink className="h-3 w-3" />
              Desvincular
            </button>
          </div>
          {dispatch?.reference ? (
            <ReferenceGmailLinks reference={dispatch.reference} />
          ) : null}
        </div>
      ) : isOrderOnly ? (
        <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-info">
          <Hash className="h-3.5 w-3.5 shrink-0" />
          {orderOnlyText}
        </p>
      ) : null}
    </>
  );
}
