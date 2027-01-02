import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardCheck, Equal, ListChecks } from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/Confirm';
import { ScannerModal } from '../ScannerModal';
import { QuantityModal, type QuantityTarget } from '../QuantityModal';
import { MovementModal, type MovementDraft } from '../MovementModal';
import { UnknownBarcodeModal } from '../UnknownBarcodeModal';
import { ProductPicker } from '../ProductPicker';
import { ExpiryCaptureModal, type ExpiryCaptureTarget } from '../ExpiryCaptureModal';
import type { ScannerFlashSignal } from '../InlineScanner';
import { CountControlHeader, type CountInputSource } from '../count/CountControlHeader';
import { ActiveProductCard, type ActiveCountRow } from '../count/ActiveProductCard';
import { CountedRowsList } from '../count/CountedRowsList';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import type {
  CatalogProduct,
  CountEvent,
  CountSession,
  ReconciliationRow,
  ReconStatus,
} from '../../types';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../../lib/barcode';
import { aggregateEvents, buildReconciliation, formatDelta } from '../../lib/aggregation';
import {
  extractGuideTheoreticalExpiries,
  isSessionExpiryCaptureEnabled,
  resolveExpiryProductBarcode,
} from '../../lib/expiryBridge';
import {
  allocateCountAcrossGuides,
  formatGuideAllocationHint,
  resolveSessionTransferSnapshot,
} from '../../lib/thermalCountTicket';

const ThermalCountTicketModal = lazy(() =>
  import('../ThermalCountTicketModal').then((m) => ({ default: m.ThermalCountTicketModal })),
);
import { feedback } from '../../lib/feedback';
import { go } from '../../lib/router';
import { formatNumber } from '../../lib/format';
import { toast } from '../../lib/toast';
import { useIsTouchDevice } from '../../lib/useMediaQuery';

