import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Barcode,
  Check,
  PackageMinus,
  PackagePlus,
  Repeat2,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Segmented } from './ui/Segmented';
import { Keypad } from './ui/Keypad';
import { Badge } from './ui/Badge';
import type { CatalogProduct, CountSession, MovementKind, StockMovement } from '../types';
import { searchProducts } from '../lib/barcode';
import { formatNumber, formatSigned } from '../lib/format';
import { cn } from '../lib/cn';

export interface MovementDraft {
  product: CatalogProduct;
  kind: MovementKind;
  delta: number;
  note: string;
}

const KIND_INFO: Record<
  MovementKind,
  { label: string; description: string; icon: typeof PackageMinus; tone: string }
> = {
  venta: {
    label: 'Venta',
    description: 'Descuenta del stock teórico porque salió mercadería durante el conteo.',
    icon: PackageMinus,
    tone: 'text-danger',
  },
  ingreso: {
    label: 'Ingreso',
    description: 'Suma al stock teórico porque llegó mercadería durante el conteo.',
    icon: PackagePlus,
    tone: 'text-success',
  },
  ajuste: {
    label: 'Ajuste',
    description: 'Corrige el stock teórico por mermas, roturas o diferencias conocidas.',
    icon: SlidersHorizontal,
    tone: 'text-info',
  },
};

