import { useEffect, useMemo, useState } from 'react';
import { Calculator, Equal, Minus, Plus } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Keypad } from './ui/Keypad';
import { Segmented } from './ui/Segmented';
import { formatNumber } from '../lib/format';
import { cn } from '../lib/cn';

export interface QuantityTarget {
  sku: string;
  name: string;
  barcode: string;
  unit?: string;
  current: number;
  expected?: number;
}

type Mode = 'set' | 'delta';

export function QuantityModal({
  open,
  onClose,
  product,
  initialMode = 'set',
  showExpected = true,
  onSet,
  onDelta,
}: {
  open: boolean;
  onClose: () => void;
  product: QuantityTarget | null;
  initialMode?: Mode;
  showExpected?: boolean;
  onSet: (target: number) => void;
  onDelta: (delta: number) => void;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [value, setValue] = useState('0');
  const [sign, setSign] = useState<1 | -1>(1);

  useEffect(() => {
    if (!open || !product) return;
    setMode(initialMode);
    setSign(1);
    setValue(initialMode === 'set' ? String(Math.max(0, product.current)) : '1');
  }, [open, product, initialMode]);

  const quantity = useMemo(() => {
    const parsed = Number(value || '0');
    return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
  }, [value]);

  if (!product) return null;

  const append = (digit: string) => {
    setValue((current) => {
      const next = `${current === '0' ? '' : current}${digit}`;
      const trimmed = next.replace(/^0+(?=\d)/, '').slice(0, 7);
      return trimmed || '0';
    });
  };

  const backspace = () => {
    setValue((current) => (current.length <= 1 ? '0' : current.slice(0, -1)));
  };

  const previewTarget =
    mode === 'set' ? quantity : Math.max(0, product.current + sign * quantity);
  const negativeDelta = mode === 'delta' && sign === -1 && quantity > product.current;

  const apply = () => {
    if (quantity <= 0) return;
    if (mode === 'set') onSet(quantity);
    else onDelta(sign * quantity);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar cantidad"
      subtitle={`${product.name} · ${product.sku}`}
      icon={<Calculator className="h-5 w-5" />}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            onClick={apply}
            disabled={quantity <= 0 || negativeDelta}
            icon={mode === 'set' ? <Equal className="h-4 w-4" /> : sign > 0 ? <Plus className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
          >
            {mode === 'set'
              ? 'Fijar cantidad'
              : sign > 0
                ? `Sumar ${formatNumber(quantity)}`
                : `Restar ${formatNumber(quantity)}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
              Contado ahora
            </p>
            <p className="tabular text-lg font-bold text-ink">
              {formatNumber(product.current)}{' '}
              <span className="text-xs font-medium text-muted">{product.unit ?? 'un'}</span>
            </p>
          </div>
          {showExpected && product.expected !== undefined ? (
            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                Teórico
              </p>
              <p className="tabular text-sm font-bold text-muted">
                {formatNumber(product.expected)}
              </p>
            </div>
          ) : null}
        </div>

        <Segmented
          ariaLabel="Forma de registrar"
          value={mode}
          onChange={(next) => {
            setMode(next);
            setValue(next === 'set' ? String(Math.max(0, product.current)) : '1');
            setSign(1);
          }}
          options={[
            { value: 'set', label: 'Fijar total' },
            { value: 'delta', label: 'Sumar / restar' },
          ]}
          className="w-full [&>button]:flex-1"
        />

        {mode === 'delta' ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSign(1)}
              className={cn(
                'flex h-10 items-center justify-center gap-1.5 rounded-xl border text-sm font-bold transition',
                sign === 1
                  ? 'border-success/40 bg-success-soft text-success'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Plus className="h-4 w-4" /> Sumar
            </button>
            <button
              type="button"
              onClick={() => setSign(-1)}
              className={cn(
                'flex h-10 items-center justify-center gap-1.5 rounded-xl border text-sm font-bold transition',
                sign === -1
                  ? 'border-danger/40 bg-danger-soft text-danger'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Minus className="h-4 w-4" /> Restar
            </button>
          </div>
        ) : null}

        <div>
          <input
            value={value}
            onChange={(event) => {
              const clean = event.target.value.replace(/\D/g, '').slice(0, 7);
              setValue(clean || '0');
            }}
            inputMode="numeric"
            aria-label="Cantidad"
            className="tabular h-16 w-full rounded-2xl border border-line bg-surface text-center text-3xl font-bold text-ink outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20"
          />
          <p className="mt-1.5 text-center text-[11px] text-muted">
            {negativeDelta
              ? `No puedes restar ${quantity}: el conteo actual es ${product.current}.`
              : mode === 'set'
                ? `El total contado quedará en ${formatNumber(quantity)} ${product.unit ?? 'un'}.`
                : `El total contado quedará en ${formatNumber(previewTarget)} ${product.unit ?? 'un'}.`}
          </p>
        </div>

        {mode === 'set' && showExpected && product.expected !== undefined && product.expected > 0 ? (
          <button
            type="button"
            onClick={() => setValue(String(product.expected))}
            className="w-full rounded-xl border border-brand/25 bg-brand-soft px-3 py-2 text-[11px] font-semibold text-brand-strong dark:text-brand"
          >
            Usar el stock teórico ({formatNumber(product.expected)})
          </button>
        ) : null}

        <Keypad
          onDigit={append}
          onBackspace={backspace}
          onClear={() => setValue(mode === 'set' ? '0' : '1')}
        />
      </div>
    </Modal>
  );
}
