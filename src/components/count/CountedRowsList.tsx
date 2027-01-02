import { useState } from 'react';
import { CalendarClock, Check, ChevronDown, Minus, Plus, Trash2 } from 'lucide-react';
import { SwipeToDelete } from '../ui/SwipeToDelete';
import type { ActiveCountRow } from './ActiveProductCard';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { SessionSkuExpiry } from '../../types';

const RECENT_PAGE_SIZE = 50;
const PENDING_PAGE_SIZE = 60;

export interface PendingExpectedRow {
  sku: string;
  name: string;
  barcode: string;
  unit?: string;
  expected: number;
}

interface CountedRowsListProps {
  otherRows: ActiveCountRow[];
  pendingExpectedRows: PendingExpectedRow[];
  blind: boolean;
  openSwipeSku: string | null;
  pendingOpen: boolean;
  hasMultiGuide: boolean;
  guideHintForSku: (sku: string) => string;
  expiryBySku?: Record<string, SessionSkuExpiry>;
  expiryCaptureEnabled?: boolean;
  onEditRowExpiry?: (row: ActiveCountRow) => void;
  onOpenSwipeSkuChange: (sku: string | null) => void;
  onSelectActiveSku: (sku: string) => void;
  onGoToReconcile: () => void;
  onRemoveRow: (row: ActiveCountRow) => void;
  onDecrementRow: (row: ActiveCountRow) => void;
  onIncrementRow: (row: ActiveCountRow) => void;
  onEditRowQuantity: (row: ActiveCountRow) => void;
  onMatchTheoreticalRow?: (row: ActiveCountRow) => void;
  onTogglePendingOpen: () => void;
  onStartPendingRow: (row: PendingExpectedRow) => void;
  onMatchPendingTheoreticalRow?: (row: PendingExpectedRow) => void;
}

