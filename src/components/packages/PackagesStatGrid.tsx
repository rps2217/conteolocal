import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronRight,
  PackageCheck,
  RefreshCw,
} from 'lucide-react';
import { StatCard } from '../ui/StatCard';
import type { ShipmentStatusFilter } from '../ShipmentGroupBoard';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { formatContainerShort, resolvePackageParts } from '../../lib/packages';
import type { AutoPipelineStatus, PackageScan } from '../../types';

interface PackagesStatGridProps {
  activeTotalLabel: string;
  filteredCount: number;
  liveTotalCount: number;
  todayCount: number;
  availableDatesCount: number;
  dateFilter: string;
  today: string;
  lastScanned: PackageScan | null;
  incompleteCount: number;
  totalMissingPackages: number;
  completeCount: number;
  shipmentSummariesCount: number;
  viewMode: 'grouped' | 'list';
  statusFilter: ShipmentStatusFilter;
  autoPipelineStatus: AutoPipelineStatus;
  preloadedGuideCount: number;
  gmailBridgeEnabled: boolean;
  onOpenLastScanned: () => void;
  onJumpToStatus: (target: ShipmentStatusFilter) => void;
  onGoToSessions: () => void;
  onForceRunAutoPipeline: () => void;
}

export function PackagesStatGrid({
  activeTotalLabel,
  filteredCount,
  liveTotalCount,
  todayCount,
  availableDatesCount,
  dateFilter,
  today,
  lastScanned,
  incompleteCount,
  totalMissingPackages,
  completeCount,
  shipmentSummariesCount,
  viewMode,
  statusFilter,
  autoPipelineStatus,
  preloadedGuideCount,
  gmailBridgeEnabled,
  onOpenLastScanned,
  onJumpToStatus,
  onGoToSessions,
  onForceRunAutoPipeline,
}: PackagesStatGridProps) {
  const isActive =
    autoPipelineStatus.phase === 'waiting' ||
    autoPipelineStatus.phase === 'manifests' ||
    autoPipelineStatus.phase === 'dispatches' ||
    autoPipelineStatus.phase === 'guides';
  const hasWarning =
    autoPipelineStatus.phase === 'error' || Boolean(autoPipelineStatus.needsBridgeUpgrade);
  const showBar = isActive || hasWarning || preloadedGuideCount > 0;

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <StatCard
          compact
          label={activeTotalLabel}
          value={formatNumber(filteredCount)}
          hint={
            dateFilter === today
              ? `${today} · ${liveTotalCount} total histórico`
              : dateFilter === 'all'
                ? `${availableDatesCount} día${availableDatesCount === 1 ? '' : 's'} con registros`
                : `${formatNumber(todayCount)} bulto${todayCount === 1 ? '' : 's'} hoy`
          }
          icon={<PackageCheck className="h-4 w-4" />}
          tone="brand"
        />
        {lastScanned ? (
          <button
            type="button"
            onClick={onOpenLastScanned}
            aria-label="Ver detalle y deshacer última lectura"
            className="group w-full text-left transition active:scale-[0.98]"
          >
            <StatCard
              compact
              label="Última lectura"
              value={lastScanned.timeLabel}
              hint={
                <span className="inline-flex max-w-full items-center gap-0.5 text-brand-strong dark:text-brand">
                  <span className="truncate">
                    {(() => {
                      const parts = resolvePackageParts(lastScanned);
                      if (parts.shipment && parts.packageNumber) {
                        return `Envío ${parts.shipment} · #${parts.packageNumber}`;
                      }
                      if (parts.containerCode) {
                        return `Cont. ${formatContainerShort(parts.containerCode)}`;
                      }
                      if (parts.orderNumber) {
                        return `Orden ${parts.orderNumber}`;
                      }
                      return 'Ver detalle';
                    })()}
                  </span>
                  <ChevronRight className="h-3 w-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </span>
              }
              icon={<Calendar className="h-4 w-4" />}
              tone="neutral"
              className="h-full transition group-hover:border-brand/45"
            />
          </button>
        ) : (
          <StatCard
            compact
            label="Última lectura"
            value="—"
            hint="Sin lecturas aún"
            icon={<Calendar className="h-4 w-4" />}
            tone="neutral"
          />
        )}
        <button
          type="button"
          onClick={() => onJumpToStatus('incomplete')}
          aria-pressed={viewMode === 'grouped' && statusFilter === 'incomplete'}
          className="w-full text-left transition active:scale-[0.98]"
        >
          <StatCard
            compact
            label="Incompletos"
            value={formatNumber(incompleteCount)}
            hint={
              incompleteCount > 0
                ? `${formatNumber(totalMissingPackages)} bulto${totalMissingPackages === 1 ? '' : 's'} faltante${totalMissingPackages === 1 ? '' : 's'}`
                : 'Sin faltantes'
            }
            icon={<AlertTriangle className="h-4 w-4" />}
            tone={incompleteCount > 0 ? 'warning' : 'neutral'}
            className={cn(
              'h-full transition',
              incompleteCount > 0 &&
                'border-warning/45 bg-warning-soft/55 dark:bg-warning-soft/35',
              viewMode === 'grouped' &&
                statusFilter === 'incomplete' &&
                'ring-2 ring-warning/60',
            )}
          />
        </button>
        <button
          type="button"
          onClick={() => onJumpToStatus('complete')}
          aria-pressed={viewMode === 'grouped' && statusFilter === 'complete'}
          className="w-full text-left transition active:scale-[0.98]"
        >
          <StatCard
            compact
            label="Completos"
            value={formatNumber(completeCount)}
            hint={
              shipmentSummariesCount > 0
                ? `de ${formatNumber(shipmentSummariesCount)} envíos`
                : 'Sin envíos aún'
            }
            icon={<CheckCircle2 className="h-4 w-4" />}
            tone={completeCount > 0 ? 'success' : 'neutral'}
            className={cn(
              'h-full transition',
              completeCount > 0 &&
                'border-success/40 bg-success-soft/45 dark:bg-success-soft/30',
              viewMode === 'grouped' &&
                statusFilter === 'complete' &&
                'ring-2 ring-success/55',
            )}
          />
        </button>
      </div>

      {/* Estado discreto del flujo automático en segundo plano */}
      {showBar ? (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
            isActive
              ? 'border-info/30 bg-info-soft/70 text-info'
              : hasWarning
                ? 'border-warning/35 bg-warning-soft/70 text-warning'
                : 'border-success/30 bg-success-soft/60 text-success',
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isActive ? (
              <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : hasWarning ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate font-semibold">
              {isActive
                ? autoPipelineStatus.message
                : hasWarning
                  ? autoPipelineStatus.message ||
                    'Actualiza GmailBridge.gs (v1.3.0) para precargar guías.'
                  : `${formatNumber(preloadedGuideCount)} ${preloadedGuideCount === 1 ? 'guía lista' : 'guías listas'} para Conteos`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!isActive && preloadedGuideCount > 0 ? (
              <button
                type="button"
                onClick={onGoToSessions}
                className="rounded-lg px-2 py-1 font-bold underline-offset-2 transition hover:underline"
              >
                Ir a Conteos
              </button>
            ) : null}
            {gmailBridgeEnabled && !isActive ? (
              <button
                type="button"
                onClick={onForceRunAutoPipeline}
                title="Revisar manifiestos, facturas y guías ahora"
                aria-label="Revisar manifiestos, facturas y guías ahora"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-current/25 bg-surface/60 transition hover:bg-surface"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
