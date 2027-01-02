import { CheckCircle2, Equal, Link2, MessageSquareText, PackageSearch, Repeat2 } from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { EmptyState } from '../ui/EmptyState';
import { formatDelta } from '../../lib/aggregation';
import {
  formatGuideAllocationHint,
  type GuideAllocationRef,
} from '../../lib/thermalCountTicket';
import { formatDateTime, formatNumber } from '../../lib/format';
import { cn } from '../../lib/cn';
import type { ReconciliationRow, ReconStatus, SkuReview } from '../../types';

export const RECON_STATUS: Record<
  ReconStatus,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' | 'info' }
> = {
  ok: { label: 'Cuadra', tone: 'success' },
  faltante: { label: 'Faltante', tone: 'danger' },
  sobrante: { label: 'Sobrante', tone: 'warning' },
  pendiente: { label: 'Sin contar', tone: 'neutral' },
  hallazgo: { label: 'Hallazgo', tone: 'info' },
};

interface ReconcileTableProps {
  filteredCount: number;
  visibleRows: ReconciliationRow[];
  hasTheoretical: boolean;
  isSessionClosed: boolean;
  hasCatalogProducts: boolean;
  readOnly: boolean;
  sessionReviews: Record<string, SkuReview>;
  guideAllocBySku: Map<string, GuideAllocationRef[]> | null;
  onOpenQuantity: (row: ReconciliationRow) => void;
  onOpenMovement: (row: ReconciliationRow) => void;
  onOpenReview: (row: ReconciliationRow) => void;
  onLinkHallazgo: (row: ReconciliationRow) => void;
  onLoadMore: () => void;
}