export function CountedRowsList({
  otherRows,
  pendingExpectedRows,
  blind,
  openSwipeSku,
  pendingOpen,
  hasMultiGuide,
  guideHintForSku,
  expiryBySku,
  expiryCaptureEnabled,
  onEditRowExpiry,
  onOpenSwipeSkuChange,
  onSelectActiveSku,
  onGoToReconcile,
  onRemoveRow,
  onDecrementRow,
  onIncrementRow,
  onEditRowQuantity,
  onMatchTheoreticalRow,
  onTogglePendingOpen,
  onStartPendingRow,
  onMatchPendingTheoreticalRow,
}: CountedRowsListProps) {
  const [recentLimit, setRecentLimit] = useState(RECENT_PAGE_SIZE);
  const [pendingLimit, setPendingLimit] = useState(PENDING_PAGE_SIZE);

  const visibleOtherRows =
    otherRows.length > recentLimit ? otherRows.slice(0, recentLimit) : otherRows;
  const remainingOther = otherRows.length - visibleOtherRows.length;

  const visiblePendingRows =
    pendingExpectedRows.length > pendingLimit
      ? pendingExpectedRows.slice(0, pendingLimit)
      : pendingExpectedRows;
  const remainingPending = pendingExpectedRows.length - visiblePendingRows.length;

  return (
    <>
      {/* Lista de productos recientes (del más reciente al más antiguo) */}
      {otherRows.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2 lg:px-5 lg:py-3">
            <span className="text-[11px] font-bold uppercase tracking-wide text-muted lg:text-xs">
              Contados anteriormente ({formatNumber(otherRows.length)}) · desliza →
            </span>
            <button
              type="button"
              onClick={onGoToReconcile}
              className="text-[11px] font-semibold text-brand hover:underline lg:text-sm"
            >
              Ver cuadratura
            </button>
          </div>
          <ul className="thin-scrollbar max-h-[260px] divide-y divide-line overflow-y-auto lg:max-h-[380px]">
            {visibleOtherRows.map((row) => {
              const hasExpected = !blind && row.expected !== undefined;
              const isMatched = Boolean(
                hasExpected && (row.expected ?? 0) > 0 && row.qty === row.expected,
              );
              const isOver = Boolean(hasExpected && row.qty > (row.expected ?? 0));
              const canMatch = Boolean(
                hasExpected && (row.expected ?? 0) > 0 && row.qty < (row.expected ?? 0),
              );

              return (
                <li key={row.sku}>
                  <SwipeToDelete
                    open={openSwipeSku === row.sku}
                    onOpenChange={(isOpen) => onOpenSwipeSkuChange(isOpen ? row.sku : null)}
                    onDelete={() => onRemoveRow(row)}
                  >
                    <div
                      className={cn(
                        'flex items-center gap-2 border-l-4 px-3 py-2 transition-colors lg:gap-3 lg:px-5 lg:py-3',
                        isMatched
                          ? 'border-l-success bg-success-soft/80 dark:bg-success-soft/75'
                          : isOver
                            ? 'border-l-warning bg-warning-soft/85 dark:bg-warning-soft/80'
                            : 'border-l-transparent',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectActiveSku(row.sku)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate font-mono text-[11px] font-bold text-ink lg:text-sm">
                          {row.barcode || row.sku}
                          {!blind && row.expected !== undefined ? (
                            <span
                              className={cn(
                                'ml-2 font-sans text-xs font-semibold lg:text-base',
                                isMatched
                                  ? 'text-success'
                                  : isOver
                                    ? 'text-warning'
                                    : 'text-muted',
                              )}
                            >
                              · Teórico {formatNumber(row.expected)}
                              {isOver ? ` (+${formatNumber(row.qty - row.expected)})` : ''}
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-[11px] uppercase text-muted lg:text-sm">
                          {row.name}
                        </p>
                        {hasMultiGuide && !blind ? (
                          <p className="mt-0.5 truncate text-[10px] font-semibold text-brand-strong dark:text-brand lg:text-xs">
                            {guideHintForSku(row.sku)}
                          </p>
                        ) : null}
                      </button>
                      {onEditRowExpiry && (expiryCaptureEnabled || expiryBySku?.[row.sku]) ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onEditRowExpiry(row);
                          }}
                          title="Editar vencimiento"
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[11px] font-semibold text-muted transition hover:bg-surface-2 hover:text-ink lg:h-9 lg:text-xs"
                        >
                          <CalendarClock className="h-3.5 w-3.5 text-brand" />
                          <span className="tabular">
                            {expiryBySku?.[row.sku]?.skipped
                              ? 'Omit.'
                              : expiryBySku?.[row.sku]?.mm && expiryBySku?.[row.sku]?.yyyy
                                ? `${expiryBySku[row.sku].mm}/${expiryBySku[row.sku].yyyy}`
                                : 'Venc.'}
                          </span>
                        </button>
                      ) : null}
                      <div className="flex shrink-0 items-center gap-1 lg:gap-1.5">
                        {canMatch && onMatchTheoreticalRow ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onMatchTheoreticalRow(row);
                            }}
                            title={`Completar al teórico (${formatNumber(row.expected ?? 0)})`}
                            aria-label={`Completar ${row.name} al teórico (${formatNumber(row.expected ?? 0)})`}
                            className="tabular inline-flex h-8 items-center gap-1 rounded-lg border border-brand/40 bg-brand-soft/80 px-2 text-[11px] font-bold text-brand-strong transition active:scale-95 hover:border-brand hover:bg-brand-soft dark:text-brand lg:h-10 lg:px-2.5 lg:text-xs"
                          >
                            <Check className="h-3 w-3 shrink-0" />
                            <span>={formatNumber(row.expected ?? 0)}</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onDecrementRow(row)}
                          disabled={row.qty <= 0}
                          aria-label={`Restar una unidad a ${row.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink disabled:opacity-35 lg:h-10 lg:w-10"
                        >
                          <Minus className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditRowQuantity(row)}
                          className={cn(
                            'tabular flex h-8 min-w-[2.5rem] items-center justify-center rounded-lg border px-1.5 text-sm font-bold lg:h-10 lg:min-w-[3.25rem] lg:px-2.5 lg:text-lg',
                            isMatched
                              ? 'border-success/55 bg-success-soft text-success'
                              : isOver
                                ? 'border-warning/55 bg-warning-soft text-warning'
                                : 'border-line bg-surface text-ink',
                          )}
                          aria-label={`Editar cantidad de ${row.name}`}
                        >
                          {formatNumber(row.qty)}
                        </button>
                        <button
                          type="button"
                          onClick={() => onIncrementRow(row)}
                          aria-label={`Sumar una unidad a ${row.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-brand/30 bg-brand-soft text-brand-strong dark:text-brand lg:h-10 lg:w-10"
                        >
                          <Plus className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRow(row)}
                          aria-label={`Quitar ${row.name} del conteo`}
                          title="Quitar del conteo"
                          className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger sm:flex lg:h-10 lg:w-10"
                        >
                          <Trash2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                        </button>
                      </div>
                    </div>
                  </SwipeToDelete>
                </li>
              );
            })}
            {remainingOther > 0 ? (
              <li className="bg-surface-2/40 px-3.5 py-2 text-center">
                <button
                  type="button"
                  onClick={() => setRecentLimit((prev) => prev + RECENT_PAGE_SIZE)}
                  className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-brand hover:underline"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                  Mostrar {formatNumber(Math.min(RECENT_PAGE_SIZE, remainingOther))} más (quedan{' '}
                  {formatNumber(remainingOther)})
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {/* Productos esperados aún en 0 (ej. guía de transferencia) */}
      {pendingExpectedRows.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <button
            type="button"
            onClick={onTogglePendingOpen}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface-2/60 lg:px-5 lg:py-3"
          >
            <span className="text-[11px] font-bold uppercase tracking-wide text-muted lg:text-xs">
              Por contar ({formatNumber(pendingExpectedRows.length)})
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand lg:text-sm">
              {pendingOpen ? 'Ocultar' : 'Ver lista'}
              <ChevronDown
                className={cn('h-3.5 w-3.5 transition-transform', pendingOpen && 'rotate-180')}
              />
            </span>
          </button>
          {pendingOpen ? (
            <ul className="thin-scrollbar max-h-[240px] divide-y divide-line overflow-y-auto border-t border-line lg:max-h-[320px]">
              {visiblePendingRows.map((row) => (
                <li key={row.sku}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 lg:gap-3 lg:px-5 lg:py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-[11px] font-bold text-ink lg:text-sm">
                        {row.barcode || row.sku}
                        <span className="tabular ml-2 font-sans text-xs font-semibold text-brand-strong dark:text-brand lg:text-sm">
                          · Esperado {formatNumber(row.expected)}
                        </span>
                      </p>
                      <p className="truncate text-[11px] uppercase text-muted lg:text-sm">
                        {row.name}
                      </p>
                      {hasMultiGuide && !blind ? (
                        <p className="mt-0.5 truncate text-[10px] font-semibold text-muted lg:text-xs">
                          {guideHintForSku(row.sku)}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {onMatchPendingTheoreticalRow ? (
                        <button
                          type="button"
                          onClick={() => onMatchPendingTheoreticalRow(row)}
                          title={`Completar al teórico (${formatNumber(row.expected)})`}
                          aria-label={`Completar ${row.name} con ${formatNumber(row.expected)} unidades esperadas`}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-brand/40 bg-brand-soft px-2.5 text-xs font-bold text-brand-strong transition active:scale-95 hover:border-brand hover:bg-brand-strong hover:text-on-brand dark:text-brand dark:hover:text-on-brand lg:h-9 lg:px-3"
                        >
                          <Check className="h-3.5 w-3.5 shrink-0" />
                          <span>={formatNumber(row.expected)}</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => onStartPendingRow(row)}
                        className="inline-flex h-8 shrink-0 items-center rounded-lg border border-line bg-surface-2 px-2.5 text-xs font-semibold text-ink transition hover:border-brand/45 hover:text-brand-strong dark:hover:text-brand lg:h-9 lg:px-3"
                      >
                        Contar
                      </button>
                    </div>
                  </div>
                </li>
              ))}
              {remainingPending > 0 ? (
                <li className="bg-surface-2/40 px-3.5 py-2 text-center">
                  <button
                    type="button"
                    onClick={() => setPendingLimit((prev) => prev + PENDING_PAGE_SIZE)}
                    className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-brand hover:underline"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                    Mostrar {formatNumber(Math.min(PENDING_PAGE_SIZE, remainingPending))} más (quedan{' '}
                    {formatNumber(remainingPending)})
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
