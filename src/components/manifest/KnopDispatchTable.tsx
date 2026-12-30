import { Trash2 } from 'lucide-react';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import { extractOrderNumberFromDispatch } from '../../lib/knopDispatchShared';
import { formatContainerDisplay } from '../../lib/packages';
import { formatNumber } from '../../lib/format';
import type { ManifestShipment } from '../../types';

interface KnopDispatchTableProps {
  entries: ManifestShipment[];
  canDelete: boolean;
  onDelete: (manifestNumber: string) => void;
}

export function KnopDispatchTable({ entries, canDelete, onDelete }: KnopDispatchTableProps) {
  if (entries.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="px-0.5 text-xs font-bold uppercase tracking-wide text-muted">
        Órdenes / Facturas Knop ({formatNumber(entries.length)})
      </h3>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-surface-2 text-[11px] font-bold uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Orden</th>
              <th className="px-3 py-2">Factura/s</th>
              <th className="px-3 py-2">Local</th>
              <th className="px-3 py-2">Contenedor</th>
              <th className="px-3 py-2">Fecha</th>
              {canDelete ? <th className="px-3 py-2 text-right" /> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {entries.map((entry) => {
              const orderNumber = extractOrderNumberFromDispatch(entry);
              return (
                <tr key={entry.id}>
                  <td className="px-3 py-2 font-mono font-bold text-ink">
                    {orderNumber || entry.manifestNumber}
                  </td>
                  <td className="px-3 py-2">
                    {entry.reference ? (
                      <div className="space-y-1">
                        <span className="font-mono font-bold text-success">{entry.reference}</span>
                        <ReferenceGmailLinks reference={entry.reference} label="Gmail fact.:" />
                      </div>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-ink">{entry.recipient}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted">
                    {entry.communeOrigin ? formatContainerDisplay(entry.communeOrigin) : '—'}
                  </td>
                  <td className="px-3 py-2 text-muted">{entry.manifestDate || '—'}</td>
                  {canDelete ? (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onDelete(entry.manifestNumber)}
                        aria-label={`Eliminar orden ${orderNumber}`}
                        className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg border border-line bg-surface-2 text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
