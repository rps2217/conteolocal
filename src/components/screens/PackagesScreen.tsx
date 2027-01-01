import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Barcode,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  FlaskConical,
  Keyboard,
  LayoutGrid,
  List,
  PackageCheck,
  Printer,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Modal } from '../ui/Modal';
import { SearchInput } from '../ui/SearchInput';
import { StatCard } from '../ui/StatCard';
import { Toggle } from '../ui/Toggle';
import { useConfirm } from '../ui/Confirm';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import { DailySummaryList } from '../packages/DailySummaryList';
import {
  ScanFeedbackOverlay,
  type ScanFeedbackAlert,
} from '../packages/ScanFeedbackOverlay';
import { LastScannedCard } from '../packages/LastScannedCard';
import { PackageListView, type PackageListSort } from '../packages/PackageListView';
import {
  ShipmentGroupBoard,
  classifyShipmentState,
  type ShipmentStatusFilter,
} from '../ShipmentGroupBoard';

const ManifestImportModal = lazy(() =>
  import('../ManifestImportModal').then((m) => ({ default: m.ManifestImportModal })),
);
const ThermalShipmentReceiptModal = lazy(() =>
  import('../ThermalShipmentReceiptModal').then((m) => ({
    default: m.ThermalShipmentReceiptModal,
  })),
);
const LabelPhotoModal = lazy(() =>
  import('../packages/LabelPhotoModal').then((m) => ({ default: m.LabelPhotoModal })),
);
import type { LabelPhotoTarget } from '../packages/LabelPhotoModal';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import { cn } from '../../lib/cn';
import { useIsTouchDevice } from '../../lib/useMediaQuery';
import { feedback } from '../../lib/feedback';
import { downloadFile, formatNumber } from '../../lib/format';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildManifestByShipmentMap,
  findDispatchForPackage,
  formatContainerDisplay,
  formatContainerShort,
  formatPackageDayHeading,
  packageBarcodeKey,
  packageMatchesScanKey,
  packageReportCsv,
  packageReportFilename,
  parsePackageBarcode,
  resolvePackageParts,
  summarizePackageShipments,
  todayDateLabel,
} from '../../lib/packages';
import { canDeleteSession } from '../../lib/permissions';
import { go } from '../../lib/router';
import { toast } from '../../lib/toast';
import type { PackageScan } from '../../types';

const CONTAINER_PAIRING_WINDOW_MS = 3 * 60_000;

type InputSource = 'camera' | 'pda';

