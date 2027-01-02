import { useState } from 'react';
import { ChevronDown, ChevronUp, Package, Trash2 } from 'lucide-react';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import { formatNumber } from '../../lib/format';
import {
  findDispatchForPackage,
  parsePackageBarcode,
  resolvePackageParts,
} from '../../lib/packages';
import type { ManifestShipment, PackageScan } from '../../types';

interface UnassignedPackagesSectionProps {
  packages: PackageScan[];
  orderedByDay: Map<string, { indexInDay: number; duplicateInDay: boolean }>;
  dispatchByOrder: Map<string, ManifestShipment>;
  dispatchByContainer: Map<string, ManifestShipment>;
  onRemoveScan: (item: PackageScan) => void;
}

export function UnassignedPackagesSection({
  packages,
  orderedByDay,
  dispatchByOrder,
  dispatchByContainer,
  onRemoveScan,
}: UnassignedPackagesSectionProps) {
  const [expanded, setExpanded] = useState(true);

  if (packages.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-info/35 bg-info-soft/45 dark:bg-info-soft/35">
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <Package className="h-4 w-4 shrink-0 text-info" />
            Sin envío de transporte aún ({formatNumber(packages.length)})
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            Escanea la etiqueta de CorreosChile para agruparlos dentro de su envío.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink whitespace-nowrap"
        >
          <span>{expanded ? 'Ocultar' : 'Ver'}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-muted" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-muted" />
          )}
        </button>
      </div>
      {expanded ? (
        <div className="divide-y divide-line/60 border-t border-line/70 bg-surface/80 dark:bg-surface/65">
          {packages.map((pkg) => {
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
  );
}
