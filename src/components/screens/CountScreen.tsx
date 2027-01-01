import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Barcode,
  Camera,
  ChevronDown,
  ClipboardCheck,
  Equal,
  Hash,
  Keyboard,
  ListChecks,
  Minus,
  MoreHorizontal,
  Plus,
  Printer,
  Repeat2,
  ScanLine,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Progress } from '../ui/Progress';
import { SwipeToDelete } from '../ui/SwipeToDelete';
import { useConfirm } from '../ui/Confirm';
import { ScannerModal } from '../ScannerModal';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { UnknownBarcodeModal } from '../UnknownBarcodeModal';
import { ProductPicker } from '../ProductPicker';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import { useApp, store } from '../../store/appStore';
import type { CatalogProduct, CountEvent, CountSession } from '../../types';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../../lib/barcode';
import { aggregateEvents, buildReconciliation, formatDelta } from '../../lib/aggregation';
import {
  allocateCountAcrossGuides,
  formatGuideAllocationHint,
} from '../../lib/thermalCountTicket';

const ThermalCountTicketModal = lazy(() =>
  import('../ThermalCountTicketModal').then((m) => ({ default: m.ThermalCountTicketModal })),
);
import { feedback } from '../../lib/feedback';
import { go } from '../../lib/router';
import { formatNumber } from '../../lib/format';
import { toast } from '../../lib/toast';
import { cn } from '../../lib/cn';
import { useIsTouchDevice } from '../../lib/useMediaQuery';

type InputSource = 'camera' | 'pda';