export function PackagesScreen() {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      packages: s.packages,
      manifests: s.manifests,
      preloadedTransfers: s.preloadedTransfers,
      autoPipelineStatus: s.autoPipelineStatus,
    }),
    shallowEqual,
  );
  const preloadedGuideCount = useMemo(
    () => Object.keys(state.preloadedTransfers).length,
    [state.preloadedTransfers],
  );
  const autoPipelineEnabled = state.config.autoPipelineOnScan !== false;
  const confirm = useConfirm();
  const { config } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice = useIsTouchDevice();

  const [inputSource, setInputSource] = useState<InputSource>(() =>
    isTouchDevice ? 'camera' : 'pda',
  );
  const [manualOpen, setManualOpen] = useState(() => !isTouchDevice);
  const [keyboardEnabled, setKeyboardEnabled] = useState(() => !isTouchDevice);
  const [codeInput, setCodeInput] = useState('');
  const [scannerPaused, setScannerPaused] = useState(false);
  const [flash, setFlash] = useState<ScannerFlashSignal | null>(null);
  const [dateFilter, setDateFilter] = useState<string>(todayDateLabel);
  const [query, setQuery] = useState('');
  const [listSort, setListSort] = useState<PackageListSort>('asc');
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [editingShipment, setEditingShipment] = useState<string | null>(null);
  const [expectedInput, setExpectedInput] = useState('');
  const [selectedShipments, setSelectedShipments] = useState<string[]>([]);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [manifestModalOpen, setManifestModalOpen] = useState(false);
  const [lastScannedModalOpen, setLastScannedModalOpen] = useState(false);
  const [scanAlert, setScanAlert] = useState<ScanFeedbackAlert | null>(null);
  const scanAlertTimerRef = useRef<number | null>(null);
  const [labelPhotoTarget, setLabelPhotoTarget] = useState<LabelPhotoTarget | null>(null);
  const [lookingUpShipment, setLookingUpShipment] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grouped' | 'list'>('grouped');
  const [statusFilter, setStatusFilter] = useState<ShipmentStatusFilter>('all');
  const boardRef = useRef<HTMLDivElement>(null);

  const gmailBridgeEnabled = Boolean(
    config.gmailManifestsEnabled && (config.gmailBridgeUrl ?? '').trim(),
  );

  const triggerScanAlert = useCallback(
    (payload: Omit<ScanFeedbackAlert, 'key'>) => {
      if (scanAlertTimerRef.current !== null) {
        window.clearTimeout(scanAlertTimerRef.current);
      }
      const durationMs =
        payload.durationMs ?? (payload.size === 'compact' ? 1500 : payload.tone === 'warning' ? 2300 : 1750);
      setScanAlert({ ...payload, key: Date.now(), durationMs });
      scanAlertTimerRef.current = window.setTimeout(() => {
        setScanAlert(null);
        scanAlertTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (scanAlertTimerRef.current !== null) {
        window.clearTimeout(scanAlertTimerRef.current);
      }
    };
  }, []);

  const handleLookupShipmentInvoice = useCallback(
    async (target: { shipment: string; orders: string[]; containers: string[] }) => {
      if (lookingUpShipment) return;
      setLookingUpShipment(target.shipment);
      try {
        const res = await store.syncOrderDispatchesFromGmail({
          targetOrders: target.orders,
          targetContainers: target.containers,
          includeMatched: true,
        });
        if (!res.ok) {
          toast.warning(
            'No se pudo consultar Gmail',
            res.message ?? 'Verifica la conexión con GmailBridge.',
          );
          return;
        }
        if (res.invoices.length > 0) {
          const detail = res.invoices
            .map((item) =>
              item.invoices.length > 0
                ? `Ord. ${item.orderNumber} → Fact. ${item.invoices.join(', ')}`
                : `Ord. ${item.orderNumber} encontrada`,
            )
            .join(' · ');
          toast.success('Factura vinculada desde Gmail', detail);
        } else {
          toast.info(
            'Sin aviso en Gmail',
            res.message ??
              'No se encontró factura para este envío. Prueba los accesos directos para buscarlo manualmente.',
          );
        }
      } finally {
        setLookingUpShipment(null);
      }
    },
    [lookingUpShipment],
  );
  const demoSeqRef = useRef(0);

  const today = todayDateLabel();
  const blockDuplicates = config.blockDuplicatePackages ?? true;
  const canDeleteBatch = canDeleteSession(config.role);

  const livePackages = useMemo(
    () => state.packages.filter((item) => !item.deletedAt),
    [state.packages],
  );

  const liveManifests = useMemo(
    () => state.manifests.filter((item) => !item.deletedAt),
    [state.manifests],
  );

  const manifestByShipment = useMemo(
    () => buildManifestByShipmentMap(liveManifests),
    [liveManifests],
  );

  const dispatchByOrder = useMemo(
    () => buildDispatchByOrderMap(liveManifests),
    [liveManifests],
  );

  const dispatchByContainer = useMemo(
    () => buildDispatchByContainerMap(liveManifests),
    [liveManifests],
  );

  const availableDates = useMemo(() => {
    const dates = new Set<string>([today]);
    for (const item of livePackages) {
      if (item.dateLabel) dates.add(item.dateLabel);
    }
    return [...dates].sort((a, b) => b.localeCompare(a));
  }, [livePackages, today]);

  const dailySummary = useMemo(() => {
    const byDate = new Map<string, { dateLabel: string; dayLabel: string; count: number }>();
    for (const item of livePackages) {
      if (!item.dateLabel) continue;
      const existing = byDate.get(item.dateLabel);
      if (existing) {
        existing.count += 1;
      } else {
        byDate.set(item.dateLabel, {
          dateLabel: item.dateLabel,
          dayLabel: item.dayLabel || 'Día',
          count: 1,
        });
      }
    }
    return [...byDate.values()].sort((a, b) => b.dateLabel.localeCompare(a.dateLabel));
  }, [livePackages]);

  const orderedByDay = useMemo(() => {
    const countsByDay = new Map<string, number>();
    const seenByDay = new Map<string, Set<string>>();
    const enriched = new Map<string, { indexInDay: number; duplicateInDay: boolean }>();
    const sortedAsc = [...livePackages].sort((a, b) => a.createdAt - b.createdAt);
    for (const item of sortedAsc) {
      const nextIndex = (countsByDay.get(item.dateLabel) ?? 0) + 1;
      countsByDay.set(item.dateLabel, nextIndex);
      let seen = seenByDay.get(item.dateLabel);
      if (!seen) {
        seen = new Set<string>();
        seenByDay.set(item.dateLabel, seen);
      }
      const key = packageBarcodeKey(item.barcode);
      const mainKind = parsePackageBarcode(item.barcode).kind;
      const containerKey = item.containerCode ? packageBarcodeKey(item.containerCode) : '';
      // La Orden de Despacho (ej. 257077) se repite entre varios bultos del mismo pedido; nunca se marca como duplicado.
      const duplicateInDay =
        (mainKind !== 'order' && key.length > 0 && seen.has(key)) ||
        (containerKey.length > 0 && seen.has(containerKey));
      if (mainKind !== 'order' && key) seen.add(key);
      if (containerKey) seen.add(containerKey);
      enriched.set(item.id, { indexInDay: nextIndex, duplicateInDay });
    }
    return enriched;
  }, [livePackages]);

  const todayCount = useMemo(
    () => livePackages.filter((item) => item.dateLabel === today).length,
    [livePackages, today],
  );

  const allShipmentSummaries = useMemo(
    () =>
      summarizePackageShipments(
        livePackages,
        config.packageExpectedByShipment,
        liveManifests,
      ),
    [livePackages, config.packageExpectedByShipment, liveManifests],
  );

  const scannedShipmentsSet = useMemo(
    () => new Set(allShipmentSummaries.map((entry) => entry.shipment)),
    [allShipmentSummaries],
  );

  // En vista por día mostramos los envíos con movimiento ese día MÁS los que siguen incompletos de días anteriores.
  const shipmentSummaries = useMemo(() => {
    if (dateFilter === 'all') return allShipmentSummaries;
    return allShipmentSummaries.filter(
      (entry) => entry.dates.includes(dateFilter) || entry.missingNumbers.length > 0,
    );
  }, [allShipmentSummaries, dateFilter]);

  const incompleteShipments = useMemo(
    () => shipmentSummaries.filter((entry) => entry.missingNumbers.length > 0),
    [shipmentSummaries],
  );

  const completeShipmentsCount = useMemo(
    () =>
      shipmentSummaries.filter((entry) => classifyShipmentState(entry) === 'complete').length,
    [shipmentSummaries],
  );

  const totalMissingPackages = useMemo(
    () => incompleteShipments.reduce((sum, entry) => sum + entry.missingNumbers.length, 0),
    [incompleteShipments],
  );

  const validSelectedShipments = useMemo(() => {
    const valid = new Set(allShipmentSummaries.map((entry) => entry.shipment));
    return selectedShipments.filter((shipment) => valid.has(shipment));
  }, [selectedShipments, allShipmentSummaries]);

  const filteredPackages = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const compactNeedle = needle.replace(/[\s+()-]+/g, '');
    return [...livePackages]
      .filter((item) => {
        if (dateFilter !== 'all' && item.dateLabel !== dateFilter) return false;
        if (!needle) return true;
        const parts = resolvePackageParts(item);
        const key = packageBarcodeKey(item.barcode).toLowerCase();
        const containerKey = parts.containerCode?.toLowerCase() ?? '';
        const containerDisplay = parts.containerCode
          ? formatContainerDisplay(parts.containerCode).toLowerCase()
          : '';
        const manifest = parts.shipment ? manifestByShipment.get(parts.shipment) : undefined;
        const dispatch =
          parts.orderNumber || parts.containerCode
            ? findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer)
            : undefined;
        return (
          item.barcode.toLowerCase().includes(needle) ||
          (compactNeedle.length > 0 && key.includes(compactNeedle)) ||
          (compactNeedle.length > 0 && containerKey.includes(compactNeedle)) ||
          containerDisplay.includes(needle) ||
          Boolean(parts.routing?.toLowerCase().includes(needle)) ||
          Boolean(parts.shipment?.toLowerCase().includes(needle)) ||
          Boolean(parts.packageNumber?.toLowerCase().includes(needle)) ||
          Boolean(parts.orderNumber?.toLowerCase().includes(needle)) ||
          Boolean(dispatch?.reference?.toLowerCase().includes(needle)) ||
          Boolean(manifest?.recipient.toLowerCase().includes(needle)) ||
          Boolean(manifest?.commune?.toLowerCase().includes(needle)) ||
          Boolean(manifest?.reference?.toLowerCase().includes(needle)) ||
          Boolean(manifest?.manifestNumber.toLowerCase().includes(needle)) ||
          item.dayLabel.toLowerCase().includes(needle) ||
          item.dateLabel.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => {
        if (listSort === 'desc') return b.createdAt - a.createdAt;
        if (listSort === 'package') {
          const partsA = resolvePackageParts(a);
          const partsB = resolvePackageParts(b);
          const hasNumA = Boolean(partsA.packageNumber);
          const hasNumB = Boolean(partsB.packageNumber);
          if (hasNumA !== hasNumB) return hasNumA ? -1 : 1;
          if (hasNumA && hasNumB) {
            const shipCmp = (partsA.shipment ?? '').localeCompare(partsB.shipment ?? '');
            if (shipCmp !== 0) return shipCmp;
            const numA = Number.parseInt(partsA.packageNumber ?? '0', 10);
            const numB = Number.parseInt(partsB.packageNumber ?? '0', 10);
            if (numA !== numB) return numA - numB;
          }
        }
        return a.createdAt - b.createdAt;
      });
  }, [
    livePackages,
    manifestByShipment,
    dispatchByOrder,
    dispatchByContainer,
    dateFilter,
    query,
    listSort,
  ]);

  const lastScanned = useMemo(() => {
    if (filteredPackages.length === 0) return null;
    let latest = filteredPackages[0];
    for (let i = 1; i < filteredPackages.length; i += 1) {
      if (filteredPackages[i].createdAt > latest.createdAt) {
        latest = filteredPackages[i];
      }
    }
    return latest;
  }, [filteredPackages]);

  const focusInput = useCallback(
    (forceShow = false) => {
      if (inputSource === 'camera' && !manualOpen && !forceShow) return;
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 60);
    },
    [inputSource, manualOpen],
  );

  useEffect(() => {
    if (inputSource === 'camera') return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [inputSource]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const handleScan = useCallback(
    async (raw: string) => {
      const parsed = parsePackageBarcode(raw);
      if (!parsed.formatted) return;
      const currentDay = todayDateLabel();
      const todayLive = store
        .getSnapshot()
        .packages.filter((item) => !item.deletedAt && item.dateLabel === currentDay);
      const isDuplicate = todayLive.some((item) => packageMatchesScanKey(item, parsed));
      const shortCode =
        parsed.shipment && parsed.packageNumber
          ? `${parsed.shipment} · bulto ${parsed.packageNumber}`
          : parsed.kind === 'container' && parsed.containerCode
            ? `Contenedor ${formatContainerShort(parsed.containerCode)}`
            : parsed.kind === 'order' && parsed.orderNumber
              ? `Orden ${parsed.orderNumber}`
              : parsed.formatted;

      if (isDuplicate && blockDuplicates) {
        const headline =
          parsed.kind === 'container'
            ? 'Contenedor ya pisteado'
            : parsed.kind === 'order'
              ? 'Orden ya pisteada'
              : 'Bulto ya pisteado';
        triggerScanAlert({
          tone: 'duplicate',
          headline,
          subtitle: 'Bloqueado · no se volvió a sumar',
          code: shortCode,
          flash: 'double',
          size: 'prominent',
        });
        setFlash({
          key: Date.now(),
          kind: 'duplicate',
          title: `Ya pisteado hoy · ${shortCode}`,
        });
        feedback('duplicate', { sound: config.sound, vibrate: config.vibrate });
        if (dateFilter !== 'all' && dateFilter !== currentDay) {
          setDateFilter(currentDay);
        }
        focusInput();
        return;
      }

      const sortedDesc = [...todayLive].sort((a, b) => b.createdAt - a.createdAt);
      const previousScan = sortedDesc[0];
      const latestParts = previousScan ? resolvePackageParts(previousScan) : null;
      const elapsedSinceLast = previousScan ? Date.now() - previousScan.createdAt : Infinity;
      const withinPairingWindow = Boolean(
        previousScan && elapsedSinceLast <= CONTAINER_PAIRING_WINDOW_MS,
      );

      // Vinculación automática hasta 3 etiquetas en un solo bulto (sin contar doble):
      // A) Orden de Despacho Knop Laboratorios (ej. 257077) -> se repite entre bultos del mismo pedido
      if (parsed.kind === 'order' && parsed.orderNumber) {
        const isLatestOrderOnly = Boolean(
          previousScan &&
            latestParts &&
            !latestParts.shipment &&
            !latestParts.containerCode &&
            latestParts.orderNumber,
        );
        if (
          withinPairingWindow &&
          previousScan &&
          latestParts?.orderNumber === parsed.orderNumber &&
          (isLatestOrderOnly || elapsedSinceLast <= 5_000)
        ) {
          triggerScanAlert({
            tone: 'warning',
            headline: isLatestOrderOnly ? 'Orden lista' : 'Orden ya vinculada',
            subtitle: isLatestOrderOnly
              ? 'Escanea el contenedor o envío para vincular'
              : 'Este bulto ya tiene esta orden',
            code: `Orden ${parsed.orderNumber}`,
            flash: 'single',
            size: 'compact',
          });
          setFlash({
            key: Date.now(),
            kind: 'warn',
            title: isLatestOrderOnly
              ? `Orden ${parsed.orderNumber} lista · escanea el contenedor o envío`
              : `Este bulto ya tiene la Orden ${parsed.orderNumber}`,
          });
          feedback('warn', { sound: config.sound, vibrate: config.vibrate });
          focusInput();
          return;
        }
        if (
          withinPairingWindow &&
          previousScan &&
          latestParts &&
          !latestParts.orderNumber &&
          (latestParts.shipment || latestParts.containerCode)
        ) {
          const linked = await store.linkPackageOrder(previousScan.id, parsed.orderNumber);
          if (linked) {
            const targetLabel = latestParts.packageNumber
              ? `Bulto ${latestParts.packageNumber}`
              : latestParts.containerCode
                ? `Contenedor ${formatContainerShort(latestParts.containerCode)}`
                : `Envío ${latestParts.shipment}`;
            triggerScanAlert({
              tone: 'info',
              headline: 'Orden vinculada',
              subtitle: `Asociada a ${targetLabel}`,
              code: `Orden ${parsed.orderNumber}`,
              flash: 'none',
              size: 'compact',
            });
            setFlash({
              key: Date.now(),
              kind: 'match',
              title: `Orden ${parsed.orderNumber} vinculada a ${targetLabel}`,
            });
            feedback('match', { sound: config.sound, vibrate: config.vibrate });
            if (dateFilter !== 'all' && dateFilter !== linked.dateLabel) {
              setDateFilter(linked.dateLabel);
            }
            focusInput();
            return;
          }
        }
      }

      // B) Contenedor Knop (00...) leído después de CorreosChile o después de una Orden suelta
      if (
        !isDuplicate &&
        parsed.kind === 'container' &&
        parsed.containerCode &&
        withinPairingWindow &&
        previousScan &&
        !latestParts?.containerCode &&
        (latestParts?.shipment || latestParts?.orderNumber)
      ) {
        const linked = await store.linkPackageContainer(previousScan.id, parsed.containerCode);
        if (linked) {
          const targetLabel = latestParts?.packageNumber
            ? `Bulto ${latestParts.packageNumber}`
            : latestParts?.shipment
              ? `Envío ${latestParts.shipment}`
              : `Orden ${latestParts?.orderNumber}`;
          triggerScanAlert({
            tone: 'info',
            headline: 'Contenedor vinculado',
            subtitle: `Asociado a ${targetLabel}`,
            code: formatContainerShort(parsed.containerCode),
            flash: 'none',
            size: 'compact',
          });
          setFlash({
            key: Date.now(),
            kind: 'match',
            title: `Vinculado a ${targetLabel} · Contenedor ${formatContainerShort(parsed.containerCode)}`,
          });
          feedback('match', { sound: config.sound, vibrate: config.vibrate });
          if (dateFilter !== 'all' && dateFilter !== linked.dateLabel) {
            setDateFilter(linked.dateLabel);
          }
          focusInput();
          return;
        }
      }

      // C) CorreosChile leído después de un Contenedor Knop o de una Orden suelta
      if (
        !isDuplicate &&
        parsed.kind === 'carrier' &&
        withinPairingWindow &&
        previousScan &&
        !latestParts?.shipment &&
        (latestParts?.containerCode || latestParts?.orderNumber)
      ) {
        const prevCarrier = sortedDesc.find(
          (item) => item.id !== previousScan.id && resolvePackageParts(item).shipment,
        );
        const prevCarrierShipment = prevCarrier
          ? resolvePackageParts(prevCarrier).shipment
          : undefined;
        const attached = await store.attachCarrierToPackage(previousScan.id, parsed.raw);
        if (attached) {
          const snapshot = store.getSnapshot();
          const allLive = snapshot.packages.filter((item) => !item.deletedAt);
          const liveMf = snapshot.manifests.filter((item) => !item.deletedAt);
          const allSummaries = summarizePackageShipments(
            allLive,
            snapshot.config.packageExpectedByShipment,
            liveMf,
          );
          const activeShipment = parsed.shipment
            ? allSummaries.find((entry) => entry.shipment === parsed.shipment)
            : undefined;

          let prevIncomplete: { shipment: string; missingCount: number; missingSummary: string } | null = null;
          if (
            prevCarrierShipment &&
            parsed.shipment &&
            prevCarrierShipment !== parsed.shipment
          ) {
            const prevSummary = allSummaries.find((entry) => entry.shipment === prevCarrierShipment);
            if (prevSummary && prevSummary.missingNumbers.length > 0) {
              prevIncomplete = {
                shipment: prevSummary.shipment,
                missingCount: prevSummary.missingNumbers.length,
                missingSummary: prevSummary.missingSummary,
              };
            }
          }

          const isCompleted = Boolean(
            activeShipment &&
              activeShipment.missingNumbers.length === 0 &&
              activeShipment.expectedTotal > 1,
          );
          const kind: 'ok' | 'match' = isCompleted ? 'match' : 'ok';

          const pairedSuffix = latestParts?.containerCode
            ? formatContainerShort(latestParts.containerCode)
            : `Orden ${latestParts?.orderNumber}`;

          let flashTitle: string;
          if (activeShipment && activeShipment.missingNumbers.length > 0) {
            const missingCount = activeShipment.missingNumbers.length;
            const faltaLabel =
              missingCount === 1
                ? `Falta 1 (${activeShipment.missingSummary})`
                : `Faltan ${missingCount} (${activeShipment.missingSummary})`;
            flashTitle = `Bulto ${parsed.packageNumber ?? ''} + ${pairedSuffix} · ${faltaLabel}`.trim();
          } else if (isCompleted && activeShipment) {
            const spanNote =
              activeShipment.dates.length > 1 ? ` en ${activeShipment.dates.length} días` : '';
            flashTitle = `Envío ${activeShipment.shipment} completo${spanNote} (${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal})`;
          } else {
            flashTitle = `Bulto ${parsed.packageNumber ?? ''} vinculado a ${pairedSuffix}`.trim();
          }

          if (prevIncomplete) {
            triggerScanAlert({
              tone: 'warning',
              headline: 'Envío anterior incompleto',
              subtitle:
                prevIncomplete.missingCount === 1
                  ? `Faltó 1 bulto: ${prevIncomplete.missingSummary}`
                  : `Faltaron ${prevIncomplete.missingCount} bultos: ${prevIncomplete.missingSummary}`,
              code: `Envío ${prevIncomplete.shipment}`,
              flash: 'single',
              size: 'prominent',
            });
          } else if (isCompleted && activeShipment) {
            const spanNote =
              activeShipment.dates.length > 1 ? ` (${activeShipment.dates.length} días)` : '';
            triggerScanAlert({
              tone: 'success',
              headline: 'Envío completo',
              subtitle: `${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal} bultos registrados${spanNote}`,
              code: activeShipment.shipment,
              flash: 'single',
              size: 'prominent',
            });
          } else {
            triggerScanAlert({
              tone: 'info',
              headline: 'Etiqueta vinculada',
              subtitle: `Bulto ${parsed.packageNumber ?? ''} unido a ${pairedSuffix}`.trim(),
              code: parsed.shipment || undefined,
              flash: 'none',
              size: 'compact',
            });
          }

          setFlash({
            key: Date.now(),
            kind,
            title: flashTitle,
          });
          feedback(prevIncomplete ? 'warn' : kind, {
            sound: config.sound,
            vibrate: config.vibrate,
          });
          if (dateFilter !== 'all' && dateFilter !== attached.dateLabel) {
            setDateFilter(attached.dateLabel);
          }
          focusInput();
          return;
        }
      }

      const prevShipment = previousScan ? resolvePackageParts(previousScan).shipment : undefined;

      const created = await store.addPackageScan(parsed.raw || parsed.formatted);
      if (!created) return;

      const snapshot = store.getSnapshot();
      const allLive = snapshot.packages.filter((item) => !item.deletedAt);
      const liveMf = snapshot.manifests.filter((item) => !item.deletedAt);
      const dayPackages = allLive.filter((item) => item.dateLabel === created.dateLabel);
      const nextCount = dayPackages.length;
      const allSummaries = summarizePackageShipments(
        allLive,
        snapshot.config.packageExpectedByShipment,
        liveMf,
      );
      const activeShipment = parsed.shipment
        ? allSummaries.find((entry) => entry.shipment === parsed.shipment)
        : undefined;

      let prevIncomplete: { shipment: string; missingCount: number; missingSummary: string } | null = null;
      if (prevShipment && parsed.shipment && prevShipment !== parsed.shipment) {
        const prevSummary = allSummaries.find((entry) => entry.shipment === prevShipment);
        if (prevSummary && prevSummary.missingNumbers.length > 0) {
          prevIncomplete = {
            shipment: prevSummary.shipment,
            missingCount: prevSummary.missingNumbers.length,
            missingSummary: prevSummary.missingSummary,
          };
        }
      }

      const isCompleted = Boolean(
        !isDuplicate &&
          activeShipment &&
          activeShipment.missingNumbers.length === 0 &&
          activeShipment.expectedTotal > 1,
      );
      const kind: 'ok' | 'duplicate' | 'match' = isDuplicate
        ? 'duplicate'
        : isCompleted
          ? 'match'
          : 'ok';

      if (isDuplicate) {
        const headline =
          parsed.kind === 'container'
            ? 'Contenedor ya pisteado'
            : parsed.kind === 'order'
              ? 'Orden ya pisteada'
              : 'Bulto ya pisteado';
        triggerScanAlert({
          tone: 'duplicate',
          headline,
          subtitle: `Se registró repetido (#${formatNumber(nextCount)})`,
          code: shortCode,
          flash: 'double',
          size: 'prominent',
        });
      } else if (prevIncomplete) {
        triggerScanAlert({
          tone: 'warning',
          headline: 'Envío anterior incompleto',
          subtitle:
            prevIncomplete.missingCount === 1
              ? `Faltó 1 bulto: ${prevIncomplete.missingSummary}`
              : `Faltaron ${prevIncomplete.missingCount} bultos: ${prevIncomplete.missingSummary}`,
          code: `Envío ${prevIncomplete.shipment}`,
          flash: 'single',
          size: 'prominent',
        });
      } else if (isCompleted && activeShipment) {
        const spanNote =
          activeShipment.dates.length > 1 ? ` (${activeShipment.dates.length} días)` : '';
        triggerScanAlert({
          tone: 'success',
          headline: 'Envío completo',
          subtitle: `${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal} bultos registrados${spanNote}`,
          code: activeShipment.shipment,
          flash: 'single',
          size: 'prominent',
        });
      }

      const recipientPrefix = activeShipment?.manifestRecipient
        ? `${activeShipment.manifestRecipient} · `
        : '';
      let flashTitle: string;
      if (isDuplicate) {
        flashTitle = `Repetido hoy · ${shortCode} (#${formatNumber(nextCount)})`;
      } else if (activeShipment && activeShipment.missingNumbers.length > 0) {
        const missingCount = activeShipment.missingNumbers.length;
        const faltaLabel =
          missingCount === 1
            ? `Falta 1 (${activeShipment.missingSummary})`
            : `Faltan ${missingCount} (${activeShipment.missingSummary})`;
        flashTitle = `${recipientPrefix}Bulto ${parsed.packageNumber ?? ''} · ${faltaLabel}`.trim();
      } else if (isCompleted && activeShipment) {
        const spanNote =
          activeShipment.dates.length > 1 ? ` en ${activeShipment.dates.length} días` : '';
        flashTitle = `${recipientPrefix}Envío ${activeShipment.shipment} completo${spanNote} (${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal})`;
      } else if (activeShipment?.manifestRecipient) {
        flashTitle = `${activeShipment.manifestRecipient} · Bulto #${formatNumber(nextCount)}`;
      } else if (parsed.kind === 'container') {
        flashTitle = `Contenedor #${formatNumber(nextCount)} · ${parsed.formatted}`;
      } else if (parsed.kind === 'order') {
        flashTitle = `Orden ${parsed.orderNumber} · escanea contenedor o envío`;
      } else {
        flashTitle = `Bulto #${formatNumber(nextCount)} · ${shortCode}`;
      }

      setFlash({
        key: Date.now(),
        kind,
        title: flashTitle,
      });
      feedback(prevIncomplete && !isDuplicate ? 'warn' : kind, {
        sound: config.sound,
        vibrate: config.vibrate,
      });
      if (dateFilter !== 'all' && dateFilter !== created.dateLabel) {
        setDateFilter(created.dateLabel);
      }
      focusInput();
    },
    [blockDuplicates, config.sound, config.vibrate, dateFilter, focusInput, triggerScanAlert],
  );

  const submitInput = () => {
    const value = codeInput;
    setCodeInput('');
    if (value.trim()) void handleScan(value);
    else focusInput(true);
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

  const removeScan = async (item: PackageScan, skipConfirm = false) => {
    if (!skipConfirm) {
      const ok = await confirm({
        title: 'Anular lectura de bulto',
        message: (
          <span>
            Se quitará la lectura <strong className="font-mono">{item.barcode}</strong> de las{' '}
            <strong>{item.timeLabel}</strong> ({item.dayLabel} {item.dateLabel}).
          </span>
        ),
        confirmLabel: 'Anular lectura',
        variant: 'danger',
      });
      if (!ok) return;
    }
    await store.deletePackageScan(item.id);
    toast.info('Lectura anulada', `${item.barcode} · ${item.timeLabel}`);
    focusInput();
  };

  const removeDayBatch = async (entry: { dateLabel: string; dayLabel: string; count: number }) => {
    if (!canDeleteBatch) return;
    const targets = livePackages.filter((item) => item.dateLabel === entry.dateLabel);
    if (targets.length === 0) return;
    const label = entry.dateLabel === today ? 'de hoy' : `del ${entry.dateLabel}`;
    const ok = await confirm({
      title: `Eliminar bultos ${label}`,
      message: (
        <span>
          Se anularán <strong>{formatNumber(targets.length)}</strong>{' '}
          {targets.length === 1 ? 'lectura' : 'lecturas'} de{' '}
          <strong>
            {entry.dayLabel} {entry.dateLabel}
          </strong>{' '}
          en este equipo y en Google Sheets.
        </span>
      ),
      confirmLabel: `Eliminar ${formatNumber(targets.length)} ${targets.length === 1 ? 'bulto' : 'bultos'}`,
      variant: 'danger',
    });
    if (!ok) return;
    const deleted = await store.deletePackageScans(targets.map((item) => item.id));
    if (dateFilter === entry.dateLabel) {
      setDateFilter(today);
    }
    toast.info('Jornada eliminada', `${formatNumber(deleted)} lecturas anuladas (${entry.dateLabel}).`);
    focusInput();
  };

  const removeShipmentBatch = async (shipment: string) => {
    if (!canDeleteBatch) return;
    const targets = livePackages.filter(
      (item) => resolvePackageParts(item).shipment === shipment,
    );
    if (targets.length === 0) return;
    const uniqueDates = [...new Set(targets.map((item) => item.dateLabel).filter(Boolean))].sort();
    const scopeText =
      uniqueDates.length > 1
        ? `acumuladas en ${uniqueDates.length} días`
        : uniqueDates.length === 1
          ? `del ${uniqueDates[0]}`
          : 'de todos los días';
    const ok = await confirm({
      title: `Eliminar envío ${shipment}`,
      message: (
        <span>
          Se anularán <strong>{formatNumber(targets.length)}</strong>{' '}
          {targets.length === 1 ? 'lectura' : 'lecturas'} del envío{' '}
          <strong className="font-mono">{shipment}</strong> ({scopeText}) en este equipo y en
          Google Sheets.
        </span>
      ),
      confirmLabel: 'Eliminar envío',
      variant: 'danger',
    });
    if (!ok) return;
    const targetIds = new Set(targets.map((item) => item.id));
    const deleted = await store.deletePackageScans(targets.map((item) => item.id));
    const remainingForShipment = livePackages.some(
      (item) => !targetIds.has(item.id) && resolvePackageParts(item).shipment === shipment,
    );
    if (!remainingForShipment) {
      store.savePackageShipmentExpected(shipment, null);
    }
    if (query.trim() === shipment) setQuery('');
    if (editingShipment === shipment) setEditingShipment(null);
    toast.info('Envío eliminado', `${formatNumber(deleted)} lecturas anuladas (${shipment}).`);
    focusInput();
  };

  const removeFilteredBatch = async () => {
    if (!canDeleteBatch || filteredPackages.length === 0) return;
    const scopeLabel = query.trim()
      ? `que coinciden con «${query.trim()}»`
      : dateFilter === 'all'
        ? 'de todo el histórico'
        : dateFilter === today
          ? 'del día de hoy'
          : `del ${dateFilter}`;
    const ok = await confirm({
      title: 'Eliminar lote visible',
      message: (
        <span>
          Se anularán <strong>{formatNumber(filteredPackages.length)}</strong>{' '}
          {filteredPackages.length === 1 ? 'lectura' : 'lecturas'} {scopeLabel} en este equipo y en
          Google Sheets.
        </span>
      ),
      confirmLabel: `Eliminar ${formatNumber(filteredPackages.length)} ${filteredPackages.length === 1 ? 'bulto' : 'bultos'}`,
      variant: 'danger',
    });
    if (!ok) return;
    const deleted = await store.deletePackageScans(filteredPackages.map((item) => item.id));
    if (query.trim()) setQuery('');
    toast.info('Lote eliminado', `${formatNumber(deleted)} lecturas anuladas.`);
    focusInput();
  };

  const exportCsv = () => {
    const rows =
      dateFilter === 'all'
        ? livePackages
        : livePackages.filter((item) => item.dateLabel === dateFilter);
    if (rows.length === 0) {
      toast.warning('Sin lecturas para exportar', 'Escanea al menos un bulto primero.');
      return;
    }
    downloadFile(
      packageReportFilename(dateFilter),
      packageReportCsv(rows, liveManifests),
      'text/csv;charset=utf-8',
    );
  };

  const activeTotalLabel =
    dateFilter === 'all'
      ? 'Total histórico'
      : dateFilter === today
        ? 'Bultos hoy'
        : `Bultos · ${dateFilter}`;

  const simulateDemoScan = () => {
    demoSeqRef.current += 1;
    const n = demoSeqRef.current;
    // Secuencia: bulto 004 + contenedor Knop + orden 257077 (vinculación en 3 pasos) + serie 008, 005, 002, 007
    const sequence = [
      '11012434017880082122963004',
      '00277925500000359352',
      '257077',
      '11012434017880082122963008',
      '11012434017880082122963005',
      '11012434017880082122963002',
      '11012434017880082122963007',
    ];
    const code =
      n <= sequence.length
        ? sequence[n - 1]
        : `11012434017880082122963${String(1 + n).padStart(3, '0')}`;
    void handleScan(code);
  };

  const unlinkContainer = async (item: PackageScan) => {
    const updated = await store.unlinkPackageContainer(item.id);
    if (!updated) return;
    toast.info('Contenedor desvinculado', 'Puedes volver a pistolear la etiqueta en otro bulto.');
    focusInput();
  };

  const unlinkOrder = async (item: PackageScan) => {
    const updated = await store.unlinkPackageOrder(item.id);
    if (!updated) return;
    toast.info('Orden desvinculada', 'Puedes volver a pistolear el código de orden en otro bulto.');
    focusInput();
  };

  const openExpectedEditor = (shipment: string, currentValue: number) => {
    if (editingShipment === shipment) {
      setEditingShipment(null);
      return;
    }
    setEditingShipment(shipment);
    setExpectedInput(String(currentValue));
  };

  const saveExpectedForShipment = (shipment: string) => {
    const parsedTotal = Number.parseInt(expectedInput.replace(/\D/g, ''), 10);
    if (!Number.isFinite(parsedTotal) || parsedTotal < 1) {
      toast.warning('Total inválido', 'Ingresa un número mayor a 0 (ej. 16).');
      return;
    }
    store.savePackageShipmentExpected(shipment, parsedTotal);
    setEditingShipment(null);
    focusInput();
  };

  const cycleListSort = () => {
    setListSort((prev) =>
      prev === 'asc' ? 'package' : prev === 'package' ? 'desc' : 'asc',
    );
  };

  const toggleSelectShipment = (shipment: string) => {
    setSelectedShipments((prev) =>
      prev.includes(shipment) ? prev.filter((item) => item !== shipment) : [...prev, shipment],
    );
  };

  const handleJumpToStatus = (target: ShipmentStatusFilter) => {
    const next: ShipmentStatusFilter =
      viewMode === 'grouped' && statusFilter === target ? 'all' : target;
    setViewMode('grouped');
    setStatusFilter(next);
    window.setTimeout(() => {
      boardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const openThermalPrint = () => {
    if (allShipmentSummaries.length === 0) {
      toast.warning('Sin envíos para imprimir', 'Escanea al menos un envío de transporte primero.');
      return;
    }
    if (validSelectedShipments.length === 0) {
      const fromFiltered = [
        ...new Set(
          filteredPackages
            .map((item) => resolvePackageParts(item).shipment)
            .filter((s): s is string => Boolean(s)),
        ),
      ];
      if (fromFiltered.length > 0) {
        setSelectedShipments(fromFiltered);
      } else if (shipmentSummaries.length > 0) {
        setSelectedShipments(shipmentSummaries.map((entry) => entry.shipment));
      } else {
        setSelectedShipments(allShipmentSummaries.map((entry) => entry.shipment));
      }
    }
    setPrintModalOpen(true);
  };

  return (
    <AppShell
      route={{ name: 'packages' }}
      title="Bultos cerrados"
      subtitle="Etiquetas de logística y contenedores SSCC"
      actions={
        <div className="flex items-center gap-2">
          {config.demo ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={simulateDemoScan}
              className="whitespace-nowrap shrink-0"
              icon={<FlaskConical className="h-4 w-4 text-info" />}
            >
              <span className="hidden sm:inline">Simular pistoleo</span>
              <span className="sm:hidden">Simular</span>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setManifestModalOpen(true)}
            className="whitespace-nowrap shrink-0"
            icon={<FileText className="h-4 w-4 text-brand" />}
          >
            <span className="hidden sm:inline">
              Manifiestos{manifestByShipment.size > 0 ? ` (${manifestByShipment.size})` : ''}
            </span>
            <span className="sm:hidden">
              Manif.{manifestByShipment.size > 0 ? ` (${manifestByShipment.size})` : ''}
            </span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={openThermalPrint}
            disabled={allShipmentSummaries.length === 0}
            className="hidden md:inline-flex whitespace-nowrap shrink-0"
            icon={<Printer className="h-4 w-4" />}
          >
            <span>
              Ticket 80 mm
              {validSelectedShipments.length > 0 ? ` (${validSelectedShipments.length})` : ''}
            </span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={exportCsv}
            disabled={filteredPackages.length === 0}
            className="whitespace-nowrap shrink-0"
            icon={<Download className="h-4 w-4" />}
          >
            <span className="hidden sm:inline">Exportar CSV</span>
            <span className="sm:hidden">CSV</span>
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,320px)_1fr] lg:items-start lg:gap-5 xl:grid-cols-[minmax(0,380px)_1fr] xl:gap-6">
        {/* Columna de escaneo continuo */}
        <div className="space-y-2.5 lg:sticky lg:top-24 lg:space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  setInputSource('camera');
                  setManualOpen(false);
                  setKeyboardEnabled(false);
                }}
                className={cn(
                  'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
                  inputSource === 'camera'
                    ? 'bg-brand text-on-brand shadow-xs'
                    : 'text-muted hover:text-ink',
                )}
              >
                <Camera className="h-4 w-4" />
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
                  'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
                  inputSource === 'pda'
                    ? 'bg-brand text-on-brand shadow-xs'
                    : 'text-muted hover:text-ink',
                )}
              >
                <Barcode className="h-4 w-4" />
                Pistola / Manual
              </button>
            </div>

            <button
              type="button"
              onClick={toggleManualKeyboard}
              aria-label={manualOpen ? 'Ocultar ingreso manual' : 'Ingresar código con teclado'}
              className={cn(
                'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition active:scale-95 sm:text-sm',
                (inputSource === 'camera' ? manualOpen : keyboardEnabled)
                  ? 'border-brand/40 bg-brand-soft/60 text-brand-strong dark:text-brand'
                  : 'border-line bg-surface text-muted hover:text-ink',
              )}
            >
              <Keyboard className="h-4 w-4" />
              <span>{inputSource === 'camera' ? 'Teclado' : keyboardEnabled ? 'Teclado' : 'Láser'}</span>
            </button>
          </div>

          {inputSource === 'camera' ? (
            <InlineScanner
              enabled
              onScan={(code) => void handleScan(code)}
              initialFacing={config.cameraFacing}
              paused={scannerPaused}
              onPausedChange={setScannerPaused}
              flashSignal={flash}
            />
          ) : null}

          {inputSource === 'pda' || manualOpen ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitInput();
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-brand" />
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
                      ? 'Escanea etiqueta de bulto o contenedor…'
                      : 'Listo para pistola láser (logística o Knop)…'
                  }
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  inputMode={keyboardEnabled ? 'text' : 'none'}
                  aria-label="Código de etiqueta del bulto"
                  className="h-11 w-full rounded-xl border-2 border-brand/35 bg-surface pl-10 pr-9 text-sm font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 dark:border-brand/45 dark:bg-[#101013] lg:h-12"
                />
                {codeInput ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCodeInput('');
                      focusInput(true);
                    }}
                    aria-label="Limpiar código"
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <Button
                type="submit"
                size="lg"
                variant="primary"
                className="h-11 shrink-0 px-4 lg:h-12"
                icon={<ArrowUp className="h-4 w-4 rotate-45" />}
              >
                Registrar
              </Button>
            </form>
          ) : null}

          {/* Controles compactos fijos en la columna izquierda de escritorio */}
          <div className="hidden space-y-3 lg:block">
            <Card className="divide-y divide-line px-3.5 py-0.5">
              <Toggle
                checked={blockDuplicates}
                onChange={(checked) => {
                  store.updateConfig({ blockDuplicatePackages: checked });
                  focusInput();
                }}
                icon={<ShieldCheck className="h-4 w-4 text-brand" />}
                label="Bloquear repetidos hoy"
                description={
                  blockDuplicates
                    ? 'Evita contar dos veces la misma etiqueta en el día.'
                    : 'Permite contar códigos repetidos (solo muestra aviso).'
                }
              />
              {gmailBridgeEnabled ? (
                <Toggle
                  checked={autoPipelineEnabled}
                  onChange={(checked) => {
                    store.updateConfig({ autoPipelineOnScan: checked });
                    focusInput();
                  }}
                  icon={<Sparkles className="h-4 w-4 text-brand" />}
                  label="Auto-cruzar al pistolear"
                  description={
                    autoPipelineEnabled
                      ? 'Descarga manifiestos, facturas y precarga guías en segundo plano.'
                      : 'Solo descarga manifiestos y facturas cuando lo pidas manualmente.'
                  }
                />
              ) : null}
            </Card>

            {dailySummary.length > 0 ? (
              <Card className="overflow-hidden">
                <DailySummaryList
                  dailySummary={dailySummary}
                  dateFilter={dateFilter}
                  today={today}
                  summaryExpanded={summaryExpanded}
                  canDeleteBatch={canDeleteBatch}
                  variant="desktop"
                  onToggleExpanded={() => setSummaryExpanded((prev) => !prev)}
                  onSelectDate={setDateFilter}
                  onRemoveDayBatch={(entry) => void removeDayBatch(entry)}
                />
              </Card>
            ) : null}
          </div>
        </div>

        {/* Columna principal: resumen visual y tablero de envíos / lecturas */}
        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
            <StatCard
              compact
              label={activeTotalLabel}
              value={formatNumber(filteredPackages.length)}
              hint={
                dateFilter === today
                  ? `${today} · ${livePackages.length} total histórico`
                  : dateFilter === 'all'
                    ? `${availableDates.length} día${availableDates.length === 1 ? '' : 's'} con registros`
                    : `${formatNumber(todayCount)} bulto${todayCount === 1 ? '' : 's'} hoy`
              }
              icon={<PackageCheck className="h-4 w-4" />}
              tone="brand"
            />
            {lastScanned ? (
              <button
                type="button"
                onClick={() => setLastScannedModalOpen(true)}
                aria-label="Ver detalle y deshacer última lectura"
                className="group w-full text-left transition active:scale-[0.98]"
              >
                <StatCard
                  compact
                  label="Última lectura"
                  value={lastScanned.timeLabel}
                  hint={
                    <span className="inline-flex max-w-full items-center gap-0.5 text-brand-strong dark:text-brand">
                      <span className="truncate">
                        {(() => {
                          const parts = resolvePackageParts(lastScanned);
                          if (parts.shipment && parts.packageNumber) {
                            return `Envío ${parts.shipment} · #${parts.packageNumber}`;
                          }
                          if (parts.containerCode) {
                            return `Cont. ${formatContainerShort(parts.containerCode)}`;
                          }
                          if (parts.orderNumber) {
                            return `Orden ${parts.orderNumber}`;
                          }
                          return 'Ver detalle';
                        })()}
                      </span>
                      <ChevronRight className="h-3 w-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  }
                  icon={<Calendar className="h-4 w-4" />}
                  tone="neutral"
                  className="h-full transition group-hover:border-brand/45"
                />
              </button>
            ) : (
              <StatCard
                compact
                label="Última lectura"
                value="—"
                hint="Sin lecturas aún"
                icon={<Calendar className="h-4 w-4" />}
                tone="neutral"
              />
            )}
            <button
              type="button"
              onClick={() => handleJumpToStatus('incomplete')}
              aria-pressed={viewMode === 'grouped' && statusFilter === 'incomplete'}
              className="w-full text-left transition active:scale-[0.98]"
            >
              <StatCard
                compact
                label="Incompletos"
                value={formatNumber(incompleteShipments.length)}
                hint={
                  incompleteShipments.length > 0
                    ? `${formatNumber(totalMissingPackages)} bulto${totalMissingPackages === 1 ? '' : 's'} faltante${totalMissingPackages === 1 ? '' : 's'}`
                    : 'Sin faltantes'
                }
                icon={<AlertTriangle className="h-4 w-4" />}
                tone={incompleteShipments.length > 0 ? 'warning' : 'neutral'}
                className={cn(
                  'h-full transition',
                  incompleteShipments.length > 0 &&
                    'border-warning/45 bg-warning-soft/55 dark:bg-warning-soft/35',
                  viewMode === 'grouped' &&
                    statusFilter === 'incomplete' &&
                    'ring-2 ring-warning/60',
                )}
              />
            </button>
            <button
              type="button"
              onClick={() => handleJumpToStatus('complete')}
              aria-pressed={viewMode === 'grouped' && statusFilter === 'complete'}
              className="w-full text-left transition active:scale-[0.98]"
            >
              <StatCard
                compact
                label="Completos"
                value={formatNumber(completeShipmentsCount)}
                hint={
                  shipmentSummaries.length > 0
                    ? `de ${formatNumber(shipmentSummaries.length)} envíos`
                    : 'Sin envíos aún'
                }
                icon={<CheckCircle2 className="h-4 w-4" />}
                tone={completeShipmentsCount > 0 ? 'success' : 'neutral'}
                className={cn(
                  'h-full transition',
                  completeShipmentsCount > 0 &&
                    'border-success/40 bg-success-soft/45 dark:bg-success-soft/30',
                  viewMode === 'grouped' &&
                    statusFilter === 'complete' &&
                    'ring-2 ring-success/55',
                )}
              />
            </button>
          </div>

          {/* Estado discreto del flujo automático en segundo plano */}
          {(() => {
            const p = state.autoPipelineStatus;
            const isActive =
              p.phase === 'waiting' ||
              p.phase === 'manifests' ||
              p.phase === 'dispatches' ||
              p.phase === 'guides';
            const hasWarning = p.phase === 'error' || Boolean(p.needsBridgeUpgrade);
            const showBar = isActive || hasWarning || preloadedGuideCount > 0;
            if (!showBar) return null;
            return (
              <div
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
                  isActive
                    ? 'border-info/30 bg-info-soft/70 text-info'
                    : hasWarning
                      ? 'border-warning/35 bg-warning-soft/70 text-warning'
                      : 'border-success/30 bg-success-soft/60 text-success',
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {isActive ? (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : hasWarning ? (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate font-semibold">
                    {isActive
                      ? p.message
                      : hasWarning
                        ? p.message || 'Actualiza GmailBridge.gs (v1.3.0) para precargar guías.'
                        : `${formatNumber(preloadedGuideCount)} ${preloadedGuideCount === 1 ? 'guía lista' : 'guías listas'} para Conteos`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {!isActive && preloadedGuideCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => go({ name: 'sessions' })}
                      className="rounded-lg px-2 py-1 font-bold underline-offset-2 transition hover:underline"
                    >
                      Ir a Conteos
                    </button>
                  ) : null}
                  {gmailBridgeEnabled && !isActive ? (
                    <button
                      type="button"
                      onClick={() => void store.runPackageAutoPipeline({ force: true })}
                      title="Revisar manifiestos, facturas y guías ahora"
                      aria-label="Revisar manifiestos, facturas y guías ahora"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-current/25 bg-surface/60 transition hover:bg-surface"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })()}

          {/* Barra unificada: fecha, búsqueda, vista (Por envío | Lista) y opciones compactas en móvil */}
          <div ref={boardRef} className="scroll-mt-20 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 sm:contents">
              <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
                <select
                  value={dateFilter}
                  onChange={(event) => setDateFilter(event.target.value)}
                  aria-label="Filtrar por día"
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none transition focus:border-brand dark:border-[#50505d]"
                >
                  {availableDates.map((date) => (
                    <option key={date} value={date}>
                      {formatPackageDayHeading(date)}
                    </option>
                  ))}
                  <option value="all">Todos los días ({formatNumber(livePackages.length)})</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setMobileOptionsOpen((prev) => !prev)}
                aria-expanded={mobileOptionsOpen}
                aria-label="Opciones y totales por día"
                title="Opciones y totales por día"
                className={cn(
                  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition active:scale-95 lg:hidden',
                  mobileOptionsOpen
                    ? 'border-brand/45 bg-brand-soft text-brand-strong dark:text-brand'
                    : 'border-line bg-surface text-muted hover:text-ink',
                )}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
              <div
                className="inline-flex h-11 shrink-0 items-center rounded-xl border border-line bg-surface p-1 sm:order-3"
                role="group"
                aria-label="Modo de visualización"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('grouped')}
                  aria-pressed={viewMode === 'grouped'}
                  className={cn(
                    'inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition sm:px-3',
                    viewMode === 'grouped'
                      ? 'bg-brand text-on-brand shadow-2xs'
                      : 'text-muted hover:text-ink',
                  )}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span className="sm:hidden">Envíos</span>
                  <span className="hidden sm:inline">Por envío</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-pressed={viewMode === 'list'}
                  className={cn(
                    'inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition sm:px-3',
                    viewMode === 'list'
                      ? 'bg-brand text-on-brand shadow-2xs'
                      : 'text-muted hover:text-ink',
                  )}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>Lista</span>
                </button>
              </div>
            </div>
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Buscar envío, local, comuna, ref., factura u orden…"
              className="flex-1 sm:order-2"
            />
          </div>

          {mobileOptionsOpen ? (
            <Card className="overflow-hidden lg:hidden">
              <div className="divide-y divide-line">
                <div className="px-3.5 py-0.5">
                  <Toggle
                    checked={blockDuplicates}
                    onChange={(checked) => {
                      store.updateConfig({ blockDuplicatePackages: checked });
                      focusInput();
                    }}
                    icon={<ShieldCheck className="h-4 w-4 text-brand" />}
                    label="Bloquear repetidos hoy"
                    description={
                      blockDuplicates
                        ? 'Evita contar dos veces la misma etiqueta en el día.'
                        : 'Permite contar códigos repetidos (solo muestra aviso).'
                    }
                  />
                </div>
                {gmailBridgeEnabled ? (
                  <div className="px-3.5 py-0.5">
                    <Toggle
                      checked={autoPipelineEnabled}
                      onChange={(checked) => {
                        store.updateConfig({ autoPipelineOnScan: checked });
                        focusInput();
                      }}
                      icon={<Sparkles className="h-4 w-4 text-brand" />}
                      label="Auto-cruzar al pistolear"
                      description={
                        autoPipelineEnabled
                          ? 'Descarga manifiestos, facturas y precarga guías en segundo plano.'
                          : 'Solo descarga manifiestos y facturas cuando lo pidas manualmente.'
                      }
                    />
                  </div>
                ) : null}
                <DailySummaryList
                  dailySummary={dailySummary}
                  dateFilter={dateFilter}
                  today={today}
                  summaryExpanded={summaryExpanded}
                  canDeleteBatch={canDeleteBatch}
                  variant="mobile"
                  onToggleExpanded={() => setSummaryExpanded((prev) => !prev)}
                  onSelectDate={(date) => {
                    setDateFilter(date);
                    if (date !== 'all') setMobileOptionsOpen(false);
                  }}
                  onRemoveDayBatch={(entry) => void removeDayBatch(entry)}
                />
              </div>
            </Card>
          ) : null}

          {/* Barra de selección para imprimir 80 mm en escritorio */}
          {validSelectedShipments.length > 0 ? (
            <div className="hidden lg:flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/35 bg-brand-soft/45 px-4 py-2 text-xs">
              <span className="font-semibold text-brand-strong dark:text-brand">
                {formatNumber(validSelectedShipments.length)}{' '}
                {validSelectedShipments.length === 1
                  ? 'envío seleccionado'
                  : 'envíos seleccionados'}{' '}
                para ticket 80 mm
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedShipments([])}
                  className="rounded-lg px-2 py-1 font-semibold text-muted transition hover:text-ink"
                >
                  Limpiar
                </button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={openThermalPrint}
                  icon={<Printer className="h-3.5 w-3.5" />}
                >
                  Imprimir 80 mm
                </Button>
              </div>
            </div>
          ) : null}

          {filteredPackages.length === 0 &&
          (viewMode === 'list' || shipmentSummaries.length === 0) ? (
            <EmptyState
              icon={<PackageCheck className="h-7 w-7" />}
              title={query ? 'Sin bultos con ese código' : 'Listo para pistolear bultos'}
              message={
                query
                  ? 'Prueba con otro número de envío, bulto o cambia el filtro de fecha.'
                  : 'Escanea cada bulto cerrado de forma continua. Cada lectura guarda fecha, día, hora y código desglosado en la hoja CONTEO_BULTOS.'
              }
            />
          ) : viewMode === 'grouped' ? (
            <ShipmentGroupBoard
              summaries={shipmentSummaries}
              allPackages={livePackages}
              orderedByDay={orderedByDay}
              dispatchByOrder={dispatchByOrder}
              dispatchByContainer={dispatchByContainer}
              selectedShipments={validSelectedShipments}
              editingShipment={editingShipment}
              expectedInput={expectedInput}
              query={query}
              dateFilter={dateFilter}
              canDeleteBatch={canDeleteBatch}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              onToggleSelect={toggleSelectShipment}
              onOpenExpected={openExpectedEditor}
              onExpectedInputChange={setExpectedInput}
              onSaveExpected={saveExpectedForShipment}
              onRemoveExpected={(shipment) => {
                store.savePackageShipmentExpected(shipment, null);
                setEditingShipment(null);
                focusInput();
              }}
              onCancelExpected={() => setEditingShipment(null)}
              onRemoveShipment={(shipment) => void removeShipmentBatch(shipment)}
              onRemoveScan={(item) => void removeScan(item)}
              onUnlinkContainer={(item) => void unlinkContainer(item)}
              onUnlinkOrder={(item) => void unlinkOrder(item)}
              gmailBridgeEnabled={gmailBridgeEnabled}
              lookingUpShipment={lookingUpShipment}
              onLookupShipmentInvoice={(target) => void handleLookupShipmentInvoice(target)}
              onOpenManifests={() => setManifestModalOpen(true)}
              onOpenLabelPhoto={setLabelPhotoTarget}
              preloadedTransfers={state.preloadedTransfers}
              onStartTransferCount={(shipment) => {
                store.setPendingTransferCode(shipment);
                go({ name: 'sessions' });
              }}
            />
          ) : (
            <PackageListView
              items={filteredPackages}
              orderedByDay={orderedByDay}
              manifestByShipment={manifestByShipment}
              dispatchByOrder={dispatchByOrder}
              dispatchByContainer={dispatchByContainer}
              listSort={listSort}
              canDeleteBatch={canDeleteBatch}
              onCycleSort={cycleListSort}
              onRemoveFilteredBatch={() => void removeFilteredBatch()}
              onRemoveScan={(item) => void removeScan(item)}
              onUnlinkContainer={(item) => void unlinkContainer(item)}
              onUnlinkOrder={(item) => void unlinkOrder(item)}
            />
          )}
        </div>
      </div>

      {printModalOpen ? (
        <Suspense fallback={null}>
          <ThermalShipmentReceiptModal
            open={printModalOpen}
            onClose={() => setPrintModalOpen(false)}
            packages={livePackages}
            summaries={allShipmentSummaries}
            selectedShipments={validSelectedShipments}
            onChangeSelected={setSelectedShipments}
            operatorName={config.userName}
            deviceName={config.deviceName}
          />
        </Suspense>
      ) : null}

      {manifestModalOpen ? (
        <Suspense fallback={null}>
          <ManifestImportModal
            open={manifestModalOpen}
            onClose={() => setManifestModalOpen(false)}
            scannedShipments={scannedShipmentsSet}
            onSelectShipment={(shipment) => {
              setQuery(shipment);
              setDateFilter('all');
            }}
          />
        </Suspense>
      ) : null}

      {labelPhotoTarget ? (
        <Suspense fallback={null}>
          <LabelPhotoModal
            open={Boolean(labelPhotoTarget)}
            target={labelPhotoTarget}
            onClose={() => setLabelPhotoTarget(null)}
          />
        </Suspense>
      ) : null}

      <Modal
        open={lastScannedModalOpen && Boolean(lastScanned)}
        onClose={() => setLastScannedModalOpen(false)}
        title="Última lectura"
        subtitle="Detalle del último código registrado y opción para deshacer."
        icon={<PackageCheck className="h-5 w-5" />}
        size="md"
        footer={
          <Button variant="secondary" onClick={() => setLastScannedModalOpen(false)}>
            Cerrar
          </Button>
        }
      >
        {lastScanned ? (
          <LastScannedCard
            embedded
            item={lastScanned}
            manifestByShipment={manifestByShipment}
            dispatchByOrder={dispatchByOrder}
            dispatchByContainer={dispatchByContainer}
            onUndo={(item) => {
              setLastScannedModalOpen(false);
              void removeScan(item, true);
            }}
            onUnlinkContainer={(item) => void unlinkContainer(item)}
            onUnlinkOrder={(item) => void unlinkOrder(item)}
          />
        ) : null}
      </Modal>

      <ScanFeedbackOverlay alert={scanAlert} />
    </AppShell>
  );
}
