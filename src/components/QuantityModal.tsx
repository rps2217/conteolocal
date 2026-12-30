import { useEffect, useMemo, useState } from 'react';
import { Boxes, Calculator, Check, Equal, Minus, Plus } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Keypad } from './ui/Keypad';
import { Segmented } from './ui/Segmented';
import { formatNumber } from '../lib/format';
import { cn } from '../lib/cn';
import { store, useAppSelector } from '../store/appStore';

export interface QuantityTarget {
  sku: string;
  name: string;
  barcode: string;
  unit?: string;
  current: number;
  expected?: number;
}

type Mode = 'set' | 'delta';

const QUICK_PACKS = [5, 10, 12, 24] as const;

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
  const config = useAppSelector((s) => s.config);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [value, setValue] = useState('0');
  const [sign, setSign] = useState<1 | -1>(1);
  const [packMode, setPackMode] = useState(false);
  const [boxes, setBoxes] = useState('1');
  const [perBox, setPerBox] = useState('12');

  useEffect(() => {
    if (!open || !product) return;
    const savedPerBox = config.boxSizeBySku?.[product.sku];
    setMode(initialMode);
    setSign(1);
    setPackMode(false);
    setBoxes('1');
    setPerBox(savedPerBox && savedPerBox > 0 ? String(savedPerBox) : '12');
    setValue(initialMode === 'set' ? String(Math.max(0, product.current)) : '1');
  }, [open, product, initialMode, config.boxSizeBySku]);

  const quantity = useMemo(() => {
    if (packMode) {
      const b = Math.max(0, Math.floor(Number(boxes || '0')));
      const u = Math.max(0, Math.floor(Number(perBox || '0')));
      return Math.min(100_000, b * u);
    }
    const parsed = Number(value || '0');
    return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
  }, [value, packMode, boxes, perBox]);

  if (!product) return null;

  const append = (digit: string) => {
    setPackMode(false);
    setValue((current) => {
      const next = `${current === '0' ? '' : current}${digit}`;
      const trimmed = next.replace(/^0+(?=\d)/, '').slice(0, 7);
      return trimmed || '0';
    });
  };

  const backspace = () => {
    setPackMode(false);
    setValue((current) => (current.length <= 1 ? '0' : current.slice(0, -1)));
  };

  const addQuickPack = (pack: number) => {
    setPackMode(false);
    setValue((current) => {
      const base = Math.max(0, Math.floor(Number(current || '0')));
      const next = mode === 'delta' && current === '1' ? pack : base + pack;
      return String(Math.min(100_000, next));
    });
  };

  const expectedValue =
    showExpected && product.expected !== undefined ? Math.max(0, product.expected) : null;
  const alreadyMatches = expectedValue !== null && product.current === expectedValue;

  const previewTarget =
    mode === 'set' ? quantity : Math.max(0, product.current + sign * quantity);
  const negativeDelta = mode === 'delta' && sign === -1 && quantity > product.current;
  const canApply =
    mode === 'set' ? quantity >= 0 && quantity !== product.current : quantity > 0 && !negativeDelta;

  const apply = () => {
    if (!canApply) return;
    if (packMode) {
      const parsedPerBox = Math.floor(Number(perBox || '0'));
      if (parsedPerBox > 0) store.saveBoxSize(product.sku, parsedPerBox);
    }
    if (mode === 'set') onSet(quantity);
    else onDelta(sign * quantity);
    onClose();
  };

  const matchExpected = () => {
    if (expectedValue === null || expectedValue === product.current) return;
    onSet(expectedValue);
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
            disabled={!canApply}
            icon={
              mode === 'set' ? (
                <Equal className="h-4 w-4" />
              ) : sign > 0 ? (
                <Plus className="h-4 w-4" />
              ) : (
                <Minus className="h-4 w-4" />
              )
            }
          >
            {mode === 'set'
              ? `Fijar ${formatNumber(quantity)}`
              : sign > 0
                ? `Sumar ${formatNumber(quantity)}`
                : `Restar ${formatNumber(quantity)}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 lg:space-y-4">
        <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 lg:px-4 lg:py-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                Contado ahora
              </p>
              <p className="tabular text-lg font-bold text-ink lg:text-2xl">
                {formatNumber(product.current)}{' '}
                <span className="text-xs font-medium text-muted lg:text-sm">
                  {product.unit ?? 'un'}
                </span>
              </p>
            </div>
            {expectedValue !== null ? (
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-muted lg:text-xs">
                  Teórico
                </p>
                <p className="tabular text-lg font-bold text-ink lg:text-2xl">
                  {formatNumber(expectedValue)}{' '}
                  <span className="text-xs font-medium text-muted lg:text-sm">
                    {product.unit ?? 'un'}
                  </span>
                </p>
              </div>
            ) : null}
          </div>

          {expectedValue !== null ? (
            <button
              type="button"
              onClick={matchExpected}
              disabled={alreadyMatches}
              className={cn(
                'mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition lg:mt-3 lg:py-2.5 lg:text-sm',
                alreadyMatches
                  ? 'cursor-default border-success/30 bg-success-soft/60 text-success'
                  : 'border-brand/45 bg-brand-soft text-brand-strong shadow-xs active:scale-[0.98] hover:border-brand hover:bg-brand/15 dark:border-brand/50 dark:text-brand dark:hover:bg-brand/20',
              )}
            >
              {alreadyMatches ? (
                <>
                  <Check className="h-4 w-4 shrink-0" />
                  Igualado al teórico ({formatNumber(expectedValue)})
                </>
              ) : (
                <>
                  <Equal className="h-4 w-4 shrink-0" />
                  Igualar teórico ({formatNumber(expectedValue)})
                </>
              )}
            </button>
          ) : null}
        </div>

        <Segmented
          ariaLabel="Forma de registrar"
          value={mode}
          onChange={(next) => {
            setMode(next);
            setPackMode(false);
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
                'flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition lg:h-11 lg:text-sm',
                sign === 1
                  ? 'border-success/40 bg-success-soft text-success'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Plus className="h-3.5 w-3.5 lg:h-4 lg:w-4" /> Sumar
            </button>
            <button
              type="button"
              onClick={() => setSign(-1)}
              className={cn(
                'flex h-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition lg:h-11 lg:text-sm',
                sign === -1
                  ? 'border-danger/40 bg-danger-soft text-danger'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Minus className="h-3.5 w-3.5 lg:h-4 lg:w-4" /> Restar
            </button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 lg:gap-2">
          {QUICK_PACKS.map((pack) => (
            <button
              key={pack}
              type="button"
              onClick={() => addQuickPack(pack)}
              className="tabular flex-1 rounded-xl border border-line bg-surface-2 px-2 py-1.5 text-xs font-bold text-ink transition active:scale-95 hover:border-brand/40 hover:bg-brand-soft/60 lg:py-2 lg:text-sm"
            >
              +{pack}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPackMode((current) => !current)}
            className={cn(
              'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition lg:px-3 lg:py-2 lg:text-sm',
              packMode
                ? 'border-brand bg-brand-soft text-brand-strong dark:text-brand'
                : 'border-line bg-surface-2 text-muted hover:text-ink',
            )}
          >
            <Boxes className="h-3.5 w-3.5 lg:h-4 lg:w-4" /> Cajas
          </button>
        </div>

        {packMode ? (
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl border border-brand/30 bg-brand-soft/40 p-2.5 lg:p-3.5">
            <label className="block">
              <span className="mb-1 block text-center text-[10px] font-semibold uppercase text-muted lg:text-xs">
                Cajas
              </span>
              <input
                value={boxes}
                onChange={(event) => setBoxes(event.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                className="tabular h-11 w-full rounded-xl border border-line bg-surface text-center text-lg font-bold text-ink outline-none focus:border-brand dark:border-[#525260] dark:bg-[#101013] lg:h-12 lg:text-xl"
              />
            </label>
            <span className="mt-4 text-sm font-bold text-muted lg:text-base">×</span>
            <label className="block">
              <span className="mb-1 block text-center text-[10px] font-semibold uppercase text-muted lg:text-xs">
                Un. por caja
              </span>
              <input
                value={perBox}
                onChange={(event) => setPerBox(event.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                className="tabular h-11 w-full rounded-xl border border-line bg-surface text-center text-lg font-bold text-ink outline-none focus:border-brand dark:border-[#525260] dark:bg-[#101013] lg:h-12 lg:text-xl"
              />
            </label>
          </div>
        ) : null}

        <div>
          <input
            value={packMode ? String(quantity) : value}
            readOnly={packMode}
            onChange={(event) => {
              const clean = event.target.value.replace(/\D/g, '').slice(0, 7);
              setValue(clean || '0');
            }}
            inputMode="numeric"
            aria-label="Cantidad"
            className="tabular h-14 w-full rounded-2xl border border-line bg-surface text-center text-3xl font-bold text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:h-16 lg:text-4xl"
          />
          <p className="mt-1 text-center text-[11px] text-muted lg:mt-1.5 lg:text-sm">
            {negativeDelta
              ? `No puedes restar ${quantity}: el conteo actual es ${product.current}.`
              : mode === 'set'
                ? `El total contado quedará en ${formatNumber(quantity)} ${product.unit ?? 'un'}.`
                : `El total contado quedará en ${formatNumber(previewTarget)} ${product.unit ?? 'un'}.`}
          </p>
        </div>

        {!packMode ? (
          <Keypad
            onDigit={append}
            onBackspace={backspace}
            onClear={() => setValue(mode === 'set' ? '0' : '1')}
          />
        ) : null}
      </div>
    </Modal>
  );
}