export function CountScreen({ session }: { session: CountSession }) {
  const state = useApp();
  const confirm = useConfirm();
  const { config, products } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice = useIsTouchDevice();

  const [inputSource, setInputSource] = useState<InputSource>(() =>
    isTouchDevice ? 'camera' : 'pda',
  );
  const [manualOpen, setManualOpen] = useState(() => !isTouchDevice);
  const [keyboardEnabled, setKeyboardEnabled] = useState(() => !isTouchDevice);
  const [codeInput, setCodeInput] = useState('');
  const [scannerPaused, setScannerPaused] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [pendingLearnCode, setPendingLearnCode] = useState<string | null>(null);
  const [quantityOpen, setQuantityOpen] = useState(false);
  const [quantityTarget, setQuantityTarget] = useState<QuantityTarget | null>(null);
  const [quantityMode, setQuantityMode] = useState<'set' | 'delta'>('set');
  const [movementOpen, setMovementOpen] = useState(false);
  const [activeSku, setActiveSku] = useState<string | null>(null);
  const [openSwipeSku, setOpenSwipeSku] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [flash, setFlash] = useState<ScannerFlashSignal | null>(null);
  const [pendingOpen, setPendingOpen] = useState(() => Object.keys(session.expected ?? {}).length <= 40);
  const [ticketOpen, setTicketOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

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
  const sessionMovements = useMemo(
    () => state.movements.filter((movement) => movement.sessionId === session.id),
    [state.movements, session.id],
  );

  const movementsBySku = useMemo(() => {
    const map = new Map<string, number>();
    for (const movement of sessionMovements) {
      map.set(movement.sku, (map.get(movement.sku) ?? 0) + movement.delta);
    }
    return map;
  }, [sessionMovements]);

  const lastEvent = sessionEvents.length > 0 ? sessionEvents[sessionEvents.length - 1] : null;

  const multiGuideSnapshot = useMemo(() => {
    const snap = state.sessionTransferMeta[session.id];
    return snap?.guides && snap.guides.length > 1 ? snap : null;
  }, [session.id, state.sessionTransferMeta]);

  const reconRows = useMemo(() => {
    if (!ticketOpen && !multiGuideSnapshot) return [];
    return buildReconciliation({
      session,
      products,
      events: sessionEvents,
      movements: sessionMovements,
    }).rows;
  }, [multiGuideSnapshot, products, session, sessionEvents, sessionMovements, ticketOpen]);

  const ticketRows = reconRows;

  const multiGuideAlloc = useMemo(() => {
    if (!multiGuideSnapshot) return null;
    return allocateCountAcrossGuides(multiGuideSnapshot, reconRows);
  }, [multiGuideSnapshot, reconRows]);

  const guideHintForSku = useCallback(
    (sku: string): string => {
      if (!multiGuideAlloc) return '';
      const refs = multiGuideAlloc.bySku.get(sku);
      if (!refs || refs.length === 0) return 'Sin guía';
      return formatGuideAllocationHint(refs);
    },
    [multiGuideAlloc],
  );

  const progress =
    session.hasTheoretical && session.expectedTotal > 0
      ? Math.min(1, units / session.expectedTotal)
      : null;

  // Ordenar del más reciente al más antiguo y ocultar registros dejados en 0
  const countedRows = useMemo(
    () =>
      [...totals.entries()]
        .filter(([, total]) => total.qty > 0)
        .sort((a, b) => b[1].lastAt - a[1].lastAt)
        .map(([sku, total]) => {
          const item =
            index.bySku.get(sku.toUpperCase()) ?? products.find((product) => product.sku === sku);
          const baseExpected = session.expected?.[sku] ?? 0;
          const expected = session.hasTheoretical
            ? baseExpected + (movementsBySku.get(sku) ?? 0)
            : undefined;
          return {
            sku,
            name: item?.name ?? total.name ?? sku,
            barcode: item?.barcodes[0] ?? total.barcode,
            unit: item?.unit,
            qty: total.qty,
            expected,
            location: item?.location,
            lastAt: total.lastAt,
          };
        }),
    [index, products, totals, session.expected, session.hasTheoretical, movementsBySku],
  );
  const skuCount = countedRows.length;

  const pendingExpectedRows = useMemo(() => {
    if (blind || !session.hasTheoretical) return [];
    const entries = Object.entries(session.expected ?? {});
    if (entries.length === 0) return [];
    const result: Array<{
      sku: string;
      name: string;
      barcode: string;
      unit?: string;
      expected: number;
    }> = [];
    for (const [sku, baseQty] of entries) {
      const effectiveExpected = (Number(baseQty) || 0) + (movementsBySku.get(sku) ?? 0);
      if (effectiveExpected <= 0) continue;
      const counted = totals.get(sku)?.qty ?? 0;
      if (counted > 0) continue;
      const item =
        index.bySku.get(sku.toUpperCase()) ?? products.find((product) => product.sku === sku);
      result.push({
        sku,
        name: item?.name ?? sku,
        barcode: item?.barcodes[0] ?? sku,
        unit: item?.unit,
        expected: effectiveExpected,
      });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [blind, session.hasTheoretical, session.expected, movementsBySku, totals, index, products]);

  const activeRow = useMemo(() => {
    const targetSku = activeSku ?? lastEvent?.sku ?? null;
    if (!targetSku) return countedRows[0] ?? null;
    const existing = countedRows.find((row) => row.sku === targetSku);
    if (existing) return existing;
    return countedRows[0] ?? null;
  }, [activeSku, lastEvent?.sku, countedRows]);

  const otherRows = useMemo(
    () => (activeRow ? countedRows.filter((row) => row.sku !== activeRow.sku) : countedRows),
    [countedRows, activeRow],
  );

  const anyModal =
    scannerOpen || pickerOpen || Boolean(unknownCode) || quantityOpen || movementOpen;

  const focusInput = useCallback(
    (forceShow = false) => {
      if (!sessionOpen || anyModal) return;
      if (inputSource === 'camera' && !manualOpen && !forceShow) return;
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 60);
    },
    [sessionOpen, anyModal, inputSource, manualOpen],
  );

  useEffect(() => {
    if (!sessionOpen || inputSource === 'camera') return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [session.id, sessionOpen, inputSource]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const notify = useCallback(
    (kind: ScannerFlashSignal['kind'], title: string) => {
      setFlash({ key: Date.now(), kind, title });
      feedback(kind, {
        sound: config.sound,
        vibrate: config.vibrate,
      });
    },
    [config.sound, config.vibrate],
  );

  const expectedForSku = useCallback(
    (sku: string): number | undefined => {
      if (blind || !session.hasTheoretical || sku.startsWith('NC-')) return undefined;
      const baseExpected = session.expected?.[sku] ?? 0;
      return baseExpected + (movementsBySku.get(sku) ?? 0);
    },
    [blind, session.hasTheoretical, session.expected, movementsBySku],
  );

  const openQuantity = (meta: QuantityTarget | null, mode: 'set' | 'delta') => {
    if (!meta) return;
    setQuantityTarget(meta);
    setQuantityMode(mode);
    setQuantityOpen(true);
  };

  const applyDelta = async (
    meta: { sku: string; name: string; barcode: string; unit?: string },
    delta: number,
    kind: CountEvent['kind'] = 'scan',
    barcode = '',
    note?: string,
  ) => {
    if (!sessionOpen) {
      notify('warn', 'Sesión cerrada');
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
      const prevQty = totals.get(meta.sku)?.qty ?? 0;
      const total = prevQty + delta;
      const expected = expectedForSku(meta.sku);
      if (total <= 0) {
        if (activeSku === meta.sku) setActiveSku(null);
        notify('warn', `Quitado · ${meta.name}`);
      } else {
        setActiveSku(meta.sku);
        let guideSuffix = '';
        if (multiGuideSnapshot && !blind) {
          const fakeRow = {
            sku: meta.sku,
            name: meta.name,
            barcode: barcode || meta.barcode,
            expected: expected ?? 0,
            movements: 0,
            effectiveExpected: expected ?? 0,
            counted: total,
            diff: total - (expected ?? 0),
            status: 'ok' as const,
            inSnapshot: true,
            events: 1,
            contributors: [],
            lastAt: Date.now(),
          };
          const simRefs = allocateCountAcrossGuides(multiGuideSnapshot, [fakeRow]).bySku.get(meta.sku);
          const hint = simRefs ? formatGuideAllocationHint(simRefs) : 'Sin guía';
          if (hint) guideSuffix = ` → ${hint}`;
        }
        const alreadyTag = prevQty > 0 && delta > 0 ? `antes ${formatNumber(prevQty)} → ${formatNumber(total)}` : formatNumber(total);
        if (expected !== undefined && expected > 0 && total === expected) {
          notify(
            'match',
            `¡Cuadra! ${meta.name} (${formatNumber(total)}/${formatNumber(expected)})${guideSuffix}`,
          );
        } else if (expected !== undefined && total > expected && delta > 0) {
          notify(
            'over',
            `Sobre teórico (${formatNumber(total)}/${formatNumber(expected)}) · ${meta.name}${guideSuffix}`,
          );
        } else {
          notify(
            delta > 0 ? 'ok' : 'warn',
            `${formatDelta(delta)} · ${meta.name} (${alreadyTag})${guideSuffix}`,
          );
        }
      }
      focusInput();
    } catch (caught) {
      notify('error', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const removeProductCount = async (row: { sku: string; name: string; barcode: string; qty: number }) => {
    if (!sessionOpen) return;
    const ok = await confirm({
      title: 'Quitar producto del conteo',
      message: (
        <span>
          Se ajustará <strong>{row.name}</strong> de {formatNumber(row.qty)} a <strong>0</strong>{' '}
          para quitarlo de la lista de conteo. El registro de auditoría se conserva en la pestaña
          Lecturas.
        </span>
      ),
      confirmLabel: 'Quitar del conteo',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await store.setCountedQuantity(
        session.id,
        { sku: row.sku, skuName: row.name, barcode: row.barcode },
        0,
      );
      if (activeSku === row.sku) setActiveSku(null);
      notify('warn', `Quitado: ${row.name}`);
      toast.info('Registro quitado del conteo', 'El ajuste quedó guardado en Lecturas.');
      focusInput();
    } catch (caught) {
      notify('error', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const registerProductHit = useCallback(
    (product: CatalogProduct, scannedBarcode: string, source: 'input' | 'camera' | 'picker') => {
      const baseExpected = session.expected?.[product.sku] ?? 0;
      const expected = session.hasTheoretical
        ? baseExpected + (movementsBySku.get(product.sku) ?? 0)
        : undefined;
      const current = totals.get(product.sku)?.qty ?? 0;
      const primaryBarcode = scannedBarcode || product.barcodes[0] || product.sku;

      setActiveSku(product.sku);

      if (config.askQuantityOnScan) {
        notify('ok', `Leído: ${product.name}`);
        if (source === 'camera') setScannerOpen(false);
        openQuantity(
          {
            sku: product.sku,
            name: product.name,
            barcode: primaryBarcode,
            unit: product.unit,
            current,
            expected,
          },
          'delta',
        );
        return;
      }

      void applyDelta(
        {
          sku: product.sku,
          name: product.name,
          barcode: primaryBarcode,
          unit: product.unit,
        },
        1,
        source === 'picker' ? 'manual' : 'scan',
        scannedBarcode,
      );
      if (source === 'camera' && !config.continuousScan) setScannerOpen(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      config.askQuantityOnScan,
      config.continuousScan,
      movementsBySku,
      notify,
      session.expected,
      session.hasTheoretical,
      totals,
    ],
  );

  const handleScan = useCallback(
    (raw: string, source: 'input' | 'camera' = 'input') => {
      if (!sessionOpen) {
        notify('warn', 'Sesión cerrada');
        return;
      }
      const code = normalizeCode(raw);
      if (!code) return;
      const found = findProductByCode(index, code);
      if (!found) {
        setUnknownCode(code);
        notify('warn', `No catalogado: ${code}`);
        if (source === 'camera') setScannerOpen(false);
        return;
      }
      registerProductHit(found, code, source);
    },
    [index, sessionOpen, notify, registerProductHit],
  );

  const submitInput = () => {
    const value = codeInput;
    setCodeInput('');
    if (value.trim()) handleScan(value, 'input');
    focusInput();
  };

  const handleSelectFromPicker = async (product: CatalogProduct) => {
    if (pendingLearnCode) {
      const codeToLearn = pendingLearnCode;
      setPendingLearnCode(null);
      const updated = await store.associateBarcode(product.sku, codeToLearn);
      if (updated) {
        toast.success('Código aprendido', `${codeToLearn} asociado a ${product.name}`);
      }
      registerProductHit(updated ?? product, codeToLearn, 'picker');
      return;
    }
    registerProductHit(product, product.barcodes[0] ?? '', 'picker');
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
      notify('warn', `Mov. ${formatDelta(draft.delta)} ${draft.product.name}`);
      toast.success('Movimiento registrado', `${formatDelta(draft.delta)} ${draft.product.name}`);
      focusInput();
    } catch (caught) {
      toast.error(
        'No se pudo registrar el movimiento',
        caught instanceof Error ? caught.message : String(caught),
      );
    }
  };

  if (!sessionOpen) {
    return (
      <div className="space-y-4">
        <Card className="p-6 text-center lg:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning lg:h-16 lg:w-16">
            <ClipboardCheck className="h-6 w-6 lg:h-8 lg:w-8" />
          </div>
          <h2 className="mt-3 text-lg font-bold text-ink lg:text-2xl">Este conteo está cerrado</h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted lg:mt-2 lg:max-w-lg lg:text-base">
            Los resultados quedaron registrados. Puedes revisar la cuadratura, archivarlos en Google
            Sheets o reabrir la sesión si necesitas seguir contando.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2 lg:mt-6 lg:gap-3">
            <Button
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              icon={<ListChecks className="h-4 w-4 lg:h-5 lg:w-5" />}
            >
              Ver cuadratura
            </Button>
            <Button
              variant="secondary"
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'settings' })}
              icon={<Equal className="h-4 w-4 lg:h-5 lg:w-5" />}
            >
              Reabrir
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const toggleManualKeyboard = () => {
    if (inputSource === 'camera') {
      const next = !manualOpen;
      setManualOpen(next);
      setKeyboardEnabled(next);
      if (next) {
        window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
      }
    } else {
      const nextKb = !keyboardEnabled;
      setKeyboardEnabled(nextKb);
      focusInput(true);
    }
  };

  return (
    <div className="space-y-2.5 lg:space-y-4">
      {/* En escritorio se mantienen los controles rápidos arriba; en móvil pasan al menú ••• */}
      <div className="hidden items-center justify-between gap-2 sm:flex">
        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-2xs lg:p-1">
          <button
            type="button"
            onClick={() => {
              setInputSource('camera');
              setManualOpen(false);
              setKeyboardEnabled(false);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              inputSource === 'camera'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Camera className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            Cámara
          </button>
          <button
            type="button"
            onClick={() => {
              setInputSource('pda');
              setManualOpen(true);
              setKeyboardEnabled(false);
              window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              inputSource === 'pda'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Barcode className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            Pistola / Manual
          </button>
        </div>

        <div className="flex items-center gap-1.5 lg:gap-2">
          <button
            type="button"
            onClick={() =>
              store.updateConfig({ askQuantityOnScan: !config.askQuantityOnScan })
            }
            title={
              config.askQuantityOnScan
                ? 'Al escanear pide cantidad'
                : 'Al escanear suma +1 directo'
            }
            className={cn(
              'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              config.askQuantityOnScan
                ? 'border-brand/40 bg-brand-soft text-brand-strong dark:border-brand/50 dark:text-brand'
                : 'border-line bg-surface text-muted hover:text-ink dark:border-[#50505d]',
            )}
          >
            {config.askQuantityOnScan ? (
              <>
                <Hash className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" /> Pedir cant.
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5 text-brand lg:h-4.5 lg:w-4.5" /> Ráfaga +1
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setMovementOpen(true)}
            title="Registrar venta o ingreso durante el conteo"
            className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-muted transition hover:text-ink dark:border-[#50505d] lg:gap-2 lg:px-4 lg:py-2 lg:text-sm"
          >
            <Repeat2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            <span>Mov.</span>
          </button>
        </div>
      </div>

      {/* Visor integrado de cámara (sin saltos visuales gracias al overlay interno) */}
      {inputSource === 'camera' ? (
        <InlineScanner
          enabled
          onScan={(code) => handleScan(code, 'camera')}
          initialFacing={config.cameraFacing}
          paused={scannerPaused || anyModal}
          onPausedChange={setScannerPaused}
          flashSignal={flash}
        />
      ) : null}

      {/* Barra única de conteo: Buscar + Código + ••• (móvil) a la izquierda, Totales a la derecha */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-2.5 py-2 shadow-2xs lg:px-4 lg:py-3">
        <div className="flex items-center gap-1.5 lg:gap-2.5">
          <button
            type="button"
            onClick={() => {
              setPendingLearnCode(null);
              setPickerOpen(true);
            }}
            aria-label="Buscar producto manualmente"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand-strong transition active:scale-95 dark:text-brand lg:h-11 lg:px-4 lg:text-[15px]"
          >
            <Search className="h-4 w-4 lg:h-5 lg:w-5" />
            <span>Buscar</span>
          </button>
          <button
            type="button"
            onClick={toggleManualKeyboard}
            aria-label={manualOpen ? 'Ocultar ingreso de código' : 'Ingresar código con teclado'}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-95 lg:h-11 lg:px-4 lg:text-[15px]',
              (inputSource === 'camera' ? manualOpen : keyboardEnabled)
                ? 'border-brand/40 bg-brand-soft/60 text-brand-strong dark:text-brand'
                : 'border-line bg-surface-2 text-muted hover:text-ink',
            )}
          >
            <Keyboard className="h-4 w-4 lg:h-5 lg:w-5" />
            <span className="hidden sm:inline">Código</span>
          </button>
          {inputSource === 'pda' ? (
            <button
              type="button"
              onClick={() => {
                if (isTouchDevice) {
                  setInputSource('camera');
                  setManualOpen(false);
                  setKeyboardEnabled(false);
                } else {
                  setScannerOpen(true);
                }
              }}
              aria-label={isTouchDevice ? 'Volver al visor de cámara' : 'Abrir cámara rápida'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:text-ink lg:h-11 lg:w-11"
            >
              <Camera className="h-4 w-4 lg:h-5 lg:w-5" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => store.updateConfig({ askQuantityOnScan: !config.askQuantityOnScan })}
            aria-label={config.askQuantityOnScan ? 'Cambiar a ráfaga +1' : 'Pedir cantidad al escanear'}
            title={config.askQuantityOnScan ? 'Modo: pedir cantidad' : 'Modo: ráfaga +1'}
            className={cn(
              'inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 sm:hidden',
              config.askQuantityOnScan
                ? 'border-brand/45 bg-brand-soft text-brand-strong dark:text-brand'
                : 'border-line bg-surface-2 text-muted',
            )}
          >
            {config.askQuantityOnScan ? (
              <>
                <Hash className="h-3.5 w-3.5" />
                <span>Cant.</span>
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5 text-brand" />
                <span>+1</span>
              </>
            )}
          </button>

          <div ref={moreMenuRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              aria-label="Más opciones de conteo"
              aria-expanded={moreOpen}
              className={cn(
                'relative inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95',
                moreOpen
                  ? 'border-brand bg-brand-soft text-brand-strong dark:text-brand'
                  : 'border-line bg-surface-2 text-muted hover:text-ink',
              )}
            >
              <MoreHorizontal className="h-4 w-4" />
              {config.askQuantityOnScan || inputSource === 'pda' ? (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-brand" />
              ) : null}
            </button>

            {moreOpen ? (
              <div className="absolute left-0 top-11 z-40 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)]">
                <button
                  type="button"
                  onClick={() => {
                    if (inputSource === 'camera') {
                      setInputSource('pda');
                      setManualOpen(true);
                      setKeyboardEnabled(false);
                      window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
                    } else {
                      setInputSource('camera');
                      setManualOpen(false);
                      setKeyboardEnabled(false);
                    }
                    setMoreOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <span className="flex items-center gap-2">
                    {inputSource === 'camera' ? (
                      <Barcode className="h-4 w-4 text-brand" />
                    ) : (
                      <Camera className="h-4 w-4 text-brand" />
                    )}
                    {inputSource === 'camera' ? 'Usar pistola / manual' : 'Usar visor cámara'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    store.updateConfig({ askQuantityOnScan: !config.askQuantityOnScan });
                    setMoreOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <span className="flex items-center gap-2">
                    {config.askQuantityOnScan ? (
                      <Zap className="h-4 w-4 text-brand" />
                    ) : (
                      <Hash className="h-4 w-4 text-brand" />
                    )}
                    {config.askQuantityOnScan ? 'Cambiar a ráfaga +1' : 'Pedir cantidad al escanear'}
                  </span>
                </button>
                <div className="my-1 border-t border-line" />
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setMovementOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <Repeat2 className="h-4 w-4 text-muted" />
                  <span>Registrar movimiento (Mov.)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setTicketOpen(true);
                  }}
                  className="hidden w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2 md:flex"
                >
                  <Printer className="h-4 w-4 text-brand" />
                  <span>Imprimir ticket (80 mm)</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="text-right">
          <p className="tabular text-xs font-bold text-ink sm:text-sm lg:text-lg">
            Total: {formatNumber(skuCount)}{' '}
            <span className="font-semibold text-muted">({formatNumber(units)})</span>
          </p>
          {!blind && session.hasTheoretical ? (
            <p className="tabular text-xs font-semibold text-muted lg:text-base">
              Teórico: {formatNumber(session.expectedTotal)} un.
            </p>
          ) : null}
        </div>
      </div>

      {/* Campo de código para pistola láser o escritura manual */}
      {inputSource === 'pda' || manualOpen ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitInput();
          }}
          className="flex gap-2 lg:gap-3"
        >
          <div className="relative flex-1">
            <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-brand lg:left-4 lg:h-5.5 lg:w-5.5" />
            <input
              ref={inputRef}
              value={codeInput}
              onChange={(event) => setCodeInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Tab') {
                  event.preventDefault();
                  submitInput();
                }
              }}
              placeholder={
                keyboardEnabled
                  ? 'Escribe SKU o código de barras…'
                  : 'Listo para pistola láser (sin teclado)…'
              }
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
              inputMode={keyboardEnabled ? 'text' : 'none'}
              aria-label="Código de barras"
              className="h-11 w-full rounded-xl border-2 border-brand/35 bg-surface pl-10 pr-9 text-sm font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 dark:border-brand/45 dark:bg-[#101013] lg:h-14 lg:pl-12 lg:pr-11 lg:text-lg"
            />
            {codeInput ? (
              <button
                type="button"
                onClick={() => {
                  setCodeInput('');
                  focusInput(true);
                }}
                aria-label="Limpiar código"
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink lg:right-2 lg:h-10 lg:w-10 lg:text-xl"
              >
                ×
              </button>
            ) : null}
          </div>
          <Button
            type="submit"
            size="lg"
            variant="primary"
            className="h-11 shrink-0 px-3.5 lg:h-14 lg:px-6 lg:text-base"
            icon={<ArrowUp className="h-4 w-4 rotate-45 lg:h-5 lg:w-5" />}
          >
            Sumar
          </Button>
        </form>
      ) : null}

      {/* Barra de progreso en modo guiado (compacta) */}
      {!blind && session.hasTheoretical && !config.simpleMode ? (
        <div className="rounded-xl border border-line bg-surface px-3 py-2 lg:px-4 lg:py-3">
          <div className="flex items-center justify-between text-[11px] lg:text-sm">
            <span className="font-bold uppercase tracking-wide text-muted">Avance de sesión</span>
            <Badge
              tone={progress !== null && progress >= 1 ? 'success' : 'brand'}
              className="text-[11px] lg:text-sm"
            >
              {formatNumber(units)} / {formatNumber(session.expectedTotal)}
            </Badge>
          </div>
          <Progress
            value={progress ?? 0}
            tone={progress !== null && progress >= 1 ? 'success' : 'brand'}
            className="mt-1.5 lg:mt-2.5"
          />
        </div>
      ) : null}

      {/* TARJETA DE PRODUCTO ACTIVO: inspirada directamente en tu pantalla de referencia */}
      {activeRow ? (
        <SwipeToDelete
          open={openSwipeSku === activeRow.sku}
          onOpenChange={(isOpen) => setOpenSwipeSku(isOpen ? activeRow.sku : null)}
          onDelete={() => void removeProductCount(activeRow)}
          className={cn(
            'rounded-2xl border-2 shadow-[var(--shadow-card)] transition-colors',
            !blind && activeRow.expected !== undefined && activeRow.expected > 0 && activeRow.qty === activeRow.expected
              ? 'border-success/70'
              : !blind && activeRow.expected !== undefined && activeRow.qty > activeRow.expected
                ? 'border-warning/70'
                : 'border-brand/30',
          )}
        >
          <div className="bg-surface p-3.5 lg:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-sm font-bold tracking-tight text-ink sm:text-base lg:text-xl">
                {activeRow.barcode || activeRow.sku}
              </span>
              <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">
                {!blind && activeRow.expected !== undefined ? (
                  <span
                    className={cn(
                      'tabular rounded-xl px-2.5 py-1 text-sm font-bold sm:text-base lg:px-3.5 lg:py-1.5 lg:text-lg',
                      activeRow.expected > 0 && activeRow.qty === activeRow.expected
                        ? 'bg-success-soft text-success'
                        : activeRow.qty > activeRow.expected
                          ? 'bg-warning-soft text-warning'
                          : 'bg-surface-2 text-muted',
                    )}
                  >
                    Teórico: {formatNumber(activeRow.expected)}
                    {activeRow.expected > 0 && activeRow.qty === activeRow.expected
                      ? ' · Cuadra'
                      : activeRow.qty > activeRow.expected
                        ? ` (+${formatNumber(activeRow.qty - activeRow.expected)})`
                        : ''}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void removeProductCount(activeRow)}
                  aria-label={`Quitar ${activeRow.name} del conteo`}
                  title="Quitar del conteo (dejar en 0)"
                  className="hidden h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger sm:flex lg:h-9 lg:w-9"
                >
                  <Trash2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                </button>
              </div>
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-3 lg:mt-2.5 lg:gap-5">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[13px] font-bold uppercase leading-snug text-ink sm:text-sm lg:text-lg">
                  {activeRow.name}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-muted lg:mt-1 lg:text-sm">
                  SKU {activeRow.sku}
                  {activeRow.location ? ` · ${activeRow.location}` : ''}
                  {activeRow.unit ? ` · ${activeRow.unit}` : ''}
                </p>
                {multiGuideAlloc && !blind ? (
                  <p className="mt-0.5 truncate text-[11px] font-semibold text-brand-strong dark:text-brand lg:text-xs">
                    {guideHintForSku(activeRow.sku)}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 lg:gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void applyDelta(activeRow, -1, 'adjust', activeRow.barcode, 'Resta manual')
                  }
                  disabled={activeRow.qty <= 0}
                  aria-label={`Restar una unidad a ${activeRow.name}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-line bg-surface-2 text-ink transition active:scale-95 disabled:opacity-35 hover:border-danger/50 hover:text-danger lg:h-13 lg:w-13"
                >
                  <Minus className="h-5 w-5 lg:h-6 lg:w-6" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openQuantity(
                      {
                        sku: activeRow.sku,
                        name: activeRow.name,
                        barcode: activeRow.barcode,
                        unit: activeRow.unit,
                        current: activeRow.qty,
                        expected: !blind ? activeRow.expected : undefined,
                      },
                      'set',
                    )
                  }
                  aria-label={`Editar cantidad de ${activeRow.name}`}
                  className="tabular flex h-11 min-w-[3.25rem] items-center justify-center rounded-xl border-b-2 border-brand bg-brand-soft/40 px-2.5 text-xl font-black text-ink transition active:scale-95 lg:h-13 lg:min-w-[4.5rem] lg:px-4 lg:text-3xl"
                >
                  {formatNumber(activeRow.qty)}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void applyDelta(activeRow, 1, 'manual', activeRow.barcode, 'Suma manual')
                  }
                  aria-label={`Sumar una unidad a ${activeRow.name}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-brand bg-brand text-on-brand shadow-xs transition active:scale-95 hover:bg-brand-strong lg:h-13 lg:w-13"
                >
                  <Plus className="h-5 w-5 lg:h-6 lg:w-6" />
                </button>
              </div>
            </div>
          </div>
        </SwipeToDelete>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface px-4 py-5 text-center lg:px-6 lg:py-8">
          <ScanLine className="mx-auto h-7 w-7 text-brand lg:h-10 lg:w-10" />
          <h3 className="mt-1.5 text-sm font-bold text-ink lg:mt-3 lg:text-lg">Listo para el primer escaneo</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-muted lg:mt-2 lg:text-base">
            Apunta con la cámara, dispara la pistola láser o toca{' '}
            <strong className="text-ink">Buscar</strong> para elegir un producto.
          </p>
        </div>
      )}

      {/* Lista de productos recientes (del más reciente al más antiguo) */}
      {otherRows.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2 lg:px-5 lg:py-3">
            <span className="text-[11px] font-bold uppercase tracking-wide text-muted lg:text-xs">
              Contados anteriormente ({formatNumber(otherRows.length)}) · desliza →
            </span>
            <button
              type="button"
              onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
              className="text-[11px] font-semibold text-brand hover:underline lg:text-sm"
            >
              Ver cuadratura
            </button>
          </div>
          <ul className="thin-scrollbar max-h-[260px] divide-y divide-line overflow-y-auto lg:max-h-[380px]">
            {otherRows.map((row) => (
              <li key={row.sku}>
                <SwipeToDelete
                  open={openSwipeSku === row.sku}
                  onOpenChange={(isOpen) => setOpenSwipeSku(isOpen ? row.sku : null)}
                  onDelete={() => void removeProductCount(row)}
                >
                  <div className="flex items-center gap-2 px-3 py-2 lg:gap-3 lg:px-5 lg:py-3">
                    <button
                      type="button"
                      onClick={() => setActiveSku(row.sku)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate font-mono text-[11px] font-bold text-ink lg:text-sm">
                        {row.barcode || row.sku}
                        {!blind && row.expected !== undefined ? (
                          <span
                            className={cn(
                              'ml-2 font-sans text-xs font-semibold lg:text-base',
                              row.expected > 0 && row.qty === row.expected
                                ? 'text-success'
                                : row.qty > row.expected
                                  ? 'text-warning'
                                  : 'text-muted',
                            )}
                          >
                            · Teórico {formatNumber(row.expected)}
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-[11px] uppercase text-muted lg:text-sm">{row.name}</p>
                      {multiGuideAlloc && !blind ? (
                        <p className="mt-0.5 truncate text-[10px] font-semibold text-brand-strong dark:text-brand lg:text-xs">
                          {guideHintForSku(row.sku)}
                        </p>
                      ) : null}
                    </button>
                    <div className="flex shrink-0 items-center gap-1 lg:gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void applyDelta(row, -1, 'adjust', row.barcode, 'Resta manual')
                        }
                        disabled={row.qty <= 0}
                        aria-label={`Restar una unidad a ${row.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink disabled:opacity-35 lg:h-10 lg:w-10"
                      >
                        <Minus className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openQuantity(
                            {
                              sku: row.sku,
                              name: row.name,
                              barcode: row.barcode,
                              unit: row.unit,
                              current: row.qty,
                              expected: !blind ? row.expected : undefined,
                            },
                            'set',
                          )
                        }
                        className="tabular flex h-8 min-w-[2.5rem] items-center justify-center rounded-lg border border-line bg-surface px-1.5 text-sm font-bold text-ink lg:h-10 lg:min-w-[3.25rem] lg:px-2.5 lg:text-lg"
                        aria-label={`Editar cantidad de ${row.name}`}
                      >
                        {formatNumber(row.qty)}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void applyDelta(row, 1, 'manual', row.barcode, 'Suma manual')
                        }
                        aria-label={`Sumar una unidad a ${row.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-brand/30 bg-brand-soft text-brand-strong dark:text-brand lg:h-10 lg:w-10"
                      >
                        <Plus className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeProductCount(row)}
                        aria-label={`Quitar ${row.name} del conteo`}
                        title="Quitar del conteo"
                        className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger sm:flex lg:h-10 lg:w-10"
                      >
                        <Trash2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
                      </button>
                    </div>
                  </div>
                </SwipeToDelete>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Productos esperados aún en 0 (ej. guía de transferencia) */}
      {pendingExpectedRows.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <button
            type="button"
            onClick={() => setPendingOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface-2/60 lg:px-5 lg:py-3"
          >
            <span className="text-[11px] font-bold uppercase tracking-wide text-muted lg:text-xs">
              Por contar ({formatNumber(pendingExpectedRows.length)})
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand lg:text-sm">
              {pendingOpen ? 'Ocultar' : 'Ver lista'}
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', pendingOpen && 'rotate-180')} />
            </span>
          </button>
          {pendingOpen ? (
            <ul className="thin-scrollbar max-h-[240px] divide-y divide-line overflow-y-auto border-t border-line lg:max-h-[320px]">
              {pendingExpectedRows.slice(0, 60).map((row) => (
                <li key={row.sku}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 lg:gap-3 lg:px-5 lg:py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-[11px] font-bold text-ink lg:text-sm">
                        {row.barcode || row.sku}
                        <span className="tabular ml-2 font-sans text-xs font-semibold text-brand-strong dark:text-brand lg:text-sm">
                          · Esperado {formatNumber(row.expected)}
                        </span>
                      </p>
                      <p className="truncate text-[11px] uppercase text-muted lg:text-sm">{row.name}</p>
                      {multiGuideAlloc && !blind ? (
                        <p className="mt-0.5 truncate text-[10px] font-semibold text-muted lg:text-xs">
                          {guideHintForSku(row.sku)}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openQuantity(
                          {
                            sku: row.sku,
                            name: row.name,
                            barcode: row.barcode,
                            unit: row.unit,
                            current: 0,
                            expected: row.expected,
                          },
                          'set',
                        )
                      }
                      className="inline-flex h-8 shrink-0 items-center rounded-lg border border-line bg-surface-2 px-2.5 text-xs font-semibold text-ink transition hover:border-brand/45 hover:text-brand-strong dark:hover:text-brand lg:h-9 lg:px-3"
                    >
                      Contar
                    </button>
                  </div>
                </li>
              ))}
              {pendingExpectedRows.length > 60 ? (
                <li className="px-3.5 py-2 text-center text-[11px] text-muted">
                  Mostrando 60 de {formatNumber(pendingExpectedRows.length)} pendientes · Revisa todos en Cuadratura.
                </li>
              ) : null}
            </ul>
          ) : null}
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
              {
                sku: quantityTarget.sku,
                skuName: quantityTarget.name,
                barcode: quantityTarget.barcode,
              },
              target,
            )
            .then((event) => {
              if (!event) return;
              const expected = expectedForSku(quantityTarget.sku);
              if (target <= 0) {
                if (activeSku === quantityTarget.sku) setActiveSku(null);
                notify('warn', `Quitado · ${quantityTarget.name}`);
              } else {
                setActiveSku(quantityTarget.sku);
                if (expected !== undefined && expected > 0 && target === expected) {
                  notify(
                    'match',
                    `¡Cuadra! ${quantityTarget.name} (${formatNumber(target)}/${formatNumber(expected)})`,
                  );
                } else if (expected !== undefined && target > expected) {
                  notify(
                    'over',
                    `Sobre teórico (${formatNumber(target)}/${formatNumber(expected)}) · ${quantityTarget.name}`,
                  );
                } else {
                  notify('ok', `Fijado ${formatNumber(target)} · ${quantityTarget.name}`);
                }
              }
              focusInput();
            })
            .catch((caught) =>
              notify('error', caught instanceof Error ? caught.message : String(caught)),
            );
        }}
        onDelta={(delta) => {
          if (!quantityTarget) return;
          void applyDelta(
            {
              sku: quantityTarget.sku,
              name: quantityTarget.name,
              barcode: quantityTarget.barcode,
              unit: quantityTarget.unit,
            },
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
        onClose={() => {
          setScannerOpen(false);
          focusInput();
        }}
        onScan={(code) => handleScan(code, 'camera')}
      />

      <ProductPicker
        open={pickerOpen}
        onClose={() => {
          setPickerOpen(false);
          setPendingLearnCode(null);
          focusInput();
        }}
        products={products}
        scannedCode={pendingLearnCode ?? undefined}
        showExpected={!blind}
        actionLabel={pendingLearnCode ? 'Asociar y sumar' : 'Contar'}
        onSelect={(product) => void handleSelectFromPicker(product)}
      />

      <UnknownBarcodeModal
        open={Boolean(unknownCode)}
        code={unknownCode ?? ''}
        onClose={() => {
          setUnknownCode(null);
          focusInput();
        }}
        onSearchProduct={() => {
          const code = unknownCode ?? '';
          setUnknownCode(null);
          setPendingLearnCode(code);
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
      {ticketOpen ? (
        <Suspense fallback={null}>
          <ThermalCountTicketModal
            open={ticketOpen}
            onClose={() => setTicketOpen(false)}
            session={session}
            rows={ticketRows}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
