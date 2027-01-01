import { AlertTriangle, ChevronDown, ChevronUp, Cloud, Copy, Trash2 } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { cn } from '../../lib/cn';
import { formatDateTime, formatNumber } from '../../lib/format';
import type { ManifestShipment } from '../../types';

export interface ManifestGroup {
  manifestNumber: string;
  manifestDate: string;
  source: ManifestShipment['source'];
  importedAt: number;
  items: ManifestShipment[];
  totalExpectedPackages: number;
  matchedCount: number;
}

interface ManifestBatchListProps {
  groups: ManifestGroup[];
  expandedManifest: string | null;
  onToggleExpand: (manifestNumber: string | null) => void;
  activeRecipientFilter: string;
  activeCommuneFilter: string;
  canDelete: boolean;
  showSyncSheets: boolean;
  syncingSheets: boolean;
  syncSheetsDisabled: boolean;
  scannedShipments: Set<string>;
  onSyncSheets: () => void;
  onDeleteManifest: (group: ManifestGroup) => void;
  onCopyReference: (reference: string) => void;
  onSelectShipment?: (shipment: string) => void;
  onCloseModal: () => void;
}

export function ManifestBatchList({
  groups,
  expandedManifest,
  onToggleExpand,
  activeRecipientFilter,
  activeCommuneFilter,
  canDelete,
  showSyncSheets,
  syncingSheets,
  syncSheetsDisabled,
  scannedShipments,
  onSyncSheets,
  onDeleteManifest,
  onCopyReference,
  onSelectShipment,
  onCloseModal,
}: ManifestBatchListProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-muted">
            Manifiestos cargados ({formatNumber(groups.length)})
          </h3>
          {groups.length > 1 ? (
            <span className="text-[11px] text-muted">
              Por fecha de manifiesto
            </span>
          ) : null}
          {activeRecipientFilter || activeCommuneFilter ? (
            <span className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
              Solo: {[activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ')}
            </span>
          ) : null}
        </div>
        {showSyncSheets ? (
          <Button
            size="sm"
            variant="ghost"
            loading={syncingSheets}
            disabled={syncSheetsDisabled}
            onClick={onSyncSheets}
            icon={<Cloud className="h-3.5 w-3.5" />}
          >
            Sincronizar Sheets
          </Button>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface-2/40 px-4 py-7 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-muted" />
          <p className="mt-2 text-sm font-semibold text-ink">Aún no hay manifiestos cargados</p>
          <p className="mt-1 text-xs text-muted">
            Sube un archivo PDF manualmente o activa el conector opcional de Gmail para cruzar
            automáticamente cada envío con su local, comuna y referencia.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {groups.map((group) => {
            const isExpanded = expandedManifest === group.manifestNumber;
            return (
              <div key={group.manifestNumber} className="p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleExpand(isExpanded ? null : group.manifestNumber)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-ink">
                        {group.manifestNumber}
                      </span>
                      <Badge tone={group.source === 'gmail' ? 'info' : 'neutral'}>
                        {group.source === 'gmail' ? 'Gmail' : 'PDF'}
                      </Badge>
                      {group.matchedCount > 0 ? (
                        <Badge tone="success">
                          {group.matchedCount}/{group.items.length} pistoleados
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {group.manifestDate ? `${group.manifestDate} · ` : ''}
                      {formatNumber(group.items.length)} envíos ·{' '}
                      {formatNumber(group.totalExpectedPackages)} bultos totales · Cargado{' '}
                      {formatDateTime(group.importedAt)}
                    </p>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onToggleExpand(isExpanded ? null : group.manifestNumber)}
                      icon={
                        isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )
                      }
                    >
                      {isExpanded ? 'Ocultar' : 'Ver detalle'}
                    </Button>
                    {canDelete ? (
                      <button
                        type="button"
                        onClick={() => onDeleteManifest(group)}
                        aria-label={`Eliminar manifiesto ${group.manifestNumber}`}
                        title="Eliminar manifiesto"
                        className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {isExpanded ? (
                  <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-surface-2/40">
                    <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-line bg-surface-2 text-[11px] font-bold uppercase tracking-wide text-muted">
                          <th className="px-3 py-2">N°</th>
                          <th className="px-3 py-2">Destinatario</th>
                          <th className="px-3 py-2">Comuna</th>
                          <th className="px-3 py-2">Referencia</th>
                          <th className="px-3 py-2">Seguimiento</th>
                          <th className="px-3 py-2 text-right">Bultos</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/70">
                        {group.items.map((item) => {
                          const scanned = scannedShipments.has(item.shipment);
                          return (
                            <tr
                              key={item.id}
                              onClick={() => {
                                if (scanned && onSelectShipment) {
                                  onSelectShipment(item.shipment);
                                  onCloseModal();
                                }
                              }}
                              className={cn(
                                scanned && 'bg-success-soft/45',
                                scanned &&
                                  onSelectShipment &&
                                  'cursor-pointer hover:bg-success-soft/75',
                              )}
                            >
                              <td className="tabular px-3 py-2 text-muted">
                                {item.rowNumber ?? '—'}
                              </td>
                              <td className="px-3 py-2 font-semibold text-ink">
                                {item.recipient}
                              </td>
                              <td className="px-3 py-2 text-muted">{item.commune || '—'}</td>
                              <td className="px-3 py-2 font-mono text-ink/90">
                                {item.reference ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>{item.reference}</span>
                                    <button
                                      type="button"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onCopyReference(item.reference!);
                                      }}
                                      aria-label={`Copiar referencia ${item.reference}`}
                                      title="Copiar referencia para buscar la guía en Gmail"
                                      className="inline-flex items-center justify-center rounded p-0.5 text-muted transition hover:bg-surface-2 hover:text-brand"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </button>
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono font-bold text-ink">
                                {item.shipment}
                              </td>
                              <td className="tabular px-3 py-2 text-right font-bold text-ink">
                                {formatNumber(item.expectedPackages)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