export function ReconcileTable({
  filteredCount,
  visibleRows,
  hasTheoretical,
  isSessionClosed,
  hasCatalogProducts,
  readOnly,
  sessionReviews,
  guideAllocBySku,
  onOpenQuantity,
  onOpenMovement,
  onOpenReview,
  onLinkHallazgo,
  onLoadMore,
}: ReconcileTableProps) {
  return (
    <Card className="overflow-hidden">
      {filteredCount === 0 ? (
        <EmptyState
          icon={<PackageSearch className="h-6 w-6" />}
          title="Sin filas en este filtro"
          message="Cambia el filtro o revisa la búsqueda. La cuadratura se calcula con las lecturas y movimientos de la sesión."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-2/70 text-xs uppercase tracking-wide text-muted">
                  <th className="px-4 py-3.5 font-semibold">Producto</th>
                  <th className="px-3 py-3.5 text-right font-semibold">Teórico</th>
                  <th className="px-3 py-3.5 text-right font-semibold">Mov.</th>
                  <th className="px-3 py-3.5 text-right font-semibold">Ajustado</th>
                  <th className="px-3 py-3.5 text-right font-semibold">Contado</th>
                  <th className="px-3 py-3.5 text-right font-semibold">Dif.</th>
                  <th className="px-3 py-3.5 font-semibold">Estado</th>
                  {!readOnly ? <th className="px-4 py-3.5 text-right font-semibold">Acciones</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const status = RECON_STATUS[row.status];
                  const review = sessionReviews[row.sku];
                  return (
                    <tr
                      key={row.sku}
                      className="border-b border-line/70 text-[15px] hover:bg-surface-2/60"
                    >
                      <td className="max-w-[320px] px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-semibold text-ink">{row.name}</p>
                          {review?.verified ? (
                            <span
                              title="Verificado"
                              className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-success-soft px-1.5 py-0.5 text-[10px] font-bold text-success"
                            >
                              <CheckCircle2 className="h-3 w-3" /> OK
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate font-mono text-xs text-muted">
                          {row.sku}
                          {row.barcode ? ` · ${row.barcode}` : ''}
                          {row.provider ? ` · ${row.provider}` : ''}
                        </p>
                        {guideAllocBySku ? (
                          <p className="mt-0.5 truncate text-[11px] font-semibold text-brand-strong dark:text-brand">
                            {formatGuideAllocationHint(guideAllocBySku.get(row.sku)) || 'Sin guía'}
                          </p>
                        ) : null}
                        {review?.note ? (
                          <p className="mt-1 truncate text-xs italic text-brand-strong dark:text-brand">
                            Nota: {review.note}
                          </p>
                        ) : null}
                      </td>
                      <td className="tabular px-3 py-3.5 text-right text-muted">
                        {hasTheoretical ? formatNumber(row.expected) : '—'}
                      </td>
                      <td className="tabular px-3 py-3.5 text-right">
                        {row.movements === 0 ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <span
                            className={
                              row.movements < 0
                                ? 'font-semibold text-danger'
                                : 'font-semibold text-success'
                            }
                          >
                            {formatDelta(row.movements)}
                          </span>
                        )}
                      </td>
                      <td className="tabular px-3 py-3.5 text-right font-semibold text-ink">
                        {hasTheoretical ? formatNumber(row.effectiveExpected) : '—'}
                      </td>
                      <td className="tabular px-3 py-3.5 text-right text-base font-bold text-ink">
                        {formatNumber(row.counted)}
                      </td>
                      <td
                        className={cn(
                          'tabular px-3 py-3.5 text-right text-base font-bold',
                          !hasTheoretical
                            ? 'text-muted'
                            : row.diff === 0
                              ? 'text-success'
                              : row.diff < 0
                                ? 'text-danger'
                                : 'text-warning',
                        )}
                      >
                        {hasTheoretical ? formatDelta(row.diff) : '—'}
                      </td>
                      <td className="px-3 py-3.5">
                        <Badge tone={status.tone}>{status.label}</Badge>
                      </td>
                      {!readOnly ? (
                        <td className="px-4 py-3.5">
                          <div className="flex justify-end gap-1">
                            {row.status === 'hallazgo' ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={isSessionClosed || !hasCatalogProducts}
                                onClick={() => onLinkHallazgo(row)}
                                icon={<Link2 className="h-4 w-4" />}
                                title="Asociar este hallazgo a un producto del catálogo"
                              >
                                Vincular
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onOpenQuantity(row)}
                              icon={<Equal className="h-4 w-4" />}
                              title="Fijar cantidad contada"
                            >
                              Fijar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onOpenMovement(row)}
                              icon={<Repeat2 className="h-4 w-4" />}
                              title="Registrar movimiento de stock"
                            >
                              Mov.
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onOpenReview(row)}
                              icon={
                                <MessageSquareText
                                  className={cn(
                                    'h-4 w-4',
                                    (review?.verified || review?.note) && 'text-brand',
                                  )}
                                />
                              }
                              title="Marcar como verificado o agregar nota"
                            />
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-line lg:hidden">
            {visibleRows.map((row) => {
              const status = RECON_STATUS[row.status];
              const review = sessionReviews[row.sku];
              return (
                <div key={row.sku} className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-[13px] font-semibold text-ink">{row.name}</p>
                        {review?.verified ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                        ) : null}
                      </div>
                      <p className="truncate font-mono text-[10px] text-muted">
                        {row.sku}
                        {row.barcode ? ` · ${row.barcode}` : ''}
                        {row.provider ? ` · ${row.provider}` : ''}
                      </p>
                      {guideAllocBySku ? (
                        <p className="mt-0.5 truncate text-[10px] font-semibold text-brand-strong dark:text-brand">
                          {formatGuideAllocationHint(guideAllocBySku.get(row.sku)) || 'Sin guía'}
                        </p>
                      ) : null}
                      {review?.note ? (
                        <p className="mt-0.5 truncate text-[11px] italic text-brand-strong dark:text-brand">
                          Nota: {review.note}
                        </p>
                      ) : null}
                    </div>
                    <Badge tone={status.tone} className="shrink-0">
                      {status.label}
                    </Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                      <p className="text-[9px] uppercase text-muted">Teórico</p>
                      <p className="tabular text-xs font-bold text-ink">
                        {hasTheoretical ? formatNumber(row.effectiveExpected) : '—'}
                      </p>
                    </div>
                    <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                      <p className="text-[9px] uppercase text-muted">Mov.</p>
                      <p className="tabular text-xs font-bold text-ink">
                        {row.movements === 0 ? '—' : formatDelta(row.movements)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-surface-2 px-1.5 py-1 text-center">
                      <p className="text-[9px] uppercase text-muted">Contado</p>
                      <p className="tabular text-xs font-bold text-ink">
                        {formatNumber(row.counted)}
                      </p>
                    </div>
                    <div
                      className={cn(
                        'rounded-lg px-1.5 py-1 text-center',
                        !hasTheoretical
                          ? 'bg-surface-2'
                          : row.diff === 0
                            ? 'bg-success-soft'
                            : row.diff < 0
                              ? 'bg-danger-soft'
                              : 'bg-warning-soft',
                      )}
                    >
                      <p className="text-[9px] uppercase text-muted">Dif.</p>
                      <p
                        className={cn(
                          'tabular text-xs font-bold',
                          !hasTheoretical
                            ? 'text-muted'
                            : row.diff === 0
                              ? 'text-success'
                              : row.diff < 0
                                ? 'text-danger'
                                : 'text-warning',
                        )}
                      >
                        {hasTheoretical ? formatDelta(row.diff) : '—'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="truncate text-[10px] text-muted">
                      {row.events > 0
                        ? `${row.contributors.join(', ')} · ${formatDateTime(row.lastAt)}`
                        : 'Sin lecturas'}
                    </p>
                    {!readOnly ? (
                      <div className="flex shrink-0 gap-1">
                        {row.status === 'hallazgo' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isSessionClosed || !hasCatalogProducts}
                            onClick={() => onLinkHallazgo(row)}
                            icon={<Link2 className="h-3.5 w-3.5" />}
                          >
                            Vincular
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpenQuantity(row)}
                          icon={<Equal className="h-3.5 w-3.5" />}
                        >
                          Fijar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onOpenMovement(row)}
                          icon={<Repeat2 className="h-3.5 w-3.5" />}
                          aria-label="Movimiento"
                        >
                          Mov.
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onOpenReview(row)}
                          aria-label="Revisar o agregar nota"
                          icon={
                            <MessageSquareText
                              className={cn(
                                'h-3.5 w-3.5',
                                (review?.verified || review?.note) && 'text-brand',
                              )}
                            />
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col items-center justify-between gap-2 border-t border-line bg-surface-2/50 px-3 py-2.5 text-[11px] text-muted sm:flex-row lg:px-5 lg:py-3.5 lg:text-sm">
            <span>
              Mostrando {formatNumber(visibleRows.length)} de {formatNumber(filteredCount)} SKU
            </span>
            {visibleRows.length < filteredCount ? (
              <Button size="sm" variant="secondary" onClick={onLoadMore}>
                Cargar más
              </Button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-success">
                <CheckCircle2 className="h-3 w-3 lg:h-4 lg:w-4" /> Fin de la lista
              </span>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