export function CountScreen({ session }: { session: CountSession }) {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      products: s.products,
      events: s.events,
      movements: s.movements,
      sessionTransferMeta: s.sessionTransferMeta,
      preloadedTransfers: s.preloadedTransfers,
      sessionExpiries: s.sessionExpiries,
      sessionExpiryEnabled: s.sessionExpiryEnabled,
    }),
    shallowEqual,
  );
  const confirm = useConfirm();
  const { config, products } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice = useIsTouchDevice();

  const [inputSource, setInputSource] = useState<CountInputSource>(() =>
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
  const [expiryTarget, setExpiryTarget] = useState<ExpiryCaptureTarget | null>(null);
  const pendingExpiryAfterQtyRef = useRef<{ sku: string; name: string; barcode: string } | null>(null);
  const justQueuedExpiryRef = useRef(false);
  const [activeSku, setActiveSku] = useState<string | null>(null);
  const [openSwipeSku, setOpenSwipeSku] = useState<string | null>(null);
  const [flash, setFlash] = useState<ScannerFlashSignal | null>(null);
  const [pendingOpen, setPendingOpen] = useState(() => Object.keys(session.expected ?? {}).length <= 40);
  const [ticketOpen, setTicketOpen] = useState(false);

  const sessionOpen = session.status === 'open' && !session.deletedAt;
  const blind = session.mode === 'blind';
  const index = useMemo(() => buildCatalogIndex(products), [products]);
  const productsByExactSku = useMemo(
    () => new Map(products.map((product) => [product.sku, product])),
    [products],
  );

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

  const transferSnapshot = useMemo(
    () =>
      resolveSessionTransferSnapshot(
        session,
        state.sessionTransferMeta,
        state.preloadedTransfers,
      ),
    [session, state.preloadedTransfers, state.sessionTransferMeta],
  );

  const expiryCaptureAvailable = config.expiryBridgeEnabled !== false;
  const expiryEnabledForSession = useMemo(
    () =>
      isSessionExpiryCaptureEnabled({
        session,
        transferMeta: transferSnapshot,
        overrides: state.sessionExpiryEnabled,
        bridgeEnabled: config.expiryBridgeEnabled,
      }),
    [config.expiryBridgeEnabled, session, state.sessionExpiryEnabled, transferSnapshot],
  );
  const sessionExpiriesMap = useMemo(
    () => state.sessionExpiries[session.id] ?? {},
    [session.id, state.sessionExpiries],
  );

  const multiGuideSnapshot = useMemo(() => {
    const snap = state.sessionTransferMeta[session.id];
    return snap?.guides && snap.guides.length > 1 ? snap : null;
  }, [session.id, state.sessionTransferMeta]);

  const ticketRows = useMemo(() => {
    if (!ticketOpen) return [];
    return buildReconciliation({
      session,
      products,
      events: sessionEvents,
      movements: sessionMovements,
    }).rows;
  }, [products, session, sessionEvents, sessionMovements, ticketOpen]);

  const multiGuideLiteRows = useMemo<ReconciliationRow[]>(() => {
    if (!multiGuideSnapshot) return [];
    if (ticketOpen) return ticketRows;
    const skus = new Set<string>([
      ...Object.keys(session.expected ?? {}),
      ...totals.keys(),
    ]);
    const rows: ReconciliationRow[] = [];
    for (const sku of skus) {
      const item = index.bySku.get(sku.toUpperCase()) ?? productsByExactSku.get(sku);
      const total = totals.get(sku);
      const expected = Number(session.expected?.[sku] ?? 0);
      const movements = movementsBySku.get(sku) ?? 0;
      const effectiveExpected = expected + movements;
      const counted = total?.qty ?? 0;
      const diff = counted - effectiveExpected;
      const inSnapshot = sku in (session.expected ?? {});
      const status: ReconStatus = !inSnapshot
        ? 'hallazgo'
        : counted === 0 && effectiveExpected > 0
          ? 'pendiente'
          : diff === 0
            ? 'ok'
            : diff < 0
              ? 'faltante'
              : 'sobrante';
      rows.push({
        sku,
        name: item?.name ?? total?.name ?? sku,
        barcode: item?.barcodes[0] ?? total?.barcode ?? '',
        provider: item?.provider,
        location: item?.location,
        expected,
        movements,
        effectiveExpected,
        counted,
        diff,
        status,
        contributors: total?.contributors ? [...total.contributors] : [],
        events: total?.events ?? 0,
        lastAt: total?.lastAt ?? 0,
        inSnapshot,
      });
    }
    return rows;
  }, [
    index,
    movementsBySku,
    multiGuideSnapshot,
    productsByExactSku,
    session.expected,
    ticketOpen,
    ticketRows,
    totals,
  ]);

  const multiGuideAlloc = useMemo(() => {
    if (!multiGuideSnapshot) return null;
    return allocateCountAcrossGuides(multiGuideSnapshot, multiGuideLiteRows);
  }, [multiGuideLiteRows, multiGuideSnapshot]);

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
  const countedRows = useMemo<ActiveCountRow[]>(
    () =>
      [...totals.entries()]
        .filter(([, total]) => total.qty > 0)
        .sort((a, b) => b[1].lastAt - a[1].lastAt)
        .map(([sku, total]) => {
          const item =
            index.bySku.get(sku.toUpperCase()) ?? productsByExactSku.get(sku);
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
    [index, productsByExactSku, totals, session.expected, session.hasTheoretical, movementsBySku],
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
        index.bySku.get(sku.toUpperCase()) ?? productsByExactSku.get(sku);
      result.push({
        sku,
        name: item?.name ?? sku,
        barcode: item?.barcodes[0] ?? sku,
        unit: item?.unit,
        expected: effectiveExpected,
      });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [blind, session.hasTheoretical, session.expected, movementsBySku, totals, index, productsByExactSku]);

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
    scannerOpen ||
    pickerOpen ||
    Boolean(unknownCode) ||
    quantityOpen ||
    movementOpen ||
    Boolean(expiryTarget);
  const anyModalRef = useRef(anyModal);
  anyModalRef.current = anyModal;

  const openExpiryPromptForSku = useCallback(
    (meta: { sku: string; name: string; barcode: string }) => {
      const theoreticalOptions = extractGuideTheoreticalExpiries({
        sku: meta.sku,
        barcode: meta.barcode,
        transferSnapshot,
      });
      setExpiryTarget({
        sku: meta.sku,
        name: meta.name,
        barcode: meta.barcode,
        theoreticalOptions,
        existing: sessionExpiriesMap[meta.sku],
      });
    },
    [sessionExpiriesMap, transferSnapshot],
  );

  const focusInput = useCallback(
    (forceShow = false) => {
      if (!sessionOpen) return;
      if (inputSource === 'camera' && !manualOpen && !forceShow) return;
      window.setTimeout(() => {
        if (!anyModalRef.current) {
          inputRef.current?.focus({ preventScroll: true });
        }
      }, 60);
    },
    [sessionOpen, inputSource, manualOpen],
  );

  useEffect(() => {
    if (!sessionOpen || inputSource === 'camera') return;
    const timer = window.setTimeout(() => {
      if (!anyModalRef.current) {
        inputRef.current?.focus({ preventScroll: true });
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [session.id, sessionOpen, inputSource]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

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
        const alreadyTag =
          prevQty > 0 && delta > 0
            ? `antes ${formatNumber(prevQty)} → ${formatNumber(total)}`
            : formatNumber(total);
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

  const removeProductCount = async (row: {
    sku: string;
    name: string;
    barcode: string;
    qty: number;
  }) => {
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

  const matchTheoreticalCount = async (row: {
    sku: string;
    name: string;
    barcode: string;
    expected?: number;
  }) => {
    if (!sessionOpen) return;
    const effectiveExpected = row.expected ?? expectedForSku(row.sku);
    if (effectiveExpected === undefined || effectiveExpected <= 0) return;
    const current = totals.get(row.sku)?.qty ?? 0;
    if (current >= effectiveExpected) return;

    const primaryBarcode = row.barcode || row.sku;
    const item =
      index.bySku.get(row.sku.toUpperCase()) ??
      productsByExactSku.get(row.sku) ?? {
        sku: row.sku,
        name: row.name,
        barcodes: [primaryBarcode],
      };
    const boxBarcode = resolveExpiryProductBarcode(item, primaryBarcode);
    const needsExpiryPrompt =
      expiryEnabledForSession && !sessionExpiriesMap[row.sku];

    try {
      const event = await store.setCountedQuantity(
        session.id,
        {
          sku: row.sku,
          skuName: row.name,
          barcode: primaryBarcode,
        },
        effectiveExpected,
        'Completar teórico',
      );
      if (!event) return;
      setActiveSku(row.sku);

      let guideSuffix = '';
      if (multiGuideSnapshot && !blind) {
        const fakeRow = {
          sku: row.sku,
          name: row.name,
          barcode: primaryBarcode,
          expected: effectiveExpected,
          movements: 0,
          effectiveExpected,
          counted: effectiveExpected,
          diff: 0,
          status: 'ok' as const,
          inSnapshot: true,
          events: 1,
          contributors: [],
          lastAt: Date.now(),
        };
        const simRefs = allocateCountAcrossGuides(multiGuideSnapshot, [fakeRow]).bySku.get(
          row.sku,
        );
        const hint = simRefs ? formatGuideAllocationHint(simRefs) : 'Sin guía';
        if (hint) guideSuffix = ` → ${hint}`;
      }

      notify(
        'match',
        `¡Cuadra! ${row.name} (${formatNumber(effectiveExpected)}/${formatNumber(effectiveExpected)})${guideSuffix}`,
      );

      if (needsExpiryPrompt) {
        openExpiryPromptForSku({
          sku: row.sku,
          name: row.name,
          barcode: boxBarcode,
        });
      } else {
        focusInput();
      }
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
      const boxBarcode = resolveExpiryProductBarcode(product, scannedBarcode);
      const needsExpiryPrompt =
        expiryEnabledForSession && !sessionExpiriesMap[product.sku];

      setActiveSku(product.sku);

      if (config.askQuantityOnScan) {
        notify('ok', `Leído: ${product.name}`);
        if (source === 'camera') setScannerOpen(false);
        pendingExpiryAfterQtyRef.current = needsExpiryPrompt
          ? { sku: product.sku, name: product.name, barcode: boxBarcode }
          : null;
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
      if (needsExpiryPrompt) {
        if (source === 'camera') setScannerOpen(false);
        openExpiryPromptForSku({
          sku: product.sku,
          name: product.name,
          barcode: boxBarcode,
        });
      } else if (source === 'camera' && !config.continuousScan) {
        setScannerOpen(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      config.askQuantityOnScan,
      config.continuousScan,
      expiryEnabledForSession,
      movementsBySku,
      notify,
      openExpiryPromptForSku,
      session.expected,
      session.hasTheoretical,
      sessionExpiriesMap,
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

  const selectCamera = () => {
    setInputSource('camera');
    setManualOpen(false);
    setKeyboardEnabled(false);
  };

  const selectPda = () => {
    setInputSource('pda');
    setManualOpen(true);
    setKeyboardEnabled(false);
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
  };

  const toggleManualKeyboard = () => {
    if (inputSource === 'camera') {
      const next = !manualOpen;
      setManualOpen(next);
      setKeyboardEnabled(next);
      if (next) {
        window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
      }
    } else {
      setKeyboardEnabled((prev) => !prev);
      focusInput(true);
    }
  };

  const openEditQuantity = (row: ActiveCountRow) =>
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
    );

  return (
    <div className="space-y-2.5 lg:space-y-4">
      <CountControlHeader
        inputRef={inputRef}
        inputSource={inputSource}
        manualOpen={manualOpen}
        keyboardEnabled={keyboardEnabled}
        codeInput={codeInput}
        cameraFacing={config.cameraFacing}
        scannerPaused={scannerPaused}
        anyModal={anyModal}
        flash={flash}
        askQuantityOnScan={Boolean(config.askQuantityOnScan)}
        expiryCaptureAvailable={expiryCaptureAvailable}
        expiryCaptureEnabled={expiryEnabledForSession}
        isTouchDevice={isTouchDevice}
        skuCount={skuCount}
        units={units}
        blind={blind}
        hasTheoretical={Boolean(session.hasTheoretical)}
        expectedTotal={session.expectedTotal}
        simpleMode={config.simpleMode}
        progress={progress}
        multiGuideAlloc={multiGuideAlloc}
        onSelectCamera={selectCamera}
        onSelectPda={selectPda}
        onToggleAskQuantity={() =>
          store.updateConfig({ askQuantityOnScan: !config.askQuantityOnScan })
        }
        onToggleExpiryCapture={() => {
          const next = !expiryEnabledForSession;
          void store.setSessionExpiryEnabled(session.id, next);
          toast.info(
            next ? 'Vencimientos activados' : 'Vencimientos desactivados',
            next
              ? 'Se pedirá mes y año una vez por SKU nuevo en esta sesión.'
              : 'No se pedirá fecha de vencimiento durante este conteo.',
          );
        }}
        onOpenMovement={() => setMovementOpen(true)}
        onOpenPicker={() => {
          setPendingLearnCode(null);
          setPickerOpen(true);
        }}
        onToggleManualKeyboard={toggleManualKeyboard}
        onOpenScannerModal={() => setScannerOpen(true)}
        onOpenTicket={() => setTicketOpen(true)}
        onScanCamera={(code) => handleScan(code, 'camera')}
        onScannerPausedChange={setScannerPaused}
        onCodeInputChange={setCodeInput}
        onSubmitInput={submitInput}
        onClearCodeInput={() => {
          setCodeInput('');
          focusInput(true);
        }}
      />

      <ActiveProductCard
        activeRow={activeRow}
        blind={blind}
        openSwipe={Boolean(activeRow && openSwipeSku === activeRow.sku)}
        guideHint={
          activeRow && multiGuideAlloc && !blind ? guideHintForSku(activeRow.sku) : null
        }
        expiryEntry={activeRow ? sessionExpiriesMap[activeRow.sku] : undefined}
        expiryCaptureEnabled={expiryEnabledForSession}
        onEditExpiry={(row) =>
          openExpiryPromptForSku({
            sku: row.sku,
            name: row.name,
            barcode: row.barcode || row.sku,
          })
        }
        onOpenSwipeChange={(isOpen) =>
          setOpenSwipeSku(isOpen && activeRow ? activeRow.sku : null)
        }
        onRemove={(row) => void removeProductCount(row)}
        onDecrement={(row) =>
          void applyDelta(row, -1, 'adjust', row.barcode, 'Resta manual')
        }
        onIncrement={(row) =>
          void applyDelta(row, 1, 'manual', row.barcode, 'Suma manual')
        }
        onEditQuantity={openEditQuantity}
        onMatchTheoretical={(row) => void matchTheoreticalCount(row)}
      />

      <CountedRowsList
        otherRows={otherRows}
        pendingExpectedRows={pendingExpectedRows}
        blind={blind}
        openSwipeSku={openSwipeSku}
        pendingOpen={pendingOpen}
        hasMultiGuide={Boolean(multiGuideAlloc)}
        guideHintForSku={guideHintForSku}
        expiryBySku={sessionExpiriesMap}
        expiryCaptureEnabled={expiryEnabledForSession}
        onEditRowExpiry={(row) =>
          openExpiryPromptForSku({
            sku: row.sku,
            name: row.name,
            barcode: row.barcode || row.sku,
          })
        }
        onOpenSwipeSkuChange={setOpenSwipeSku}
        onSelectActiveSku={setActiveSku}
        onGoToReconcile={() =>
          go({ name: 'session', sessionId: session.id, tab: 'reconcile' })
        }
        onRemoveRow={(row) => void removeProductCount(row)}
        onDecrementRow={(row) =>
          void applyDelta(row, -1, 'adjust', row.barcode, 'Resta manual')
        }
        onIncrementRow={(row) =>
          void applyDelta(row, 1, 'manual', row.barcode, 'Suma manual')
        }
        onEditRowQuantity={openEditQuantity}
        onMatchTheoreticalRow={(row) => void matchTheoreticalCount(row)}
        onTogglePendingOpen={() => setPendingOpen((open) => !open)}
        onStartPendingRow={(row) => {
          pendingExpiryAfterQtyRef.current =
            expiryEnabledForSession && !sessionExpiriesMap[row.sku]
              ? {
                  sku: row.sku,
                  name: row.name,
                  barcode: row.barcode || row.sku,
                }
              : null;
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
          );
        }}
        onMatchPendingTheoreticalRow={(row) => void matchTheoreticalCount(row)}
      />

      <QuantityModal
        open={quantityOpen}
        onClose={() => {
          setQuantityOpen(false);
          pendingExpiryAfterQtyRef.current = null;
          if (justQueuedExpiryRef.current) {
            justQueuedExpiryRef.current = false;
            return;
          }
          focusInput();
        }}
        product={quantityTarget}
        initialMode={quantityMode}
        showExpected={!blind}
        onSet={(target) => {
          if (!quantityTarget) return;
          const pendingExpiry =
            target > 0 && pendingExpiryAfterQtyRef.current?.sku === quantityTarget.sku
              ? pendingExpiryAfterQtyRef.current
              : null;
          pendingExpiryAfterQtyRef.current = null;
          if (pendingExpiry) {
            justQueuedExpiryRef.current = true;
            openExpiryPromptForSku(pendingExpiry);
          }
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
              if (!pendingExpiry) focusInput();
            })
            .catch((caught) =>
              notify('error', caught instanceof Error ? caught.message : String(caught)),
            );
        }}
        onDelta={(delta) => {
          if (!quantityTarget) return;
          const pendingExpiry =
            delta > 0 && pendingExpiryAfterQtyRef.current?.sku === quantityTarget.sku
              ? pendingExpiryAfterQtyRef.current
              : null;
          pendingExpiryAfterQtyRef.current = null;
          if (pendingExpiry) {
            justQueuedExpiryRef.current = true;
            openExpiryPromptForSku(pendingExpiry);
          }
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
      <ExpiryCaptureModal
        open={Boolean(expiryTarget)}
        target={expiryTarget}
        onClose={() => {
          setExpiryTarget(null);
          focusInput();
        }}
        onSave={async (mm, yyyy) => {
          if (!expiryTarget) return;
          await store.recordSkuExpiry({
            sessionId: session.id,
            sku: expiryTarget.sku,
            barcode: expiryTarget.barcode,
            productName: expiryTarget.name,
            mm,
            yyyy,
          });
          toast.success(
            `Vencimiento ${mm}/${yyyy}`,
            `${expiryTarget.name} · guardado para VENCIMIENTOS.`,
          );
        }}
        onSkip={async () => {
          if (!expiryTarget) return;
          await store.skipSkuExpiry({
            sessionId: session.id,
            sku: expiryTarget.sku,
            barcode: expiryTarget.barcode,
            productName: expiryTarget.name,
          });
          toast.info('Omitido (>2028)', `${expiryTarget.name} no se subirá a VENCIMIENTOS.`);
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
