import { CheckCircle2 } from 'lucide-react';
import { SearchInput } from '../ui/SearchInput';
import type { GuideAllocationSummary } from '../../lib/thermalCountTicket';
import { formatNumber } from '../../lib/format';
import { cn } from '../../lib/cn';
import type { ReconStatus, ReconciliationRow } from '../../types';

export type ReconcileFilter = 'todos' | 'diferencias' | 'sin_contar' | ReconStatus;

interface ReconcileFiltersBarProps {
  multiGuideAlloc: {
    guides: GuideAllocationSummary[];
    unassignedRows: ReconciliationRow[];
  } | null;
  selectedGuideScope: 'all' | 'unassigned' | string;
  allCountedUnits: number;
  allExpectedUnits: number;
  filter: ReconcileFilter;
  totalRowsCount: number;
  differences: number;
  counts: Record<ReconStatus, number>;
  providers: string[];
  locations: string[];
  providerFilter: string;
  locationFilter: string;
  verifiedCount: number;
  onlyUnverified: boolean;
  query: string;
  onSelectGuideScope: (scope: 'all' | 'unassigned' | string) => void;
  onSelectFilter: (filter: ReconcileFilter) => void;
  onProviderChange: (provider: string) => void;
  onLocationChange: (location: string) => void;
  onToggleOnlyUnverified: () => void;
  onQueryChange: (value: string) => void;
}

export function ReconcileFiltersBar({
  multiGuideAlloc,
  selectedGuideScope,
  allCountedUnits,
  allExpectedUnits,
  filter,
  totalRowsCount,
  differences,
  counts,
  providers,
  locations,
  providerFilter,
  locationFilter,
  verifiedCount,
  onlyUnverified,
  query,
  onSelectGuideScope,
  onSelectFilter,
  onProviderChange,
  onLocationChange,
  onToggleOnlyUnverified,
  onQueryChange,
}: ReconcileFiltersBarProps) {
  return (
    <div className="space-y-2 lg:space-y-3">
      {multiGuideAlloc ? (
        <div className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 lg:gap-2">
          <button
            type="button"
            onClick={() => onSelectGuideScope('all')}
            className={cn(
              'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
              selectedGuideScope === 'all'
                ? 'border-brand/60 bg-brand-soft text-brand-strong dark:text-brand'
                : 'border-line bg-surface text-muted hover:text-ink',
            )}
          >
            Todas ({multiGuideAlloc.guides.length} guías)
            <span className="tabular text-[11px] opacity-80">
              {formatNumber(allCountedUnits)}/{formatNumber(allExpectedUnits)}
            </span>
          </button>
          {multiGuideAlloc.guides.map((g) => {
            const active = selectedGuideScope === g.guide.id;
            const label = g.guide.guideNumber
              ? `Guía ${g.guide.guideNumber}`
              : g.guide.baseDocument
                ? `Doc. ${g.guide.baseDocument}`
                : 'Guía';
            return (
              <button
                key={g.guide.id}
                type="button"
                onClick={() => onSelectGuideScope(g.guide.id)}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
                  active
                    ? 'border-brand/60 bg-brand-soft text-brand-strong dark:text-brand'
                    : 'border-line bg-surface text-muted hover:text-ink',
                )}
              >
                <span>{label}</span>
                <span
                  className={cn(
                    'tabular text-[11px]',
                    g.diffUnits === 0 && g.expectedUnits > 0
                      ? 'text-success'
                      : g.diffUnits > 0
                        ? 'text-warning'
                        : 'opacity-80',
                  )}
                >
                  {formatNumber(g.countedUnits)}/{formatNumber(g.expectedUnits)}
                </span>
              </button>
            );
          })}
          {multiGuideAlloc.unassignedRows.length > 0 ? (
            <button
              type="button"
              onClick={() => onSelectGuideScope('unassigned')}
              className={cn(
                'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition',
                selectedGuideScope === 'unassigned'
                  ? 'border-info/60 bg-info-soft text-info'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              Sin guía ({multiGuideAlloc.unassignedRows.length})
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 lg:gap-2">
        {(
          [
            { value: 'todos' as const, label: 'Todos', count: totalRowsCount },
            { value: 'diferencias' as const, label: 'Diferencias', count: differences },
            { value: 'sin_contar' as const, label: 'Pendientes', count: counts.pendiente },
            { value: 'faltante' as const, label: 'Faltantes', count: counts.faltante },
            { value: 'sobrante' as const, label: 'Sobrantes', count: counts.sobrante },
            { value: 'hallazgo' as const, label: 'Hallazgos', count: counts.hallazgo },
            { value: 'ok' as const, label: 'Cuadran', count: counts.ok },
          ] as const
        ).map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => onSelectFilter(chip.value)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              filter === chip.value
                ? 'border-brand bg-brand text-on-brand'
                : 'border-line bg-surface text-muted hover:text-ink',
            )}
          >
            {chip.label}
            <span
              className={cn(
                'tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold lg:px-2 lg:text-xs',
                filter === chip.value ? 'bg-white/20 text-white' : 'bg-surface-2 text-muted',
              )}
            >
              {chip.count}
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {providers.length > 1 ? (
            <select
              value={providerFilter}
              onChange={(event) => onProviderChange(event.target.value)}
              aria-label="Filtrar por proveedor"
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-brand dark:border-[#525260] lg:h-10 lg:text-sm"
            >
              <option value="">Todos los proveedores</option>
              {providers.map((provider) => (
                <option key={provider} value={provider}>
                  {provider}
                </option>
              ))}
            </select>
          ) : null}
          {locations.length > 1 ? (
            <select
              value={locationFilter}
              onChange={(event) => onLocationChange(event.target.value)}
              aria-label="Filtrar por ubicación"
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-brand dark:border-[#525260] lg:h-10 lg:text-sm"
            >
              <option value="">Todas las ubicaciones</option>
              {locations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          ) : null}
          {verifiedCount > 0 ? (
            <button
              type="button"
              onClick={onToggleOnlyUnverified}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition lg:h-10 lg:text-sm',
                onlyUnverified
                  ? 'border-brand bg-brand-soft text-brand-strong dark:text-brand'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Solo sin verificar
            </button>
          ) : null}
        </div>
        <SearchInput
          value={query}
          onChange={onQueryChange}
          placeholder="Buscar SKU, producto, proveedor…"
          className="sm:max-w-xs lg:max-w-sm"
        />
      </div>
    </div>
  );
}
