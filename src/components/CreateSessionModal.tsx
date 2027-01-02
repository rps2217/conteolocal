import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ClipboardPlus,
  Eye,
  EyeOff,
  Layers,
  MapPin,
  PackageSearch,
  Sparkles,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Badge } from './ui/Badge';
import { Toggle } from './ui/Toggle';
import { cn } from '../lib/cn';
import type { CatalogProduct, SessionMode } from '../types';
import type { CreateSessionInput } from '../store/appStore';
import { formatNumber } from '../lib/format';

function matchesScope(product: CatalogProduct, scope: string): boolean {
  const term = scope.trim().toLowerCase();
  if (!term) return true;
  return `${product.location ?? ''} ${product.category ?? ''} ${product.name}`
    .toLowerCase()
    .includes(term);
}

export function CreateSessionModal({
  open,
  onClose,
  products,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  products: CatalogProduct[];
  onCreate: (input: CreateSessionInput) => Promise<unknown>;
}) {
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [scope, setScope] = useState('');
  const [notes, setNotes] = useState('');
  const [mode, setMode] = useState<SessionMode>('guided');
  const [trackExpiry, setTrackExpiry] = useState(false);
  const [trackExpiryTouched, setTrackExpiryTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const date = new Intl.DateTimeFormat('es-CL', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date());
    setName(`Conteo ${date}`);
    setLocation('');
    setScope('');
    setNotes('');
    setMode('guided');
    setTrackExpiry(false);
    setTrackExpiryTouched(false);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open || trackExpiryTouched) return;
    const hay = `${name} ${scope}`.toLowerCase();
    const isDoc =
      hay.includes('factura') ||
      hay.includes('fac-') ||
      /\b(?:gu[ií]a|transferencia)\b/i.test(hay);
    setTrackExpiry(isDoc);
  }, [name, open, scope, trackExpiryTouched]);

  const locations = useMemo(
    () =>
      [...new Set(products.map((product) => product.location).filter((value): value is string => Boolean(value)))]
        .sort((a, b) => a.localeCompare(b, 'es'))
        .slice(0, 12),
    [products],
  );
  const categories = useMemo(
    () =>
      [...new Set(products.map((product) => product.category).filter((value): value is string => Boolean(value)))]
        .sort((a, b) => a.localeCompare(b, 'es'))
        .slice(0, 12),
    [products],
  );

  const scoped = useMemo(
    () => products.filter((product) => matchesScope(product, scope)),
    [products, scope],
  );
  const withStock = scoped.filter((product) => product.hasStock && product.expectedQty > 0);
  const expectedTotal = withStock.reduce((sum, product) => sum + product.expectedQty, 0);

  const submit = async () => {
    setError(null);
    if (!name.trim()) {
      setError('Escribe un nombre para el conteo.');
      return;
    }
    if (products.length === 0) {
      setError(
        'No hay catálogo cargado en este dispositivo. En modo demo, ve a Ajustes → Cargar demo y vuelve a intentar.',
      );
      return;
    }
    if (scoped.length === 0) {
      setError('No hay productos que coincidan con el alcance. Ajusta el filtro o déjalo vacío.');
      return;
    }
    setBusy(true);
    try {
      await onCreate({
        name: name.trim(),
        location: location.trim(),
        mode,
        scope: scope.trim(),
        notes: notes.trim(),
        trackExpiry,
      });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo conteo"
      subtitle="Define el alcance una sola vez. El stock teórico queda congelado al iniciar."
      icon={<ClipboardPlus className="h-5 w-5" />}
      size="lg"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>
            Cancelar
          </Button>
          <Button block loading={busy} onClick={() => void submit()} icon={<Sparkles className="h-4 w-4" />}>
            Crear y contar
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? (
          <div className="rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-[11px] text-danger lg:px-4 lg:py-3 lg:text-sm">
            {error}
          </div>
        ) : null}

        <Input
          label="Nombre del conteo"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Ej. Conteo bodega central · diciembre"
          autoFocus
          icon={<CalendarClock className="h-4 w-4 lg:h-5 lg:w-5" />}
        />

        <div className="grid gap-3 sm:grid-cols-2 lg:gap-4">
          <Input
            label="Ubicación / bodega"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="Ej. Bodega central"
            icon={<MapPin className="h-4 w-4 lg:h-5 lg:w-5" />}
          />
          <Input
            label="Alcance (opcional)"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
            placeholder="Ej. Mueble A, categoría, texto…"
            icon={<Layers className="h-4 w-4 lg:h-5 lg:w-5" />}
            hint="Filtra el catálogo por ubicación, categoría o nombre. Vacío = todo."
          />
        </div>

        {locations.length > 0 || categories.length > 0 ? (
          <div className="space-y-1.5 lg:space-y-2">
            {locations.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 lg:gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                  Ubicaciones
                </span>
                {locations.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setScope(value);
                      if (!location) setLocation(value);
                    }}
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[10px] transition lg:px-2.5 lg:py-1 lg:text-xs',
                      scope === value
                        ? 'border-brand/40 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface-2 text-muted hover:text-ink',
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
            ) : null}
            {categories.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 lg:gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                  Categorías
                </span>
                {categories.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setScope(value)}
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[10px] transition lg:px-2.5 lg:py-1 lg:text-xs',
                      scope === value
                        ? 'border-brand/40 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface-2 text-muted hover:text-ink',
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

         <div className="rounded-2xl border border-line bg-surface-2 p-3 lg:p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink lg:text-sm">
              <PackageSearch className="h-4 w-4 text-brand lg:h-5 lg:w-5" />
              Productos en alcance
            </div>
            <Badge tone="brand">{formatNumber(scoped.length)} SKU</Badge>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-center lg:mt-3 lg:gap-3">
            <div className="rounded-xl border border-line bg-surface px-2 py-1.5 lg:py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-muted lg:text-xs">Con stock teórico</p>
              <p className="tabular text-sm font-bold text-ink lg:text-lg">{formatNumber(withStock.length)}</p>
            </div>
            <div className="rounded-xl border border-line bg-surface px-2 py-1.5 lg:py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-muted lg:text-xs">Unidades teóricas</p>
              <p className="tabular text-sm font-bold text-ink lg:text-lg">{formatNumber(expectedTotal)}</p>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
            Modalidad
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:gap-3">
            {(
              [
                {
                  value: 'guided' as const,
                  icon: Eye,
                  title: 'Conteo guiado',
                  description: 'Muestra stock teórico y diferencias. Ideal para revisión rápida.',
                },
                {
                  value: 'blind' as const,
                  icon: EyeOff,
                  title: 'Conteo a ciegas',
                  description: 'Oculta el teórico para evitar sesgos. Auditoría más confiable.',
                },
              ] as const
            ).map((option) => {
              const Icon = option.icon;
              const active = mode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setMode(option.value)}
                  className={cn(
                    'rounded-xl border p-3 text-left transition lg:p-4',
                    active
                      ? 'border-brand/50 bg-brand-soft/60 ring-1 ring-brand/20'
                      : 'border-line bg-surface hover:bg-surface-2',
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs font-bold text-ink lg:text-base">
                    <Icon className={cn('h-3.5 w-3.5 lg:h-4.5 lg:w-4.5', active ? 'text-brand' : 'text-muted')} />
                    {option.title}
                  </span>
                  <span className="mt-1 block text-[11px] leading-relaxed text-muted lg:text-sm">
                    {option.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-surface-2/60 px-3.5 py-0.5">
          <Toggle
            checked={trackExpiry}
            onChange={(next) => {
              setTrackExpiryTouched(true);
              setTrackExpiry(next);
            }}
            icon={<CalendarClock className="h-4 w-4 text-brand" />}
            label="Registrar vencimientos (mes / año)"
            description="Activado por defecto solo en guías o facturas. Enciéndelo si también deseas capturar vencimientos aquí."
          />
        </div>

        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
            Notas (opcional)
          </span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            placeholder="Instrucciones para el equipo, turno, responsable…"
            className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:px-4 lg:py-2.5 lg:text-base"
          />
        </label>
      </div>
    </Modal>
  );
}
