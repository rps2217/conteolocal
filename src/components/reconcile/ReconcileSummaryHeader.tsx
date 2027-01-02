import {
  Archive,
  CheckCircle2,
  FileSpreadsheet,
  ListFilter,
  Lock,
  Printer,
  RefreshCw,
  RotateCcw,
  Scale,
  TriangleAlert,
  Download,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatCard } from '../ui/StatCard';
import { Progress } from '../ui/Progress';
import { formatDelta } from '../../lib/aggregation';
import { formatNumber, percent } from '../../lib/format';
import { cn } from '../../lib/cn';
import type { CountSession } from '../../types';

export interface ReconcileSummaryMetrics {
  countedUnits: number;
  expectedUnits: number;
  diffUnits: number;
  expectedSkus: number;
  countedSkus: number;
  ok: number;
  faltante: number;
  sobrante: number;
  pendiente: number;
  hallazgo: number;
  coverage: number;
}

interface ReconcileSummaryHeaderProps {
  session: CountSession;
  summary: ReconcileSummaryMetrics;
  differences: number;
  recountableCount: number;
  readOnly: boolean;
  canClose: boolean;
  canManageSheets: boolean;
  isDemoOrNoApi: boolean;
  exportingXlsx: boolean;
  recounting: boolean;
  archiving: boolean;
  onExportExcel: () => void;
  onExportCsv: () => void;
  onOpenTicket: () => void;
  onPrintA4: () => void;
  onCreateRecount: () => void;
  onCloseSession: () => void;
  onReopenSession: () => void;
  onArchive: () => void;
}

