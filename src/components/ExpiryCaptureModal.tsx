import { useEffect, useRef, useState } from 'react';
import { Calendar, CalendarCheck2, Check, FastForward, Sparkles } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { cn } from '../lib/cn';
import {
  EXPIRY_QUICK_YEARS,
  isValidExpiryMonth,
  isValidExpiryYear,
  padExpiryMonth,
  type TheoreticalExpiryOption,
} from '../lib/expiryBridge';
import type { SessionSkuExpiry } from '../types';

export interface ExpiryCaptureTarget {
  sku: string;
  name: string;
  barcode: string;
  theoreticalOptions: TheoreticalExpiryOption[];
  existing?: SessionSkuExpiry;
}

const MONTH_BUTTONS = [
  { value: '01', label: 'Ene' },
  { value: '02', label: 'Feb' },
  { value: '03', label: 'Mar' },
  { value: '04', label: 'Abr' },
  { value: '05', label: 'May' },
  { value: '06', label: 'Jun' },
  { value: '07', label: 'Jul' },
  { value: '08', label: 'Ago' },
  { value: '09', label: 'Sep' },
  { value: '10', label: 'Oct' },
  { value: '11', label: 'Nov' },
  { value: '12', label: 'Dic' },
] as const;

export function ExpiryCaptureModal({
  open,
  target,
  onClose,
  onSave,
  onSkip,
}: {
  open: boolean;
  target: ExpiryCaptureTarget | null;
  onClose: () => void;
  onSave: (mm: string, yyyy: string) => Promise<void> | void;
  onSkip: () => Promise<void> | void;
}) {
  const [mm, setMm] = useState('');
  const [yyyy, setYyyy] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const monthInputRef = useRef<HTMLInputElement>(null);
  const yearInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !target) return;
    setError(null);
    setSaving(false);
    if (target.existing && !target.existing.skipped && target.existing.mm && target.existing.yyyy) {
      setMm(target.existing.mm);
      setYyyy(target.existing.yyyy);
    } else {
      setMm('');
      setYyyy('');
    }
    const timer = window.setTimeout(() => {
      monthInputRef.current?.focus({ preventScroll: true });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [open, target]);

  if (!target) return null;

  const validMonth = isValidExpiryMonth(mm);
  const validYear = isValidExpiryYear(yyyy);
  const canSave = validMonth && validYear && !saving;

  const handleSave = async (customMm?: string, customYyyy?: string) => {
    const rawM = customMm ?? mm;
    const rawY = customYyyy ?? yyyy;
    const paddedM = padExpiryMonth(rawM);
    const cleanY = rawY.trim();

    if (!isValidExpiryMonth(paddedM)) {
      setError('Ingresa un mes válido entre 01 y 12.');
      monthInputRef.current?.focus();
      return;
    }
    if (!isValidExpiryYear(cleanY)) {
      setError('Ingresa un año de 4 dígitos válido (ej. 2027 o 2028).');
      yearInputRef.current?.focus();
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(paddedM, cleanY);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSkip();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleMonthChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    setError(null);
    setMm(digits);
    if (digits.length === 2) {
      const num = Number.parseInt(digits, 10);
      if (num >= 1 && num <= 12) {
        yearInputRef.current?.focus({ preventScroll: true });
      }
    }
  };

  const handleYearChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setError(null);
    setYyyy(digits);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Vencimiento del producto"
      subtitle={`${target.name} · Cód. ${target.barcode || target.sku}`}
      icon={<Calendar className="h-5 w-5" />}
      size="sm"
      footer={
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={saving}
              onClick={() => void handleSkip()}
              className="min-h-12"
              icon={<FastForward className="h-4 w-4" />}
            >
              Vence lejos (omitir)
            </Button>
            <Button
              type="button"
              size="lg"
              loading={saving}
              disabled={!canSave}
              onClick={() => void handleSave()}
              className="min-h-12"
              icon={<Check className="h-4 w-4" />}
            >
              Guardar fecha
            </Button>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="w-full py-1.5 text-center text-xs font-medium text-muted transition hover:text-ink"
          >
            Preguntar después
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-muted">
          Se pide una sola vez por producto en esta sesión. Si vence después de{' '}
          <strong className="text-ink">2028</strong>, toca{' '}
          <strong className="text-ink">Vence lejos (omitir)</strong> y no se subirá a Vencimientos.
        </p>

        {target.theoreticalOptions.length > 0 ? (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
              Fecha teórica de la guía (1 toque para usar)
            </p>
            <div className="space-y-1.5">
              {target.theoreticalOptions.map((opt) => {
                const yearNum = Number.parseInt(opt.yyyy, 10);
                const farFuture = Number.isFinite(yearNum) && yearNum > 2028;
                return (
                  <button
                    key={`${opt.yyyy}-${opt.mm}-${opt.raw}`}
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(opt.mm, opt.yyyy)}
                    className={cn(
                      'flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition active:scale-[0.98]',
                      farFuture
                        ? 'border-line bg-surface-2 hover:border-brand/45'
                        : 'border-brand/45 bg-brand-soft/70 hover:bg-brand-soft',
                    )}
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-ink">
                        <CalendarCheck2
                          className={cn(
                            'h-4 w-4 shrink-0',
                            farFuture ? 'text-muted' : 'text-brand',
                          )}
                        />
                        <span>
                          Usar {opt.mm}/{opt.yyyy}
                        </span>
                        {opt.guideNumber ? (
                          <span className="text-xs font-medium text-muted">
                            · Guía {opt.guideNumber}
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        En guía: <span className="font-mono">{opt.raw}</span>
                        {farFuture ? ' · Supera 2028 (puedes omitir abajo)' : ''}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 text-xs font-bold',
                        farFuture ? 'text-muted' : 'text-brand-strong dark:text-brand',
                      )}
                    >
                      Guardar
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}

        {/* Entradas numéricas Mes / Año */}
        <div className="grid grid-cols-[1fr_auto_1.25fr] items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
              Mes (MM)
            </span>
            <input
              ref={monthInputRef}
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={mm}
              onChange={(event) => handleMonthChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canSave) {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              placeholder="MM"
              aria-label="Mes de vencimiento"
              className="tabular h-12 w-full rounded-xl border border-line bg-surface text-center text-xl font-black text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 dark:border-[#525260] dark:bg-[#101013]"
            />
          </label>
          <span className="pb-2.5 text-xl font-bold text-muted">/</span>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
              Año (YYYY)
            </span>
            <input
              ref={yearInputRef}
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={yyyy}
              onChange={(event) => handleYearChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canSave) {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              placeholder="YYYY"
              aria-label="Año de vencimiento"
              className="tabular h-12 w-full rounded-xl border border-line bg-surface text-center text-xl font-black text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 dark:border-[#525260] dark:bg-[#101013]"
            />
          </label>
        </div>

        {/* Selección rápida de mes con el pulgar */}
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
            Mes rápido
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {MONTH_BUTTONS.map((m) => {
              const active = padExpiryMonth(mm) === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMm(m.value);
                  }}
                  className={cn(
                    'tabular flex min-h-11 items-center justify-center gap-1 rounded-xl border text-xs font-bold transition active:scale-95',
                    active
                      ? 'border-brand bg-brand text-on-brand shadow-xs'
                      : 'border-line bg-surface-2 text-ink hover:border-brand/45',
                  )}
                >
                  <span>{m.value}</span>
                  <span className={cn('font-medium', active ? 'text-on-brand/90' : 'text-muted')}>
                    {m.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Botones rápidos de año: exclusivamente 2027 y 2028 */}
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
            Año rápido
          </p>
          <div className="grid grid-cols-2 gap-2">
            {EXPIRY_QUICK_YEARS.map((quickYear) => {
              const active = yyyy.trim() === quickYear;
              return (
                <button
                  key={quickYear}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setYyyy(quickYear);
                  }}
                  className={cn(
                    'tabular flex min-h-12 items-center justify-center gap-1.5 rounded-xl border text-base font-black transition active:scale-95',
                    active
                      ? 'border-brand bg-brand text-on-brand shadow-xs'
                      : 'border-line bg-surface-2 text-ink hover:border-brand/45',
                  )}
                >
                  {active ? <Sparkles className="h-4 w-4" /> : null}
                  {quickYear}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}
