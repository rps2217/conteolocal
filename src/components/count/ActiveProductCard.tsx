import { CalendarClock, CheckCircle2, Minus, Plus, ScanLine, Trash2 } from 'lucide-react';
import { SwipeToDelete } from '../ui/SwipeToDelete';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { SessionSkuExpiry } from '../../types';

export interface ActiveCountRow {
  sku: string;
  name: string;
  barcode: string;
  unit?: string;
  qty: number;
  expected?: number;
  location?: string;
  lastAt: number;
}

interface ActiveProductCardProps {
  activeRow: ActiveCountRow | null;
  blind: boolean;
  openSwipe: boolean;
  guideHint?: string | null;
  expiryEntry?: SessionSkuExpiry;
  expiryCaptureEnabled?: boolean;
  onEditExpiry?: (row: ActiveCountRow) => void;
  onOpenSwipeChange: (open: boolean) => void;
  onRemove: (row: ActiveCountRow) => void;
  onDecrement: (row: ActiveCountRow) => void;
  onIncrement: (row: ActiveCountRow) => void;
  onEditQuantity: (row: ActiveCountRow) => void;
  onMatchTheoretical?: (row: ActiveCountRow) => void;
}

export function ActiveProductCard({
  activeRow,
  blind,
  openSwipe,
  guideHint,
  expiryEntry,
  expiryCaptureEnabled,
  onEditExpiry,
  onOpenSwipeChange,
  onRemove,
  onDecrement,
  onIncrement,
  onEditQuantity,
  onMatchTheoretical,
}: ActiveProductCardProps) {
  if (!activeRow) {
    return (
      <div className="rounded-2xl border border-dashed border-line bg-surface px-4 py-5 text-center lg:px-6 lg:py-8">
        <ScanLine className="mx-auto h-7 w-7 text-brand lg:h-10 lg:w-10" />
        <h3 className="mt-1.5 text-sm font-bold text-ink lg:mt-3 lg:text-lg">
          Listo para el primer escaneo
        </h3>
        <p className="mt-1 text-[11px] leading-relaxed text-muted lg:mt-2 lg:text-base">
          Apunta con la cámara, dispara la pistola láser o toca{' '}
          <strong className="text-ink">Buscar</strong> para elegir un producto.
        </p>
      </div>
    );
  }

  const hasExpected = !blind && activeRow.expected !== undefined;
  const isMatched = Boolean(
    hasExpected && (activeRow.expected ?? 0) > 0 && activeRow.qty === activeRow.expected,
  );
  const isOver = Boolean(hasExpected && activeRow.qty > (activeRow.expected ?? 0));
  const canMatchTheoretical = Boolean(
    hasExpected &&
      (activeRow.expected ?? 0) > 0 &&
      activeRow.qty < (activeRow.expected ?? 0),
  );

  return (
    <SwipeToDelete
      open={openSwipe}
      onOpenChange={onOpenSwipeChange}
      onDelete={() => onRemove(activeRow)}
      className={cn(
        'rounded-2xl border-2 shadow-[var(--shadow-card)] transition-colors',
        isMatched
          ? 'border-success/75'
          : isOver
            ? 'border-warning/75'
            : 'border-brand/30',
      )}
    >
      <div
        className={cn(
          'p-3.5 transition-colors lg:p-5',
          isMatched
            ? 'bg-success-soft/85 dark:bg-success-soft/80'
            : isOver
              ? 'bg-warning-soft/85 dark:bg-warning-soft/80'
              : '',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-sm font-bold tracking-tight text-ink sm:text-base lg:text-xl">
            {activeRow.barcode || activeRow.sku}
          </span>
          <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">
            {!blind && activeRow.expected !== undefined ? (
              <span
                className={cn(
                  'tabular rounded-xl px-2.5 py-1 text-sm font-bold sm:text-base lg:px-3.5 lg:py-1.5 lg:text-lg',
                  isMatched
                    ? 'bg-success-soft text-success'
                    : isOver
                      ? 'bg-warning-soft text-warning'
                      : 'bg-surface-2 text-muted',
                )}
              >
                Teórico: {formatNumber(activeRow.expected)}
                {isMatched
                  ? ' · Cuadra'
                  : isOver
                    ? ` (+${formatNumber(activeRow.qty - activeRow.expected)})`
                    : ''}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => onRemove(activeRow)}
              aria-label={`Quitar ${activeRow.name} del conteo`}
              title="Quitar del conteo (dejar en 0)"
              className="hidden h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger sm:flex lg:h-9 lg:w-9"
            >
              <Trash2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            </button>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-3 lg:mt-2.5 lg:gap-5">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-[13px] font-bold uppercase leading-snug text-ink sm:text-sm lg:text-lg">
              {activeRow.name}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-muted lg:mt-1 lg:text-sm">
              SKU {activeRow.sku}
              {activeRow.location ? ` · ${activeRow.location}` : ''}
              {activeRow.unit ? ` · ${activeRow.unit}` : ''}
            </p>
            {guideHint ? (
              <p className="mt-0.5 truncate text-[11px] font-semibold text-brand-strong dark:text-brand lg:text-xs">
                {guideHint}
              </p>
            ) : null}
            {onEditExpiry && (expiryCaptureEnabled || expiryEntry) ? (
              <button
                type="button"
                onClick={() => onEditExpiry(activeRow)}
                className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink/80 transition hover:text-brand lg:text-xs"
              >
                <CalendarClock
                  className={cn(
                    'h-3.5 w-3.5 shrink-0',
                    expiryEntry?.skipped
                      ? 'text-muted'
                      : expiryEntry?.mm
                        ? expiryEntry.syncStatus === 'error'
                          ? 'text-danger'
                          : 'text-brand'
                        : 'text-muted',
                  )}
                />
                {expiryEntry?.skipped ? (
                  <span className="text-muted">Vence lejos · omitido (tocar para editar)</span>
                ) : expiryEntry?.mm && expiryEntry?.yyyy ? (
                  <span>
                    Venc. {expiryEntry.mm}/{expiryEntry.yyyy}
                    {expiryEntry.syncStatus === 'synced'
                      ? ' · enviado'
                      : expiryEntry.syncStatus === 'error'
                        ? ' · reintentar'
                        : ' · pendiente'}
                  </span>
                ) : (
                  <span className="text-brand-strong dark:text-brand">
                    Agregar fecha de vencimiento
                  </span>
                )}
              </button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 lg:gap-2.5">
            <button
              type="button"
              onClick={() => onDecrement(activeRow)}
              disabled={activeRow.qty <= 0}
              aria-label={`Restar una unidad a ${activeRow.name}`}
              className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-line bg-surface-2 text-ink transition active:scale-95 disabled:opacity-35 hover:border-danger/50 hover:text-danger lg:h-13 lg:w-13"
            >
              <Minus className="h-5 w-5 lg:h-6 lg:w-6" />
            </button>

            <button
              type="button"
              onClick={() => onEditQuantity(activeRow)}
              aria-label={`Editar cantidad de ${activeRow.name}`}
              className={cn(
                'tabular flex h-11 min-w-[3.25rem] items-center justify-center rounded-xl border-b-2 px-2.5 text-xl font-black transition active:scale-95 lg:h-13 lg:min-w-[4.5rem] lg:px-4 lg:text-3xl',
                isMatched
                  ? 'border-success bg-success-soft text-success'
                  : isOver
                    ? 'border-warning bg-warning-soft text-warning'
                    : 'border-brand bg-brand-soft/40 text-ink',
              )}
            >
              {formatNumber(activeRow.qty)}
            </button>

            <button
              type="button"
              onClick={() => onIncrement(activeRow)}
              aria-label={`Sumar una unidad a ${activeRow.name}`}
              className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-brand bg-brand text-on-brand shadow-xs transition active:scale-95 hover:bg-brand-strong lg:h-13 lg:w-13"
            >
              <Plus className="h-5 w-5 lg:h-6 lg:w-6" />
            </button>
          </div>
        </div>

        {canMatchTheoretical && onMatchTheoretical ? (
          <button
            type="button"
            onClick={() => onMatchTheoretical(activeRow)}
            aria-label={`Completar al total teórico de ${formatNumber(activeRow.expected ?? 0)} unidades`}
            className="mt-2.5 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-brand/40 bg-brand-soft/70 px-3.5 py-2 text-left font-bold text-ink transition active:scale-[0.98] hover:border-brand hover:bg-brand-soft dark:border-brand/50 dark:bg-brand-soft/40 lg:mt-3 lg:min-h-12 lg:px-4"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-strong dark:text-brand" />
              <span className="text-xs sm:text-sm">Completar teórico</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-xs sm:text-sm">
              <span className="text-muted line-through">{formatNumber(activeRow.qty)}</span>
              <span className="text-muted">→</span>
              <span className="rounded-lg border border-line bg-surface px-2 py-0.5 font-black text-brand-strong shadow-2xs dark:text-brand">
                {formatNumber(activeRow.expected ?? 0)} {activeRow.unit ?? 'un'}
              </span>
              <span className="font-sans text-[11px] font-semibold text-brand">
                (+{formatNumber((activeRow.expected ?? 0) - activeRow.qty)})
              </span>
            </div>
          </button>
        ) : null}
      </div>
    </SwipeToDelete>
  );
}
