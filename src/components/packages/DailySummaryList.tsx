import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';

export interface DailyPackageSummary {
  dateLabel: string;
  dayLabel: string;
  count: number;
}

interface DailySummaryListProps {
  dailySummary: DailyPackageSummary[];
  dateFilter: string;
  today: string;
  summaryExpanded: boolean;
  canDeleteBatch: boolean;
  variant: 'desktop' | 'mobile';
  onToggleExpanded: () => void;
  onSelectDate: (dateLabel: string) => void;
  onRemoveDayBatch: (entry: DailyPackageSummary) => void;
}

export function DailySummaryList({
  dailySummary,
  dateFilter,
  today,
  summaryExpanded,
  canDeleteBatch,
  variant,
  onToggleExpanded,
  onSelectDate,
  onRemoveDayBatch,
}: DailySummaryListProps) {
  if (dailySummary.length === 0) return null;
  const isMobile = variant === 'mobile';
  const rows = summaryExpanded ? dailySummary : dailySummary.slice(0, 4);

  return (
    <div>
      <div
        className={cn(
          'flex items-center justify-between px-4',
          isMobile ? 'bg-surface-2/40 py-2' : 'border-b border-line py-2.5',
        )}
      >
        <span
          className={cn(
            'font-semibold text-muted',
            isMobile ? 'text-[11px]' : 'text-xs',
          )}
        >
          Totales por día
        </span>
        <div className="flex items-center gap-3">
          {dateFilter !== 'all' ? (
            <button
              type="button"
              onClick={() => onSelectDate('all')}
              className="text-xs font-semibold text-brand hover:underline"
            >
              Ver todos
            </button>
          ) : null}
          {dailySummary.length > 4 ? (
            <button
              type="button"
              onClick={onToggleExpanded}
              className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink"
            >
              <span>{summaryExpanded ? 'Menos' : `Ver ${dailySummary.length}`}</span>
              {summaryExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}
        </div>
      </div>
      <div className="divide-y divide-line">
        {rows.map((entry) => {
          const selected = dateFilter === entry.dateLabel;
          return (
            <div
              key={entry.dateLabel}
              className={cn(
                'flex items-center justify-between gap-2 pl-4 transition',
                isMobile
                  ? 'min-h-[44px] py-1.5 pr-2.5 text-sm'
                  : 'min-h-[40px] py-1 pr-2 text-xs',
                selected
                  ? 'bg-brand-soft/65 font-semibold text-brand-strong dark:text-brand'
                  : 'text-ink hover:bg-surface-2/60',
              )}
            >
              <button
                type="button"
                onClick={() => onSelectDate(entry.dateLabel)}
                className={cn(
                  'flex min-w-0 flex-1 items-center justify-between py-1 text-left',
                  isMobile ? 'gap-3' : 'gap-2',
                )}
              >
                <span className="truncate">
                  {entry.dateLabel === today ? 'Hoy · ' : ''}
                  {entry.dayLabel} · <span className="tabular text-muted">{entry.dateLabel}</span>
                </span>
                <span className="tabular shrink-0 font-bold">
                  {formatNumber(entry.count)}
                  {isMobile ? ` ${entry.count === 1 ? 'bulto' : 'bultos'}` : ''}
                </span>
              </button>
              {canDeleteBatch ? (
                <button
                  type="button"
                  onClick={() => onRemoveDayBatch(entry)}
                  aria-label={`Eliminar bultos del ${entry.dateLabel}`}
                  title="Eliminar todas las lecturas de este día"
                  className={cn(
                    'flex shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger',
                    isMobile ? 'min-h-[40px] min-w-[40px]' : 'h-7 w-7',
                  )}
                >
                  <Trash2 className={isMobile ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