export function MovementModal({
  open,
  onClose,
  session,
  products,
  movements,
  initialProduct,
  showExpected = true,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  session: CountSession;
  products: CatalogProduct[];
  movements: StockMovement[];
  initialProduct?: CatalogProduct | null;
  showExpected?: boolean;
  onSubmit: (draft: MovementDraft) => void;
}) {
  const [kind, setKind] = useState<MovementKind>('venta');
  const [selected, setSelected] = useState<CatalogProduct | null>(initialProduct ?? null);
  const [query, setQuery] = useState('');
  const [value, setValue] = useState('1');
  const [sign, setSign] = useState<1 | -1>(-1);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelected(initialProduct ?? null);
    setKind('venta');
    setQuery('');
    setValue('1');
    setSign(-1);
    setNote('');
  }, [open, initialProduct]);

  const results = useMemo(() => {
    if (selected || !query.trim()) return [];
    return searchProducts(products, query, 8);
  }, [products, query, selected]);

  const movementSum = useMemo(() => {
    if (!selected) return 0;
    return movements
      .filter((movement) => movement.sku === selected.sku)
      .reduce((sum, movement) => sum + movement.delta, 0);
  }, [movements, selected]);

  const quantity = Math.max(0, Math.floor(Number(value || '0')));
  const delta =
    kind === 'venta' ? -quantity : kind === 'ingreso' ? quantity : sign * quantity;
  const expectedBase = selected ? Number(session.expected[selected.sku] ?? 0) : 0;
  const effective = expectedBase + movementSum;
  const info = KIND_INFO[kind];
  const Icon = info.icon;

  const apply = () => {
    if (!selected || quantity <= 0) return;
    onSubmit({ product: selected, kind, delta, note: note.trim() });
    onClose();
  };

  const append = (digit: string) => {
    setValue((current) => {
      const next = `${current === '0' ? '' : current}${digit}`;
      return next.replace(/^0+(?=\d)/, '').slice(0, 6) || '0';
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Movimiento de stock"
      subtitle="Registra ventas, ingresos o ajustes ocurridos mientras cuentas."
      icon={<Repeat2 className="h-5 w-5" />}
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>
            Cancelar
          </Button>
          <Button block onClick={apply} disabled={!selected || quantity <= 0}>
            Registrar movimiento
          </Button>
        </div>
      }
    >
      <div className="space-y-3 lg:space-y-4">
        {selected ? (
          <div className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 lg:px-4 lg:py-3.5">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-muted lg:h-11 lg:w-11">
              <Barcode className="h-4 w-4 lg:h-5 lg:w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink lg:text-base">{selected.name}</p>
              <p className="truncate font-mono text-[10px] text-muted lg:text-xs">
                {selected.sku}
                {selected.barcodes[0] ? ` · ${selected.barcodes[0]}` : ''}
              </p>
              {showExpected ? (
                <p className="mt-1 text-[11px] text-muted lg:text-sm">
                  Teórico actual: <span className="tabular font-semibold text-ink">{formatNumber(effective)}</span>
                  {selected.unit ? ` ${selected.unit}` : ''}
                  {movementSum !== 0 ? (
                    <span className="ml-1 text-warning">({formatSigned(movementSum)} por movimientos)</span>
                  ) : null}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setQuery('');
              }}
              className="rounded-lg border border-line bg-surface px-2 py-1 text-[10px] font-semibold text-muted hover:text-ink lg:px-3 lg:py-1.5 lg:text-xs"
            >
              Cambiar
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Busca el producto del movimiento…"
              icon={<Search className="h-4 w-4 lg:h-5 lg:w-5" />}
              autoFocus
            />
            <div className="thin-scrollbar max-h-44 space-y-1 overflow-y-auto">
              {results.map((product) => (
                <button
                  key={product.sku}
                  type="button"
                  onClick={() => setSelected(product)}
                  className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-left hover:bg-surface-2 lg:px-3.5 lg:py-2.5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-ink lg:text-sm">
                      {product.name}
                    </span>
                    <span className="block truncate font-mono text-[10px] text-muted lg:text-xs">
                      {product.sku}
                    </span>
                  </span>
                  <Check className="h-3.5 w-3.5 shrink-0 text-muted lg:h-4 lg:w-4" />
                </button>
              ))}
              {query && results.length === 0 ? (
                <p className="py-3 text-center text-[11px] text-muted lg:text-sm">Sin coincidencias.</p>
              ) : null}
            </div>
          </div>
        )}

        <Segmented
          ariaLabel="Tipo de movimiento"
          value={kind}
          onChange={(next) => {
            setKind(next);
            setSign(next === 'ingreso' ? 1 : next === 'venta' ? -1 : sign);
          }}
          options={[
            { value: 'venta', label: 'Venta' },
            { value: 'ingreso', label: 'Ingreso' },
            { value: 'ajuste', label: 'Ajuste' },
          ]}
          className="w-full [&>button]:flex-1"
        />

        <div className="flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-[11px] text-muted lg:px-4 lg:py-3 lg:text-sm">
          <Icon className={cn('mt-0.5 h-4 w-4 shrink-0 lg:h-5 lg:w-5', info.tone)} />
          <span>{info.description}</span>
        </div>

        {kind === 'ajuste' ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSign(1)}
              className={cn(
                'flex h-10 items-center justify-center gap-1 rounded-xl border text-xs font-bold lg:h-11 lg:text-sm',
                sign === 1
                  ? 'border-success/40 bg-success-soft text-success'
                  : 'border-line bg-surface text-muted',
              )}
            >
              <ArrowUpRight className="h-4 w-4" /> Suma
            </button>
            <button
              type="button"
              onClick={() => setSign(-1)}
              className={cn(
                'flex h-10 items-center justify-center gap-1 rounded-xl border text-xs font-bold lg:h-11 lg:text-sm',
                sign === -1
                  ? 'border-danger/40 bg-danger-soft text-danger'
                  : 'border-line bg-surface text-muted',
              )}
            >
              <ArrowDownLeft className="h-4 w-4" /> Resta
            </button>
          </div>
        ) : null}

        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <div>
            <input
              value={value}
              onChange={(event) => {
                const clean = event.target.value.replace(/\D/g, '').slice(0, 6);
                setValue(clean || '0');
              }}
              inputMode="numeric"
              aria-label="Cantidad del movimiento"
              className="tabular h-14 w-full rounded-xl border border-line bg-surface text-center text-2xl font-bold text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:h-16 lg:text-3xl"
            />
            <p className="mt-1 text-center text-[11px] text-muted lg:text-sm">
              {selected && showExpected
                ? `Stock teórico después: ${formatNumber(effective + delta)} ${selected.unit ?? 'un'}`
                : `Movimiento: ${formatSigned(delta)}`}
            </p>
          </div>
          <Badge
            tone={delta < 0 ? 'danger' : 'success'}
            className="h-8 self-start justify-center px-3 text-xs lg:h-10 lg:px-4 lg:text-sm"
          >
            {formatSigned(delta)}
          </Badge>
        </div>

        <Keypad onDigit={append} onBackspace={() => setValue((v) => (v.length <= 1 ? '0' : v.slice(0, -1)))} />

        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
            Nota (opcional)
          </span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            placeholder="Ej. venta en caja, recepción de proveedor, merma…"
            className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:px-4 lg:py-2.5 lg:text-base"
          />
        </label>
      </div>
    </Modal>
  );
}