export function ReconcileSummaryHeader({
  session,
  summary,
  differences,
  recountableCount,
  readOnly,
  canClose,
  canManageSheets,
  isDemoOrNoApi,
  exportingXlsx,
  recounting,
  archiving,
  onExportExcel,
  onExportCsv,
  onOpenTicket,
  onPrintA4,
  onCreateRecount,
  onCloseSession,
  onReopenSession,
  onArchive,
}: ReconcileSummaryHeaderProps) {
  return (
    <>
      {/* Resumen compacto de 1 fila en móvil */}
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-line bg-surface p-2 sm:hidden">
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Contado</p>
          <p className="tabular mt-0.5 truncate text-sm font-black text-ink">
            {formatNumber(summary.countedUnits)}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Teórico</p>
          <p className="tabular mt-0.5 truncate text-sm font-black text-ink">
            {session.hasTheoretical ? formatNumber(summary.expectedUnits) : '—'}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Dif.</p>
          <p
            className={cn(
              'tabular mt-0.5 truncate text-sm font-black',
              !session.hasTheoretical
                ? 'text-muted'
                : summary.diffUnits === 0
                  ? 'text-success'
                  : summary.diffUnits < 0
                    ? 'text-danger'
                    : 'text-warning',
            )}
          >
            {session.hasTheoretical ? formatDelta(summary.diffUnits) : '—'}
          </p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 px-2 py-1.5 text-center">
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Cob.</p>
          <p
            className={cn(
              'tabular mt-0.5 truncate text-sm font-black',
              summary.coverage >= 0.95 ? 'text-success' : 'text-brand-strong dark:text-brand',
            )}
          >
            {session.hasTheoretical ? percent(summary.coverage) : '—'}
          </p>
        </div>
      </div>

      {/* Tarjetas completas en tablet / escritorio */}
      <div className="hidden grid-cols-2 gap-2.5 sm:grid lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Contado"
          value={formatNumber(summary.countedUnits)}
          hint={`${formatNumber(summary.countedSkus)} SKU con lecturas`}
          icon={<Scale className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="brand"
          compact
        />
        <StatCard
          label="Teórico ajustado"
          value={session.hasTheoretical ? formatNumber(summary.expectedUnits) : '—'}
          hint={
            session.hasTheoretical
              ? `${formatNumber(summary.expectedSkus)} SKU en alcance`
              : 'Catálogo sin columna de stock'
          }
          icon={<FileSpreadsheet className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="info"
          compact
        />
        <StatCard
          label="Diferencia"
          value={session.hasTheoretical ? formatDelta(summary.diffUnits) : '—'}
          hint={
            session.hasTheoretical
              ? summary.diffUnits === 0
                ? 'Cuadratura perfecta'
                : summary.diffUnits < 0
                  ? 'Faltan unidades'
                  : 'Sobran unidades'
              : 'Revelada al comparar'
          }
          icon={
            summary.diffUnits === 0 ? (
              <CheckCircle2 className="h-4 w-4 lg:h-5 lg:w-5" />
            ) : (
              <TriangleAlert className="h-4 w-4 lg:h-5 lg:w-5" />
            )
          }
          tone={summary.diffUnits === 0 ? 'success' : 'warning'}
          compact
        />
        <StatCard
          label="Cobertura"
          value={session.hasTheoretical ? percent(summary.coverage) : '—'}
          hint={`${formatNumber(summary.pendiente)} pendientes · ${formatNumber(differences)} diferencias`}
          icon={<ListFilter className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone={summary.coverage >= 0.95 ? 'success' : 'warning'}
          compact
        />
      </div>

      <Card className="p-3 sm:p-4 lg:p-6">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start lg:gap-3">
              <h2 className="text-sm font-bold tracking-tight text-ink lg:text-lg">Cuadratura</h2>
              <Badge tone={session.status === 'closed' ? 'neutral' : 'success'} dot>
                {session.status === 'closed' ? 'Cerrada' : 'Abierta'}
              </Badge>
              {readOnly ? (
                <Badge tone="warning" icon={<Lock className="h-3 w-3" />}>
                  Solo lectura
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 hidden text-[11px] text-muted sm:block lg:mt-1 lg:text-sm">
              {session.hasTheoretical
                ? 'Teórico ajustado = stock congelado al iniciar + ventas, ingresos y ajustes en curso.'
                : 'Tu catálogo no trae stock teórico: se muestran las cantidades contadas por SKU.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 lg:gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={exportingXlsx}
              onClick={onExportExcel}
              icon={<FileSpreadsheet className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
            >
              Excel
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={onExportCsv}
              icon={<Download className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant={session.status === 'closed' ? 'primary' : 'secondary'}
              onClick={onOpenTicket}
              icon={<Printer className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              className="hidden md:inline-flex"
            >
              Ticket 80 mm
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={onPrintA4}
              icon={<Printer className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
              className="hidden sm:inline-flex"
              title="Imprimir reporte en hoja A4 / Carta"
            >
              Imprimir A4
            </Button>
            {!readOnly && session.hasTheoretical && recountableCount > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                loading={recounting}
                onClick={onCreateRecount}
                icon={<RefreshCw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                title="Crear una sesión solo con los SKU que tienen diferencia o pendientes"
              >
                Recontar dif.
              </Button>
            ) : null}
            {!readOnly ? (
              session.status === 'open' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onCloseSession}
                  disabled={!canClose}
                  icon={<Lock className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                >
                  Cerrar conteo
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onReopenSession}
                  disabled={!canClose}
                  icon={<RotateCcw className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                >
                  Reabrir
                </Button>
              )
            ) : null}
            {!readOnly ? (
              <Button
                size="sm"
                onClick={onArchive}
                loading={archiving}
                disabled={isDemoOrNoApi || !canManageSheets}
                icon={<Archive className="h-3.5 w-3.5 lg:h-4 lg:w-4" />}
                title={
                  isDemoOrNoApi
                    ? 'Conecta Google Sheets para archivar'
                    : 'Agregar los resultados a la planilla'
                }
              >
                <span className="sm:hidden">Sheets</span>
                <span className="hidden sm:inline">Archivar en Sheets</span>
              </Button>
            ) : null}
          </div>
        </div>

        {readOnly ? (
          <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs text-muted lg:mt-3 lg:text-sm">
            <Lock className="h-3.5 w-3.5 shrink-0 text-warning lg:h-4 lg:w-4" />
            <span>
              Vista en <strong>solo lectura</strong> para Operador. Puedes consultar diferencias y
              exportar; los ajustes, notas y cierres requieren acceso de Administrador.
            </span>
          </div>
        ) : null}

        {session.hasTheoretical ? (
          <div className="mt-2.5 rounded-xl border border-line bg-surface-2/70 p-2.5 sm:mt-3 sm:p-3 lg:mt-4 lg:p-4">
            <div className="flex items-center justify-between text-[11px] lg:text-sm">
              <span className="font-semibold text-ink">
                {summary.pendiente > 0
                  ? `${formatNumber(summary.pendiente)} SKU sin contar`
                  : 'Cobertura completa'}
              </span>
              <span className="tabular font-bold text-brand-strong dark:text-brand">
                {formatNumber(summary.expectedSkus - summary.pendiente)} /{' '}
                {formatNumber(summary.expectedSkus)}
              </span>
            </div>
            <Progress
              value={summary.coverage}
              tone={
                summary.coverage >= 0.95 ? 'success' : summary.coverage >= 0.7 ? 'brand' : 'warning'
              }
              className="mt-1.5 sm:mt-2 lg:mt-2.5"
            />
            <div className="mt-2 hidden flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted sm:flex lg:mt-3 lg:gap-x-5 lg:text-sm">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-danger" /> {summary.faltante} faltantes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-warning" /> {summary.sobrante} sobrantes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-info" /> {summary.hallazgo} hallazgos
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-neutral-400" /> {summary.pendiente} pendientes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-success" /> {summary.ok} cuadran
              </span>
            </div>
          </div>
        ) : null}

        {session.hasTheoretical && summary.pendiente > 0 ? (
          <div className="mt-3 hidden items-start gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3 py-2 text-[11px] text-warning sm:flex lg:mt-4 lg:gap-2.5 lg:px-4 lg:py-3 lg:text-sm">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 lg:h-5 lg:w-5" />
            <span>
              Quedan {summary.pendiente} SKU con stock teórico sin lecturas. Revísalos antes de
              cerrar el conteo para no arrastrar faltantes falsos.
            </span>
          </div>
        ) : null}
      </Card>
    </>
  );
}
