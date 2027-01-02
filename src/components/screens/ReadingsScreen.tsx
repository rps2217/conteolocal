import { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Barcode,
  Download,
  History,
  ListChecks,
  RotateCcw,
  Search,
  Undo2,
  Users,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatCard } from '../ui/StatCard';
import { SearchInput } from '../ui/SearchInput';
import { Segmented } from '../ui/Segmented';
import { EmptyState } from '../ui/EmptyState';
import { useConfirm } from '../ui/Confirm';
import { store, useAppSelector } from '../../store/appStore';
import type { CountEvent, CountSession } from '../../types';
import { aggregateEvents, formatDelta } from '../../lib/aggregation';
import { formatDateTime, formatNumber, safeFilename, toCsv, downloadFile } from '../../lib/format';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';
import { useIsDesktopViewport } from '../../lib/useMediaQuery';

type Filter = 'todos' | 'escaneos' | 'ajustes';

const KIND_LABEL: Record<CountEvent['kind'], string> = {
  scan: 'Escaneo',
  manual: 'Manual',
  adjust: 'Ajuste',
};

export function ReadingsScreen({ session }: { session: CountSession }) {
  const allEvents = useAppSelector((s) => s.events);
  const confirm = useConfirm();
  const [filter, setFilter] = useState<Filter>('todos');
  const [query, setQuery] = useState('');
  const parentRef = useRef<HTMLDivElement>(null);

  const events = useMemo(
    () =>
      allEvents
        .filter((event) => event.sessionId === session.id)
        .sort((a, b) => b.createdAt - a.createdAt),
    [allEvents, session.id],
  );

  const totals = useMemo(() => aggregateEvents(events), [events]);
  const units = events.reduce((sum, event) => sum + event.delta, 0);
  const contributors = new Set(events.map((event) => event.userName)).size;
  const adjustments = events.filter((event) => event.kind !== 'scan').length;

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return events.filter((event) => {
      if (filter === 'escaneos' && event.kind !== 'scan') return false;
      if (filter === 'ajustes' && event.kind === 'scan') return false;
      if (!term) return true;
      return `${event.sku} ${event.skuName} ${event.barcode} ${event.userName} ${event.deviceId} ${
        event.note ?? ''
      }`
        .toLowerCase()
        .includes(term);
    });
  }, [events, filter, query]);

  const isDesktop = useIsDesktopViewport();
  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => (isDesktop ? 98 : 78),
    overscan: 10,
  });

  const reverse = async (event: CountEvent) => {
    const ok = await confirm({
      title: 'Anular esta lectura',
      message: (
        <span>
          Se registrará un ajuste opuesto de <strong>{formatDelta(-event.delta)}</strong> para{' '}
          <strong>{event.skuName}</strong>. La lectura original se conserva en la auditoría.
        </span>
      ),
      confirmLabel: 'Anular lectura',
      variant: 'danger',
    });
    if (!ok) return;
    const reversal = await store.reverseEvent(session.id, event.id);
    if (reversal) toast.success('Lectura anulada', `${formatDelta(reversal.delta)} ${event.skuName}`);
  };

  const exportCsv = () => {
    const csv = toCsv(
      ['Fecha', 'Hora', 'SKU', 'Producto', 'Código', 'Delta', 'Tipo', 'Operario', 'Equipo', 'Nota'],
      events.map((event) => [
        new Date(event.createdAt).toLocaleDateString('es-CL'),
        new Date(event.createdAt).toLocaleTimeString('es-CL'),
        event.sku,
        event.skuName,
        event.barcode,
        event.delta,
        KIND_LABEL[event.kind],
        event.userName,
        event.deviceId,
        event.note ?? '',
      ]),
    );
    downloadFile(`lecturas-${safeFilename(session.code || session.name)}.csv`, csv, 'text/csv;charset=utf-8');
    toast.success('Lecturas exportadas', `${events.length} eventos en CSV.`);
  };

  return (
    <div className="space-y-3.5 lg:space-y-5">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Unidades contadas"
          value={formatNumber(units)}
          hint="Suma de todos los eventos"
          icon={<ListChecks className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="brand"
          compact
        />
        <StatCard
          label="SKUs"
          value={formatNumber(totals.size)}
          hint="Productos con lecturas"
          icon={<Barcode className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="info"
          compact
        />
        <StatCard
          label="Eventos"
          value={formatNumber(events.length)}
          hint={`${adjustments} ajuste${adjustments === 1 ? '' : 's'}`}
          icon={<History className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="neutral"
          compact
        />
        <StatCard
          label="Operarios"
          value={formatNumber(contributors)}
          hint="Con trazabilidad por equipo"
          icon={<Users className="h-4 w-4 lg:h-5 lg:w-5" />}
          tone="success"
          compact
        />
      </div>

      <Card className="overflow-hidden">
        <div className="space-y-2 border-b border-line px-3.5 py-3 lg:space-y-3 lg:px-6 lg:py-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Segmented
              ariaLabel="Filtrar lecturas"
              value={filter}
              onChange={(next) => setFilter(next)}
              options={[
                { value: 'todos', label: `Todos ${events.length}` },
                { value: 'escaneos', label: 'Escaneos' },
                { value: 'ajustes', label: 'Ajustes' },
              ]}
            />
            <div className="flex gap-2">
              <SearchInput value={query} onChange={setQuery} placeholder="Buscar lectura…" className="flex-1 sm:w-60 lg:w-80" />
              <Button
                variant="secondary"
                size="icon"
                onClick={exportCsv}
                aria-label="Exportar lecturas a CSV"
                title="Exportar CSV"
                disabled={events.length === 0}
              >
                <Download className="h-4 w-4 lg:h-5 lg:w-5" />
              </Button>
            </div>
          </div>
          <p className="text-[11px] text-muted lg:text-sm">
            Los eventos son inmutables: anular una lectura agrega un ajuste opuesto y conserva el
            historial completo.
          </p>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<Search className="h-6 w-6 lg:h-8 lg:w-8" />}
            title={events.length === 0 ? 'Aún no hay lecturas' : 'Sin resultados'}
            message={
              events.length === 0
                ? 'Las lecturas que hagas en esta sesión aparecerán aquí, con operario, equipo y hora.'
                : 'Prueba con otro término o cambia el filtro.'
            }
          />
        ) : (
          <div ref={parentRef} className="thin-scrollbar h-[58dvh] overflow-y-auto lg:h-[64dvh]">
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const event = filtered[virtualRow.index];
                return (
                  <div
                    key={event.id}
                    className="absolute left-0 top-0 w-full px-3 lg:px-5"
                    style={{
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <div className="flex h-[70px] items-center gap-2.5 rounded-xl border border-transparent px-2 transition hover:border-line hover:bg-surface-2 lg:h-[90px] lg:gap-4 lg:px-4">
                      <span
                        className={cn(
                          'tabular flex h-9 min-w-11 shrink-0 items-center justify-center rounded-xl px-1.5 text-xs font-bold lg:h-11 lg:min-w-14 lg:px-2.5 lg:text-base',
                          event.delta > 0 ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
                        )}
                      >
                        {event.delta > 0 ? (
                          <ArrowUp className="mr-0.5 h-3 w-3 lg:h-4 lg:w-4" />
                        ) : (
                          <ArrowDown className="mr-0.5 h-3 w-3 lg:h-4 lg:w-4" />
                        )}
                        {formatDelta(event.delta)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 lg:gap-2">
                          <p className="truncate text-[13px] font-semibold text-ink lg:text-base">{event.skuName}</p>
                          {event.kind !== 'scan' ? (
                            <Badge tone={event.kind === 'adjust' ? 'info' : 'warning'} className="shrink-0">
                              {KIND_LABEL[event.kind]}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-muted lg:text-xs">
                          {event.sku}
                          {event.barcode ? ` · ${event.barcode}` : ''}
                        </p>
                        <p className="truncate text-[11px] text-muted lg:text-sm">
                          {event.userName} · {formatDateTime(event.createdAt)}
                          {event.note ? ` · ${event.note}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void reverse(event)}
                        aria-label={`Anular lectura de ${event.skuName}`}
                        title="Anular lectura"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger lg:h-11 lg:w-11"
                      >
                        <Undo2 className="h-4 w-4 lg:h-5 lg:w-5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-[11px] text-muted lg:gap-3 lg:px-5 lg:py-3.5 lg:text-sm">
        <RotateCcw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand lg:h-5 lg:w-5" />
        <span>
          Se muestran {formatNumber(filtered.length)} de {formatNumber(events.length)} lecturas.
          Exporta el CSV para conciliar en Excel o adjuntarlo a tu respaldo.
        </span>
      </div>
    </div>
  );
}
