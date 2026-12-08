import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Barcode,
  Calculator,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Equal,
  Eye,
  EyeOff,
  History,
  Keyboard,
  ListChecks,
  MapPin,
  Minus,
  MoreHorizontal,
  Pause,
  Play,
  PackageSearch,
  Plus,
  QrCode,
  Repeat2,
  RotateCcw,
  ScanLine,
  Search,
  Sparkles,
  TriangleAlert,
  Undo2,
  Users,
  Zap,
} from 'lucide-react';
import { Card, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { StatCard } from '../ui/StatCard';
import { Progress } from '../ui/Progress';
import { ScannerModal } from '../ScannerModal';
import { ProductPicker } from '../ProductPicker';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { UnknownBarcodeModal } from '../UnknownBarcodeModal';
import { InlineScanner } from '../InlineScanner';
import { useApp, store } from '../../store/appStore';
import type { CatalogProduct, CountEvent, CountSession } from '../../types';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../../lib/barcode';
import { aggregateEvents, formatDelta } from '../../lib/aggregation';
import { feedback } from '../../lib/feedback';
import { go } from '../../lib/router';
import { formatNumber, relativeTime } from '../../lib/format';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';

type Flash = {
  key: number;
  kind: 'ok' | 'warn' | 'error';
  title: string;
  detail?: string;
};

const KIND_LABEL: Record<CountEvent['kind'], string> = {
  scan: 'Escaneo',
  manual: 'Manual',
  adjust: 'Ajuste',
};

export function CountScreen({ session }: { session: CountSession }) {
  const state = useApp();
  const { config, products } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const [codeInput, setCodeInput] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [keyboardEnabled, setKeyboardEnabled] = useState(
    () => typeof window === 'undefined' || !window.matchMedia('(pointer: coarse)').matches,
  );
  const [mobileCamera, setMobileCamera] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  );
  const [scannerPaused, setScannerPaused] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerCode, setPickerCode] = useState('');
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [quantityOpen, setQuantityOpen] = useState(false);
  const [quantityTarget, setQuantityTarget] = useState<QuantityTarget | null>(null);
  const [quantityMode, setQuantityMode] = useState<'set' | 'delta'>('set');
  const [movementOpen, setMovementOpen] = useState(false);
  const [movementProduct, setMovementProduct] = useState<CatalogProduct | null>(null);
  const [activeSku, setActiveSku] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [locationIndex, setLocationIndex] = useState(0);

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
  const movementTotal = sessionMovements.reduce((sum, movement) => sum + movement.delta, 0);
  const effectiveExpected = session.expectedTotal + movementTotal;

  const lastEvent = sessionEvents.length > 0 ? sessionEvents[sessionEvents.length - 1] : null;
  const rowSku = activeSku ?? lastEvent?.sku ?? null;
  const product = rowSku ? index.bySku.get(rowSku.toUpperCase()) ?? products.find((item) => item.sku === rowSku) : undefined;
  const activeTotal = rowSku ? totals.get(rowSku)?.qty ?? 0 : 0;
  const activeExpected = rowSku ? Number(session.expected[rowSku] ?? 0) : 0;
  const activeMovement = rowSku
    ? sessionMovements
        .filter((movement) => movement.sku === rowSku)
        .reduce((sum, movement) => sum + movement.delta, 0)
    : 0;
  const activeMeta: QuantityTarget | null = rowSku
    ? {
        sku: rowSku,
        name: product?.name ?? totals.get(rowSku)?.name ?? rowSku,
        barcode: product?.barcodes[0] ?? totals.get(rowSku)?.barcode ?? '',
        unit: product?.unit,
        current: activeTotal,
        expected: session.hasTheoretical ? activeExpected + activeMovement : undefined,
      }
    : null;
  const hasActiveTheoretical =
    !blind &&
    session.hasTheoretical &&
    Boolean(rowSku && Object.prototype.hasOwnProperty.call(session.expected, rowSku));
  const theoreticalTarget = activeExpected + activeMovement;

  const progress =
    session.hasTheoretical && session.expectedTotal > 0
      ? Math.min(1, units / session.expectedTotal)
      : null;
  const expectedSkus = Object.keys(session.expected).length;
  const coveredSkus = useMemo(() => {
    if (expectedSkus === 0) return 0;
    return [...totals.entries()].filter(([sku, total]) => total.qty > 0 && sku in session.expected).length;
  }, [totals, expectedSkus, session.expected]);

  const contributors = useMemo(() => {
    const map = new Map<string, number>();
    for (const event of sessionEvents) {
      map.set(event.userName, (map.get(event.userName) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [sessionEvents]);

  const recent = useMemo(
    () => [...sessionEvents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 7),
    [sessionEvents],
  );
  const locations = useMemo(() => {
    const values = new Set<string>();
    if (session.location) values.add(session.location);
    for (const product of products) {
      if (session.expected[product.sku] !== undefined && product.location) values.add(product.location);
    }
    return [...values];
  }, [products, session.expected, session.location]);
  const currentLocation = locations[locationIndex % Math.max(locations.length, 1)] ?? session.location ?? 'Sin ubicación';
  const countedRows = useMemo(
    () => {
      const firstSeen = new Map<string, number>();
      sessionEvents.forEach((event, position) => {
        if (!firstSeen.has(event.sku)) firstSeen.set(event.sku, position);
      });
      return [...totals.entries()]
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
        });
    },
    [index, products, sessionEvents, totals],
  );
  const unknownEvents = useMemo(
    () =>
      sessionEvents.filter(
        (event) => event.sku.startsWith('NC-') || event.note === 'Código no catalogado',
      ),
    [sessionEvents],
  );
  const unknownSkus = new Set(unknownEvents.map((event) => event.sku)).size;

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
      setActiveSku(meta.sku);
      const total = (totals.get(meta.sku)?.qty ?? 0) + delta;
      notify(
        delta > 0 ? 'ok' : 'warn',
        `${formatDelta(delta)} ${meta.name}`,
        `Total contado: ${formatNumber(total)}${meta.unit ? ` ${meta.unit}` : ''}${
          !blind && kind !== 'scan' ? ' · movimiento de ajuste' : ''
        }`,
      );
      focusInput();
    } catch (caught) {
      notify('error', 'No se pudo registrar', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const matchTheoretical = async () => {
    if (!activeMeta || !hasActiveTheoretical) return;
    const delta = theoreticalTarget - activeTotal;
    if (delta === 0) {
      notify('ok', 'Ya coincide con el teórico', `Cantidad actual: ${formatNumber(activeTotal)}.`);
      return;
    }
    await applyDelta(
      activeMeta,
      delta,
      'adjust',
      activeMeta.barcode,
      'Igualar cantidad al teórico',
    );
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

  const openMovement = (nextProduct: CatalogProduct | null) => {
    setMovementProduct(nextProduct);
    setMovementOpen(true);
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

  const undoLast = async () => {
    const event = await store.undoLastEvent(session.id);
    if (event) {
      notify('warn', `Lectura anulada · ${event.skuName}`, `Se revirtió ${formatDelta(-event.delta)}.`);
      toast.success('Última lectura anulada');
      focusInput();
    } else {
      toast.info('No hay lecturas para anular');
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
              icon={<RotateCcw className="h-4 w-4" />}
            >
              Reabrir o archivar
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className={cn('space-y-3.5', config.simpleMode && 'pb-24 sm:pb-0')}>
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

      <div className="flex items-center gap-2 overflow-x-auto max-sm:mb-2 max-sm:rounded-xl max-sm:bg-surface-2 max-sm:p-1.5 sm:hidden">
        <button
          type="button"
          className="inline-flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-surface px-3 py-2 text-left text-xs font-semibold text-muted"
          onClick={() => notify('ok', 'Ubicación activa', currentLocation)}
        >
          <MapPin className="h-4 w-4 shrink-0 text-info" />
          <span className="truncate">{currentLocation || 'Sin ubicación'}</span>
        </button>
        <button
          type="button"
          className="shrink-0 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-bold text-muted"
          onClick={() => setLocationIndex((value) => (value + 1) % Math.max(locations.length, 1))}
          aria-label="Siguiente ubicación"
        >
          Siguiente
        </button>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-bold text-muted">
          <span className="h-2 w-2 rounded-full bg-success" />
          SYNC
        </span>
      </div>

      <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="space-y-3.5">
          <Card className="overflow-hidden">
            <div className="relative border-b border-line bg-gradient-to-br from-brand-soft/70 via-surface to-surface px-4 py-4 max-sm:bg-surface max-sm:px-3 max-sm:py-2.5 sm:px-5">
              <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-brand/10 blur-2xl" />
              <div className="relative flex flex-wrap items-center justify-between gap-2 max-sm:hidden">
                <div className="flex items-center gap-2">
                  <span className="pulse-ring flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-on-brand max-sm:bg-white max-sm:text-[#8f1d16]">
                    <ScanLine className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <p className="text-sm font-bold tracking-tight text-ink max-sm:text-white">Punto de escaneo</p>
                    <p className="text-[11px] text-muted max-sm:text-white/75">
                      {keyboardEnabled ? 'Cámara, teclado o lector láser' : 'Lector láser listo · teclado desactivado'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                   <Badge tone={inputFocused ? 'success' : 'neutral'} dot className="max-sm:border-white/20 max-sm:bg-white/10 max-sm:text-white">
                    {inputFocused ? 'Lector activo' : 'Toca para activar'}
                  </Badge>
                  {blind ? (
                     <Badge tone="warning" icon={<EyeOff className="h-3 w-3" />} className="max-sm:border-white/20 max-sm:bg-white/10 max-sm:text-white">
                      Ciego
                    </Badge>
                  ) : (
                     <Badge tone="info" icon={<Eye className="h-3 w-3" />} className="max-sm:border-white/20 max-sm:bg-white/10 max-sm:text-white">
                      Guiado
                    </Badge>
                  )}
                </div>
              </div>

              <div className="mb-3 grid grid-cols-3 gap-1.5 sm:hidden">
                <div className="rounded-xl bg-surface px-2.5 py-2">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Items</p>
                  <p className="tabular mt-0.5 text-lg font-black text-ink">{formatNumber(skuCount)}</p>
                </div>
                <div className="rounded-xl bg-surface px-2.5 py-2">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Unidades</p>
                  <p className="tabular mt-0.5 text-lg font-black text-ink">{formatNumber(units)}</p>
                </div>
                <div className="min-w-0 rounded-xl bg-surface px-2.5 py-2">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-muted">Última</p>
                  <p className="mt-0.5 truncate text-xs font-bold text-ink">
                    {lastEvent ? relativeTime(lastEvent.createdAt) : '—'}
                  </p>
                </div>
              </div>

              <div className="mt-3 max-sm:mt-0">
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
                className="relative mt-3 flex gap-2 max-sm:mt-2"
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
                    onFocus={() => setInputFocused(true)}
                    onBlur={() => setInputFocused(false)}
                    placeholder={keyboardEnabled ? 'Escanea o escribe el código…' : 'Escanea con la pistola láser…'}
                    autoFocus
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    inputMode={keyboardEnabled ? 'text' : 'none'}
                    aria-label="Código de barras"
                    className="h-14 w-full rounded-2xl border-2 border-brand/30 bg-surface pl-11 pr-10 text-base font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 max-sm:h-11 max-sm:rounded-xl"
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
                    <Zap className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand/50" />
                  )}
                </div>
                <button
                  type="button"
                  className="h-11 shrink-0 rounded-xl border border-line bg-surface px-4 text-sm font-bold text-ink sm:hidden"
                  aria-label="Multiplicador de escaneo: una unidad"
                  title="Cada escaneo suma una unidad"
                >
                  ×1
                </button>
                <Button
                  type="button"
                  size="xl"
                  onClick={() => setScannerOpen(true)}
                  aria-label="Abrir cámara"
                   className="shrink-0 px-4 max-sm:hidden"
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

              <div className="no-scrollbar mt-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto max-sm:mt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setKeyboardEnabled((value) => !value);
                    focusInput();
                  }}
                   className={cn(
                     'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition',
                    keyboardEnabled
                      ? 'border-brand/30 bg-brand-soft text-brand-strong dark:text-brand'
                      : 'border-line bg-surface text-muted hover:text-ink',
                  )}
                >
                  <Keyboard className="h-3 w-3" />
                  {keyboardEnabled ? 'Teclado activo' : 'Activar teclado'}
                </button>
                <button
                  type="button"
                  onClick={() => setMoreActionsOpen((value) => !value)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition sm:hidden',
                    moreActionsOpen
                      ? 'border-brand/30 bg-brand-soft text-brand-strong dark:text-brand'
                      : 'border-line bg-surface text-muted hover:text-ink',
                  )}
                  aria-expanded={moreActionsOpen}
                >
                  <MoreHorizontal className="h-3 w-3" />
                  Más acciones
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickerCode('');
                    setPickerOpen(true);
                  }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[10px] font-semibold text-muted transition hover:text-ink',
                      !moreActionsOpen && 'max-sm:hidden',
                    )}
                >
                  <Search className="h-3 w-3" /> Buscar producto
                </button>
                <button
                  type="button"
                  onClick={() => openMovement(product ?? null)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[10px] font-semibold text-muted transition hover:text-ink',
                      !moreActionsOpen && 'max-sm:hidden',
                    )}
                >
                  <Repeat2 className="h-3 w-3" /> Movimiento de stock
                </button>
                {!inputFocused ? (
                  <button
                    type="button"
                    onClick={focusInput}
                     className={cn(
                       'inline-flex items-center gap-1 rounded-lg border border-warning/30 bg-warning-soft px-2 py-1 text-[10px] font-semibold text-warning',
                       !moreActionsOpen && 'max-sm:hidden',
                     )}
                  >
                    <QrCode className="h-3 w-3" /> Reactivar lector
                  </button>
                ) : null}
              </div>
            </div>

            <div className="p-4 sm:p-5 max-sm:hidden">
              {activeMeta ? (
                <div className="rise" key={`${activeMeta.sku}-${activeTotal}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-brand">
                        Último producto
                      </p>
                      <h2 className="mt-1 line-clamp-2 text-lg font-bold leading-snug tracking-tight text-ink sm:text-xl">
                        {activeMeta.name}
                      </h2>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted">
                        <span className="font-mono font-semibold">{activeMeta.sku}</span>
                        {activeMeta.barcode ? (
                          <span className="inline-flex items-center gap-1">
                            <Barcode className="h-3 w-3" /> {activeMeta.barcode}
                          </span>
                        ) : null}
                        {product?.location ? <span>{product.location}</span> : null}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                        Contado
                      </p>
                      <p className="tabular text-4xl font-black leading-none tracking-tight text-ink">
                        {formatNumber(activeTotal)}
                      </p>
                      <p className="text-[10px] font-medium text-muted">{activeMeta.unit ?? 'unidades'}</p>
                    </div>
                  </div>

                  {!blind && session.hasTheoretical ? (
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <div className="rounded-xl border border-line bg-surface-2 px-2.5 py-2">
                        <p className="text-[9px] font-semibold uppercase tracking-wide text-muted">
                          Teórico
                        </p>
                        <p className="tabular text-sm font-bold text-ink">
                          {formatNumber(activeExpected)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-line bg-surface-2 px-2.5 py-2">
                        <p className="text-[9px] font-semibold uppercase tracking-wide text-muted">
                          Movimientos
                        </p>
                        <p className={cn('tabular text-sm font-bold', activeMovement === 0 ? 'text-ink' : activeMovement < 0 ? 'text-danger' : 'text-success')}>
                          {formatDelta(activeMovement)}
                        </p>
                      </div>
                      <div
                        className={cn(
                          'rounded-xl border px-2.5 py-2',
                          activeTotal - (activeExpected + activeMovement) === 0
                            ? 'border-success/25 bg-success-soft'
                            : activeTotal - (activeExpected + activeMovement) < 0
                              ? 'border-danger/25 bg-danger-soft'
                              : 'border-warning/25 bg-warning-soft',
                        )}
                      >
                        <p className="text-[9px] font-semibold uppercase tracking-wide text-muted">
                          Diferencia
                        </p>
                        <p
                          className={cn(
                            'tabular text-sm font-bold',
                            activeTotal - (activeExpected + activeMovement) === 0
                              ? 'text-success'
                              : activeTotal - (activeExpected + activeMovement) < 0
                                ? 'text-danger'
                                : 'text-warning',
                          )}
                        >
                          {formatDelta(activeTotal - (activeExpected + activeMovement))}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-warning/20 bg-warning-soft/60 px-3 py-2 text-[11px] text-warning">
                      <EyeOff className="h-3.5 w-3.5 shrink-0" />
                      Conteo a ciegas: el stock teórico y la diferencia se muestran en la cuadratura.
                    </div>
                  )}

                     <div className={cn(
                       'mt-3 hidden grid-cols-[52px_minmax(0,1fr)_52px] items-center gap-2 max-sm:grid',
                     )}>
                     <Button
                       variant="danger"
                       size="lg"
                       className="h-12 w-12 rounded-full p-0"
                       onClick={() => void applyDelta(activeMeta, -1, 'adjust', activeMeta.barcode, 'Resta manual')}
                       icon={<Minus className="h-5 w-5" />}
                       aria-label="Restar una unidad"
                       disabled={activeTotal <= 0}
                     />
                     <button
                       type="button"
                       onClick={() => openQuantity(activeMeta, 'set')}
                       className="flex h-12 min-w-0 items-center justify-center gap-1 rounded-xl border border-line bg-surface-2 px-2 text-ink transition active:scale-[0.98]"
                       aria-label={`Editar cantidad, ${formatNumber(activeTotal)} ${activeMeta.unit ?? 'unidades'}`}
                     >
                       <span className="tabular truncate text-2xl font-bold">{formatNumber(activeTotal)}</span>
                       <span className="truncate text-[10px] text-muted">{activeMeta.unit ?? 'unidades'}</span>
                     </button>
                     <Button
                       variant="success"
                       size="lg"
                       className="h-12 w-12 rounded-full p-0"
                       onClick={() => void applyDelta(activeMeta, 1, 'manual', activeMeta.barcode, 'Suma manual')}
                       icon={<Plus className="h-5 w-5" />}
                       aria-label="Sumar una unidad"
                      />
                    </div>
                    {hasActiveTheoretical ? (
                      <Button
                        size="sm"
                        block
                        variant="secondary"
                        className="mt-2 sm:hidden"
                        onClick={() => void matchTheoretical()}
                        icon={<Equal className="h-3.5 w-3.5" />}
                      >
                        Igualar al teórico · {formatNumber(theoreticalTarget)}
                      </Button>
                    ) : null}

                   <div className="mt-3 grid grid-cols-2 gap-2 max-sm:hidden sm:grid-cols-4">
                    <Button
                      variant="danger"
                      size="lg"
                      onClick={() => void applyDelta(activeMeta, -1, 'adjust', activeMeta.barcode, 'Resta manual')}
                      icon={<Minus className="h-5 w-5" />}
                      disabled={activeTotal <= 0}
                    >
                      Restar 1
                    </Button>
                    <Button
                      variant="success"
                      size="lg"
                      onClick={() => void applyDelta(activeMeta, 1, 'manual', activeMeta.barcode, 'Suma manual')}
                      icon={<Plus className="h-5 w-5" />}
                    >
                      Sumar 1
                    </Button>
                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={() => openQuantity(activeMeta, 'set')}
                      icon={<Equal className="h-4 w-4" />}
                    >
                      Fijar
                    </Button>
                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={() => openQuantity(activeMeta, 'delta')}
                      icon={<Calculator className="h-4 w-4" />}
                    >
                      Cantidad
                    </Button>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {hasActiveTheoretical ? (
                      <Button
                        size="sm"
                        variant="soft"
                        className="max-sm:hidden"
                        onClick={() => void matchTheoretical()}
                        icon={<Equal className="h-3.5 w-3.5" />}
                      >
                        Igualar al teórico · {formatNumber(theoreticalTarget)}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="soft"
                      onClick={() => void applyDelta(activeMeta, 1, 'manual', activeMeta.barcode, 'Repetición rápida')}
                      icon={<Zap className="h-3.5 w-3.5" />}
                    >
                      Repetir +1
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void undoLast()}
                      icon={<Undo2 className="h-3.5 w-3.5" />}
                      disabled={sessionEvents.length === 0}
                    >
                      Deshacer última
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-sm:hidden"
                      onClick={() => openMovement(product ?? null)}
                      icon={<Repeat2 className="h-3.5 w-3.5" />}
                    >
                      Venta / ingreso
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl border border-dashed border-brand/40 bg-brand-soft/50 text-brand">
                    <ScanLine className="h-7 w-7" />
                    <span className="absolute inset-0 rounded-2xl border border-brand/20 pulse-ring" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-ink">Listo para el primer escaneo</h3>
                  <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-muted">
                    Apunta la cámara al código, usa la pistola de tu PDA o busca el producto
                    manualmente. Cada lectura se guarda al instante.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" onClick={() => setScannerOpen(true)} icon={<Camera className="h-4 w-4" />}>
                      Abrir cámara
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setPickerCode('');
                        setPickerOpen(true);
                      }}
                      icon={<PackageSearch className="h-4 w-4" />}
                    >
                      Buscar producto
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>

          <div className={cn('grid grid-cols-2 gap-2.5 sm:grid-cols-4', config.simpleMode && 'max-sm:hidden')}>
            <StatCard
              label="Unidades"
              value={formatNumber(units)}
              hint="En esta sesión"
              icon={<ScanLine className="h-4 w-4" />}
              tone="brand"
              compact
            />
            <StatCard
              label="SKUs"
              value={formatNumber(skuCount)}
              hint={`${formatNumber(expectedSkus)} en alcance`}
              icon={<ListChecks className="h-4 w-4" />}
              tone="info"
              compact
            />
            <StatCard
              label="Cobertura"
              value={expectedSkus > 0 ? `${Math.round((coveredSkus / expectedSkus) * 100)}%` : '—'}
              hint={`${coveredSkus}/${expectedSkus} SKU`}
              icon={<Sparkles className="h-4 w-4" />}
              tone={coveredSkus >= expectedSkus ? 'success' : 'warning'}
              compact
            />
            <StatCard
              label="Movimientos"
              value={formatDelta(movementTotal)}
              hint={
                movementTotal === 0
                  ? 'Sin cambios de stock'
                  : movementTotal < 0
                    ? 'Stock teórico reducido'
                    : 'Stock teórico aumentado'
              }
              icon={<Repeat2 className="h-4 w-4" />}
              tone={movementTotal === 0 ? 'neutral' : movementTotal < 0 ? 'danger' : 'success'}
              compact
            />
          </div>
          <div className="sm:hidden">
            <div className="flex items-center gap-2 border-y border-line px-1 py-2 text-[11px] font-semibold text-muted">
              <span className="h-2 w-2 rounded-full bg-info" />
              {blind ? 'Conteo a ciegas' : 'Conteo guiado'}
              <span className="ml-auto">{formatNumber(sessionEvents.length)} lecturas</span>
            </div>
            <div className="no-scrollbar max-h-[360px] overflow-y-auto">
              {countedRows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-3 py-8 text-center text-[11px] text-muted">
                  Escanea un producto para comenzar.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {countedRows.map((row) => (
                    <li
                      key={row.sku}
                      className={cn(
                        'flex items-center gap-2 border-b border-line px-0.5 py-3',
                        row.sku === lastEvent?.sku && 'bg-info-soft/40',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-sm font-bold text-ink">{row.barcode || row.sku}</p>
                        <p className="truncate text-[11px] uppercase text-muted">{row.name}</p>
                        {row.sku === lastEvent?.sku ? <Badge tone="info" className="mt-1">Último</Badge> : null}
                      </div>
                      <Button
                        variant="secondary"
                        size="lg"
                        className="h-12 w-12 shrink-0 rounded-xl p-0 text-lg"
                        onClick={() => void applyDelta(row, -1, 'adjust', row.barcode, 'Resta manual')}
                        aria-label={`Restar una unidad a ${row.name}`}
                        disabled={row.qty <= 0}
                      >
                        −
                      </Button>
                      <button
                        type="button"
                        onClick={() => openQuantity({ sku: row.sku, name: row.name, barcode: row.barcode, unit: row.unit, current: row.qty }, 'set')}
                        className="flex h-12 w-14 shrink-0 items-center justify-center rounded-xl border border-info/50 bg-surface text-xl font-bold text-info"
                        aria-label={`Editar cantidad de ${row.name}`}
                      >
                        {formatNumber(row.qty)}
                      </button>
                      <Button
                        variant="primary"
                        size="lg"
                        className="h-12 w-12 shrink-0 rounded-xl bg-info p-0 text-lg hover:bg-info/90"
                        onClick={() => void applyDelta(row, 1, 'manual', row.barcode, 'Suma manual')}
                        aria-label={`Sumar una unidad a ${row.name}`}
                      >
                        +
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {unknownEvents.length > 0 ? (
            <div className="flex items-center gap-3 rounded-2xl border border-warning/30 bg-warning-soft px-3.5 py-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-warning text-white">
                <TriangleAlert className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-ink">
                  {unknownSkus} código{unknownSkus === 1 ? '' : 's'} no catalogado{unknownSkus === 1 ? '' : 's'}
                </p>
                <p className="mt-0.5 text-[10px] leading-relaxed text-muted">
                  {unknownEvents.length} hallazgo{unknownEvents.length === 1 ? '' : 's'} registrado{unknownEvents.length === 1 ? '' : 's'} para revisar.
                </p>
              </div>
              <Button
                size="sm"
                variant="warning"
                onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              >
                Revisar
              </Button>
            </div>
          ) : null}
        </div>

        <div className={cn('space-y-3.5', config.simpleMode && 'max-sm:hidden')}>
          {!blind && session.hasTheoretical ? (
            <Card className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                    Avance del conteo
                  </p>
                  <p className="tabular text-2xl font-black leading-none text-ink">
                    {progress !== null ? Math.round(progress * 100) : 0}%
                  </p>
                </div>
                <Badge tone={progress !== null && progress >= 1 ? 'success' : 'brand'}>
                  {formatNumber(units)} / {formatNumber(session.expectedTotal)}
                </Badge>
              </div>
              <Progress value={progress ?? 0} tone={progress !== null && progress >= 1 ? 'success' : 'brand'} className="mt-2.5" />
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                {effectiveExpected !== session.expectedTotal
                  ? `El stock teórico se ajustó a ${formatNumber(effectiveExpected)} por ${formatNumber(
                      sessionMovements.length,
                    )} movimiento${sessionMovements.length === 1 ? '' : 's'} en curso.`
                  : 'El avance compara unidades contadas contra el stock teórico congelado al iniciar.'}
              </p>
            </Card>
          ) : (
            <Card className="p-4">
              <div className="flex items-center gap-2 text-warning">
                <EyeOff className="h-4 w-4" />
                <p className="text-xs font-bold">Conteo a ciegas</p>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                No verás el stock teórico ni las diferencias hasta abrir la cuadratura. Esto reduce
                el sesgo del conteo y hace la auditoría más confiable.
              </p>
              <Button
                variant="secondary"
                size="sm"
                block
                className="mt-2.5"
                onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
                icon={<ListChecks className="h-4 w-4" />}
              >
                Ir a cuadratura
              </Button>
            </Card>
          )}

          <Card>
            <CardHeader
              icon={<History className="h-4 w-4" />}
              title="Últimas lecturas"
              subtitle={`${formatNumber(sessionEvents.length)} evento${sessionEvents.length === 1 ? '' : 's'} en esta sesión`}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => go({ name: 'session', sessionId: session.id, tab: 'readings' })}
                >
                  Ver todas
                </Button>
              }
            />
            <div className="mt-2 px-2 pb-2">
              {recent.length === 0 ? (
                <p className="px-3 py-6 text-center text-[11px] text-muted">
                  Aún no hay lecturas. El historial aparecerá aquí.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {recent.map((event) => {
                    const delta = event.delta;
                    return (
                      <li
                        key={event.id}
                        className="flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-surface-2"
                      >
                        <span
                          className={cn(
                            'tabular flex h-7 min-w-9 items-center justify-center rounded-lg px-1 text-[11px] font-bold',
                            delta > 0 ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
                          )}
                        >
                          {formatDelta(delta)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-ink">
                            {event.skuName}
                          </span>
                          <span className="block truncate text-[10px] text-muted">
                            {event.userName} · {KIND_LABEL[event.kind]} · {relativeTime(event.createdAt)}
                          </span>
                        </span>
                        {event.note ? (
                          <span className="hidden max-w-[90px] truncate text-[9px] text-muted sm:block" title={event.note}>
                            {event.note}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Card>

          {contributors.length > 1 ? (
            <Card className="p-4">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-brand" />
                <p className="text-xs font-bold text-ink">Equipo en esta sesión</p>
              </div>
              <ul className="mt-2 space-y-1">
                {contributors.map(([name, count]) => (
                  <li key={name} className="flex items-center justify-between text-[11px]">
                    <span className="truncate text-ink">{name}</span>
                    <span className="tabular text-muted">{count} lecturas</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          focusInput();
        }}
        onScan={(code) => handleScan(code, 'camera')}
        continuous={config.continuousScan}
        initialFacing={config.cameraFacing}
      />

      <ProductPicker
        open={pickerOpen}
        onClose={() => {
          setPickerOpen(false);
          setPickerCode('');
          focusInput();
        }}
        products={products}
        scannedCode={pickerCode || undefined}
        title={pickerCode ? 'Asociar código a un producto' : 'Buscar producto'}
        subtitle={
          pickerCode
            ? 'Elige el producto correcto para esta lectura.'
            : 'Selecciona un producto para sumar, restar o fijar su cantidad.'
        }
        showExpected={!blind}
        onSelect={(selected) => {
          const meta: QuantityTarget = {
            sku: selected.sku,
            name: selected.name,
            barcode: pickerCode || selected.barcodes[0] || '',
            unit: selected.unit,
            current: totals.get(selected.sku)?.qty ?? 0,
            expected: session.hasTheoretical ? Number(session.expected[selected.sku] ?? 0) : undefined,
          };
          if (pickerCode) {
            const associatedCode = pickerCode;
            setPickerCode('');
            void store.associateBarcode(selected.sku, associatedCode);
            void applyDelta(
              { sku: selected.sku, name: selected.name, barcode: selected.barcodes[0] ?? associatedCode, unit: selected.unit },
              1,
              'scan',
              associatedCode,
              `Código leído asociado: ${associatedCode}`,
            );
            toast.success('Código asociado', `${associatedCode} → ${selected.name}`);
          } else {
            openQuantity(meta, 'delta');
          }
        }}
      />

      <UnknownBarcodeModal
        open={Boolean(unknownCode)}
        code={unknownCode ?? ''}
        onClose={() => setUnknownCode(null)}
        onSearchProduct={() => {
          const code = unknownCode;
          setUnknownCode(null);
          setPickerCode(code ?? '');
          setPickerOpen(true);
        }}
        onCountUnknown={() => {
          const code = unknownCode;
          if (!code) return;
          const sku = `NC-${code}`;
          setUnknownCode(null);
          void applyDelta(
            { sku, name: `No catalogado ${code}`, barcode: code },
            1,
            'manual',
            code,
            'Código no catalogado',
          );
          toast.info('Hallazgo registrado', 'Aparecerá en la cuadratura para revisión.');
        }}
      />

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
              setActiveSku(quantityTarget.sku);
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
        initialProduct={movementProduct}
        showExpected={!blind}
        onSubmit={(draft) => void submitMovement(draft)}
      />

      {config.simpleMode && activeMeta ? (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/95 px-3 pt-2 shadow-[0_-8px_24px_-18px_rgb(15_23_42/0.35)] backdrop-blur-md sm:hidden">
          <div className="mx-auto flex max-w-md items-center gap-2">
            <Button
              variant="secondary"
              size="lg"
              className="h-12 min-w-0 flex-1 rounded-xl px-2"
              onClick={() => {
                setKeyboardEnabled(true);
                focusInput();
              }}
              icon={<Keyboard className="h-4 w-4" />}
            >
              <span className="text-xs">Escribir código</span>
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
              className="h-12 min-w-0 flex-1 rounded-xl px-2"
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              icon={<CheckCircle2 className="h-4 w-4" />}
            >
              <span className="text-xs">Finalizar</span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
