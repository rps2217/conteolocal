import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Barcode,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Equal,
  Keyboard,
  ListChecks,
  Pause,
  Play,
  ScanLine,
  TriangleAlert,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Progress } from '../ui/Progress';
import { ScannerModal } from '../ScannerModal';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { UnknownBarcodeModal } from '../UnknownBarcodeModal';
import { InlineScanner } from '../InlineScanner';
import { useApp, store } from '../../store/appStore';
import type { CountEvent, CountSession } from '../../types';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../../lib/barcode';
import { aggregateEvents, formatDelta } from '../../lib/aggregation';
import { feedback } from '../../lib/feedback';
import { go } from '../../lib/router';
import { formatNumber } from '../../lib/format';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';

type Flash = {
  key: number;
  kind: 'ok' | 'warn' | 'error';
  title: string;
  detail?: string;
};

export function CountScreen({ session }: { session: CountSession }) {
  const state = useApp();
  const { config, products } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const [codeInput, setCodeInput] = useState('');
  const [keyboardEnabled, setKeyboardEnabled] = useState(
    () => typeof window === 'undefined' || !window.matchMedia('(pointer: coarse)').matches,
  );
  const [mobileCamera, setMobileCamera] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  );
  const [scannerPaused, setScannerPaused] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [quantityOpen, setQuantityOpen] = useState(false);
  const [quantityTarget, setQuantityTarget] = useState<QuantityTarget | null>(null);
  const [quantityMode, setQuantityMode] = useState<'set' | 'delta'>('set');
  const [movementOpen, setMovementOpen] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);

  const sessionOpen = session.status === 'open' && !session.deletedAt;
  const blind = session.mode === 'blind';
  const index = useMemo(() => buildCatalogIndex(products), [products]);
  const sessionEvents = useMemo(
    () =>
      state.events
        .filter((event) => event.sessionId === session.id)
        .sort((a, b) => a.createdAt - b.createdAt),
    [state.events, session.id],
  );
  const totals = useMemo(() => aggregateEvents(sessionEvents), [sessionEvents]);
  const units = useMemo(
    () => sessionEvents.reduce((sum, event) => sum + event.delta, 0),
    [sessionEvents],
  );
  const skuCount = totals.size;
  const sessionMovements = useMemo(
    () => state.movements.filter((movement) => movement.sessionId === session.id),
    [state.movements, session.id],
  );

  const lastEvent = sessionEvents.length > 0 ? sessionEvents[sessionEvents.length - 1] : null;

  const progress =
    session.hasTheoretical && session.expectedTotal > 0
      ? Math.min(1, units / session.expectedTotal)
      : null;

  const firstSeen = useMemo(() => {
    const map = new Map<string, number>();
    sessionEvents.forEach((event, position) => {
      if (!map.has(event.sku)) map.set(event.sku, position);
    });
    return map;
  }, [sessionEvents]);

  const countedRows = useMemo(
    () =>
      [...totals.entries()]
        .sort((a, b) => (firstSeen.get(a[0]) ?? 0) - (firstSeen.get(b[0]) ?? 0))
        .map(([sku, total]) => {
          const item = index.bySku.get(sku.toUpperCase()) ?? products.find((product) => product.sku === sku);
          return {
            sku,
            name: item?.name ?? total.name ?? sku,
            barcode: item?.barcodes[0] ?? total.barcode,
            unit: item?.unit,
            qty: total.qty,
            location: item?.location,
          };
        }),
    [index, products, sessionEvents, totals, firstSeen],
  );

  const anyModal = scannerOpen || pickerOpen || Boolean(unknownCode) || quantityOpen || movementOpen;

  const focusInput = useCallback(() => {
    if (!sessionOpen || anyModal) return;
    window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 60);
  }, [sessionOpen, anyModal]);

  useEffect(() => {
    if (!sessionOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [session.id, sessionOpen]);

  useEffect(() => {
    const media = window.matchMedia('(pointer: coarse)');
    const update = () => setMobileCamera(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 2_800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const notify = (kind: Flash['kind'], title: string, detail?: string) => {
    setFlash({ key: Date.now(), kind, title, detail });
    feedback(kind === 'ok' ? 'ok' : kind === 'warn' ? 'warn' : 'error', {
      sound: config.sound,
      vibrate: config.vibrate,
    });
  };

  const applyDelta = async (
    meta: { sku: string; name: string; barcode: string; unit?: string },
    delta: number,
    kind: CountEvent['kind'] = 'scan',
    barcode = '',
    note?: string,
  ) => {
    if (!sessionOpen) {
      notify('warn', 'La sesión está cerrada', 'Reábrela desde la pestaña Sesión para seguir contando.');
      return;
    }
    try {
      const event = await store.addCount({
        sessionId: session.id,
        sku: meta.sku,
        skuName: meta.name,
        barcode: barcode || meta.barcode,
        delta,
        kind,
        note,
      });
      if (!event) return;
      const total = (totals.get(meta.sku)?.qty ?? 0) + delta;
      notify(
        delta > 0 ? 'ok' : 'warn',
        `${formatDelta(delta)} ${meta.name}`,
        `Total contado: ${formatNumber(total)}${meta.unit ? ` ${meta.unit}` : ''}`,
      );
      focusInput();
    } catch (caught) {
      notify('error', 'No se pudo registrar', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const handleScan = useCallback(
    (raw: string, source: 'input' | 'camera' = 'input') => {
      if (!sessionOpen) {
        notify('warn', 'Sesión cerrada', 'Reábrela para registrar lecturas.');
        return;
      }
      const code = normalizeCode(raw);
      if (!code) return;
      const found = findProductByCode(index, code);
      if (!found) {
        setUnknownCode(code);
        notify('warn', 'Código no catalogado', code);
        if (source === 'camera') setScannerOpen(false);
        return;
      }
      void applyDelta(
        { sku: found.sku, name: found.name, barcode: found.barcodes[0] ?? code, unit: found.unit },
        1,
        'scan',
        code,
      );
      if (source === 'camera' && !config.continuousScan) setScannerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, sessionOpen, config.continuousScan, notify],
  );

  const submitInput = () => {
    const value = codeInput;
    setCodeInput('');
    if (value.trim()) handleScan(value, 'input');
    focusInput();
  };

  const openQuantity = (meta: QuantityTarget | null, mode: 'set' | 'delta') => {
    if (!meta) return;
    setQuantityTarget(meta);
    setQuantityMode(mode);
    setQuantityOpen(true);
  };

  const submitMovement = async (draft: MovementDraft) => {
    try {
      const movement = await store.addMovement({
        sessionId: session.id,
        sku: draft.product.sku,
        skuName: draft.product.name,
        delta: draft.delta,
        kind: draft.kind,
        note: draft.note || undefined,
      });
      if (!movement) return;
      notify(
        'warn',
        `Movimiento registrado · ${formatDelta(draft.delta)} ${draft.product.name}`,
        'El stock teórico de la sesión quedó ajustado.',
      );
      toast.success('Movimiento registrado', `${formatDelta(draft.delta)} ${draft.product.name}`);
      focusInput();
    } catch (caught) {
      toast.error('No se pudo registrar el movimiento', caught instanceof Error ? caught.message : String(caught));
    }
  };

  if (!sessionOpen) {
    return (
      <div className="space-y-4">
        <Card className="p-6 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning">
            <ClipboardCheck className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-ink">Este conteo está cerrado</h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            Los resultados quedaron registrados. Puedes revisar la cuadratura, archivarlos en Google
            Sheets o reabrir la sesión si necesitas seguir contando.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              icon={<ListChecks className="h-4 w-4" />}
            >
              Ver cuadratura
            </Button>
            <Button
              variant="secondary"
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'settings' })}
              icon={<Equal className="h-4 w-4" />}
            >
              Reabrir
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className={cn('space-y-3', config.simpleMode && 'pb-24 sm:pb-0')}>
      {flash ? (
        <div
          key={flash.key}
          className={cn(
            'rise flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5',
            flash.kind === 'ok' && 'border-success/25 bg-success-soft text-success',
            flash.kind === 'warn' && 'border-warning/30 bg-warning-soft text-warning',
            flash.kind === 'error' && 'border-danger/25 bg-danger-soft text-danger',
          )}
        >
          {flash.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold Leading-tight">{flash.title}</p>
            {flash.detail ? <p className="mt-0.5 text-[11px] opacity-90">{flash.detail}</p> : null}
          </div>
        </div>
      ) : null}

      <div className="relative sm:hidden">
        <InlineScanner
          enabled={mobileCamera}
          onScan={(code) => handleScan(code, 'camera')}
          initialFacing={config.cameraFacing}
          paused={scannerPaused}
          onPausedChange={setScannerPaused}
        />
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitInput();
        }}
        className="relative mt-2 flex gap-2 sm:max-w-md mx-auto"
      >
        <div className="relative flex-1">
          <Barcode className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-brand" />
          <input
            ref={inputRef}
            value={codeInput}
            onChange={(event) => setCodeInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitInput();
              }
              if (event.key === 'Tab') {
                event.preventDefault();
                submitInput();
              }
            }}
            placeholder={keyboardEnabled ? 'Escanea o escribe el código…' : 'Escanea con la pistola láser…'}
            autoFocus
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            inputMode={keyboardEnabled ? 'text' : 'none'}
            aria-label="Código de barras"
            className="h-12 w-full rounded-2xl border-2 border-brand/30 bg-surface pl-11 pr-10 text-base font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 sm:h-14"
          />
          {codeInput ? (
            <button
              type="button"
              onClick={() => {
                setCodeInput('');
                focusInput();
              }}
              aria-label="Limpiar código"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            >
              ×
            </button>
          ) : (
            <span className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand/50" />
          )}
        </div>
        <Button
          type="button"
          size="xl"
          onClick={() => setScannerOpen(true)}
          aria-label="Abrir cámara"
           className="shrink-0 px-4 sm:hidden"
          icon={<Camera className="h-5 w-5" />}
        >
          <span className="hidden sm:inline">Cámara</span>
        </Button>
        <Button
          type="submit"
          size="xl"
          variant="secondary"
           className="hidden shrink-0 px-4 sm:inline-flex"
          icon={<ArrowUp className="h-4 w-4 rotate-45" />}
        >
          Sumar
        </Button>
      </form>

      <div className={cn('space-y-3.5 sm:hidden', config.simpleMode && 'max-sm:hidden')}>
        <div className="flex items-center justify-between px-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-muted">Contados</p>
          <p className="tabular text-sm font-bold text-ink">{formatNumber(skuCount)} SKU · {formatNumber(units)} unidades</p>
        </div>

        {!blind && session.hasTheoretical ? (
          <div className="px-2 py-2 rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold uppercase tracking-wide text-muted">Avance</span>
              <Badge tone={progress !== null && progress >= 1 ? 'success' : 'brand'} className="text-xs">
                {formatNumber(units)} / {formatNumber(session.expectedTotal)}
              </Badge>
            </div>
            <Progress value={progress ?? 0} tone={progress !== null && progress >= 1 ? 'success' : 'brand'} className="mt-1.5" />
          </div>
        ) : null}

        {countedRows.length > 0 ? (
          <div className="no-scrollbar max-h-[400px] overflow-y-auto px-2 pb-1">
            <ul className="space-y-1">
              {countedRows.map((row) => (
                <li
                  key={row.sku}
                  className={cn(
                    'flex items-center gap-2 border-b border-line px-0.5 py-2',
                    row.sku === lastEvent?.sku && 'bg-info-soft/40',
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs font-bold text-ink">{row.barcode || row.sku}</p>
                    <p className="truncate text-[10px] uppercase text-muted">{row.name}</p>
                    {row.location ? (
                      <p className="truncate text-[9px] text-muted">{row.location}</p>
                    ) : null}
                  </div>
                  <Button
                    variant="secondary"
                    size="lg"
                    className="h-10 w-10 shrink-0 rounded-xl bg-info p-0 text-lg hover:bg-info/90"
                    onClick={() => void applyDelta(row, -1, 'adjust', row.barcode, 'Resta manual')}
                    aria-label={`Restar una unidad a ${row.name}`}
                    disabled={row.qty <= 0}
                  >
                    −
                  </Button>
                  <button
                    type="button"
                    onClick={() => openQuantity({ sku: row.sku, name: row.name, barcode: row.barcode, unit: row.unit, current: row.qty }, 'set')}
                    className="flex h-10 w-14 shrink-0 items-center justify-center rounded-xl border border-info/50 bg-surface text-lg font-bold text-info"
                    aria-label={`Editar cantidad de ${row.name}`}
                  >
                    {formatNumber(row.qty)}
                  </button>
                  <Button
                    variant="primary"
                    size="lg"
                    className="h-10 w-10 shrink-0 rounded-xl bg-info p-0 text-lg hover:bg-info/90"
                    onClick={() => void applyDelta(row, 1, 'manual', row.barcode, 'Suma manual')}
                    aria-label={`Sumar una unidad a ${row.name}`}
                  >
                    +
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="px-4 py-6 rounded-2xl border border-dashed border-line bg-surface-2/50 text-center">
            <ScanLine className="mx-auto h-8 w-8 text-brand" />
            <h3 className="mt-2 text-sm font-bold text-ink">Listo para el primer escaneo</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Apunta la cámara al código o escríbelo abajo. Cada lectura se guarda al instante.
            </p>
          </div>
        )}
      </div>

      {config.simpleMode ? (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface px-3 pb-4 pt-2 shadow-[0_-8px_24px_-18px_rgb(15_23_42/0.35)] backdrop-blur-md sm:hidden">
          <div className="mx-auto flex max-w-md items-center gap-1.5">
            <Button
              variant="secondary"
              size="lg"
              className="h-12 min-w-0 flex-1 rounded-xl bg-info px-2 hover:bg-info/90"
              onClick={() => {
                setKeyboardEnabled(true);
                focusInput();
              }}
              icon={<Keyboard className="h-5 w-5" />}
              aria-label="Escribir código"
            >
              <span className="text-xs">Escribir</span>
            </Button>
            <Button
              variant={scannerPaused ? 'warning' : 'secondary'}
              size="lg"
              className="h-12 w-12 shrink-0 rounded-full p-0"
              onClick={() => setScannerPaused((value) => !value)}
              icon={scannerPaused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
              aria-label={scannerPaused ? 'Reanudar cámara' : 'Pausar cámara'}
            >
              <span className="sr-only">{scannerPaused ? 'Reanudar' : 'Pausar'}</span>
            </Button>
            <Button
              variant="success"
              size="lg"
              className="h-12 min-w-0 flex-1 rounded-xl bg-success px-2 hover:bg-success/90"
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              icon={<CheckCircle2 className="h-4 w-4" />}
              aria-label="Finalizar conteo"
            >
              <span className="text-xs">Finalizar</span>
            </Button>
          </div>
        </div>
      ) : null}

      <QuantityModal
        open={quantityOpen}
        onClose={() => {
          setQuantityOpen(false);
          focusInput();
        }}
        product={quantityTarget}
        initialMode={quantityMode}
        showExpected={!blind}
        onSet={(target) => {
          if (!quantityTarget) return;
          void store
            .setCountedQuantity(
              session.id,
              { sku: quantityTarget.sku, skuName: quantityTarget.name, barcode: quantityTarget.barcode },
              target,
            )
            .then((event) => {
              if (!event) return;
              notify(
                'ok',
                `Cantidad fijada: ${formatNumber(target)}`,
                `${quantityTarget.name}${quantityTarget.unit ? ` · ${quantityTarget.unit}` : ''}`,
              );
              focusInput();
            })
            .catch((caught) => notify('error', 'No se pudo fijar la cantidad', String(caught)));
        }}
        onDelta={(delta) => {
          if (!quantityTarget) return;
          void applyDelta(
            { sku: quantityTarget.sku, name: quantityTarget.name, barcode: quantityTarget.barcode, unit: quantityTarget.unit },
            delta,
            'adjust',
            quantityTarget.barcode,
            'Ajuste manual de cantidad',
          );
        }}
      />

      <MovementModal
        open={movementOpen}
        onClose={() => {
          setMovementOpen(false);
          focusInput();
        }}
        session={session}
        products={products}
        movements={sessionMovements}
        showExpected={!blind}
        onSubmit={(draft) => void submitMovement(draft)}
      />

      <ScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(code) => handleScan(code, 'camera')}
      />

      <UnknownBarcodeModal
        open={Boolean(unknownCode)}
        code={unknownCode ?? ''}
        onClose={() => setUnknownCode(null)}
        onSearchProduct={() => {
          setUnknownCode(null);
          setPickerOpen(true);
        }}
        onCountUnknown={() => {
          const code = unknownCode ?? '';
          setUnknownCode(null);
          void applyDelta(
            { sku: `NC-${code}`, name: code, barcode: code, unit: undefined },
            1,
            'scan',
            code,
            'Código no catalogado',
          );
        }}
      />
    </div>
  );
}
