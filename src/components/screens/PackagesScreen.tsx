import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Barcode,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  FlaskConical,
  Hash,
  Keyboard,
  LayoutGrid,
  Link2,
  List,
  MapPin,
  PackageCheck,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { SearchInput } from '../ui/SearchInput';
import { StatCard } from '../ui/StatCard';
import { Toggle } from '../ui/Toggle';
import { useConfirm } from '../ui/Confirm';
import { CorreosTrackingLink } from '../CorreosTrackingLink';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import { ManifestImportModal } from '../ManifestImportModal';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import { ShipmentGroupBoard, classifyShipmentState } from '../ShipmentGroupBoard';
import { ThermalShipmentReceiptModal } from '../ThermalShipmentReceiptModal';
import { useApp, store } from '../../store/appStore';
import { cn } from '../../lib/cn';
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
  formatPackageNumber,
  packageBarcodeKey,
  packageMatchesScanKey,
  packageReportCsv,
  packageReportFilename,
  parsePackageBarcode,
  resolveFullCarrierBarcode,
  resolvePackageParts,
  summarizePackageShipments,
  todayDateLabel,
} from '../../lib/packages';
import { canDeleteSession } from '../../lib/permissions';
import { toast } from '../../lib/toast';
import type { PackageScan } from '../../types';

const CONTAINER_PAIRING_WINDOW_MS = 3 * 60_000;

type InputSource = 'camera' | 'pda';
type PackageListSort = 'asc' | 'package' | 'desc';

export function PackagesScreen() {
  const state = useApp();
  const confirm = useConfirm();
  const { config } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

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
  const [shipmentsExpanded, setShipmentsExpanded] = useState(false);
  const [editingShipment, setEditingShipment] = useState<string | null>(null);
  const [expectedInput, setExpectedInput] = useState('');
  const [selectedShipments, setSelectedShipments] = useState<string[]>([]);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [manifestModalOpen, setManifestModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grouped' | 'list'>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'grouped' : 'list',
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
        setFlash({
          key: Date.now(),
          kind: 'warn',
          title: `Bloqueado · ya leído hoy (${shortCode})`,
        });
        feedback('warn', { sound: config.sound, vibrate: config.vibrate });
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

          if (
            prevCarrierShipment &&
            parsed.shipment &&
            prevCarrierShipment !== parsed.shipment
          ) {
            const prevSummary = allSummaries.find((entry) => entry.shipment === prevCarrierShipment);
            if (prevSummary && prevSummary.missingNumbers.length > 0) {
              toast.warning(
                `Envío ${prevSummary.shipment} incompleto`,
                `Quedaron ${prevSummary.missingNumbers.length} sin pistolear: ${prevSummary.missingSummary}`,
              );
            }
          }

          const kind: 'ok' | 'match' =
            activeShipment &&
            activeShipment.missingNumbers.length === 0 &&
            activeShipment.expectedTotal > 1
              ? 'match'
              : 'ok';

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
          } else if (activeShipment && activeShipment.expectedTotal > 1) {
            const spanNote =
              activeShipment.dates.length > 1 ? ` en ${activeShipment.dates.length} días` : '';
            flashTitle = `Envío ${activeShipment.shipment} completo${spanNote} (${activeShipment.scannedNumbers.length}/${activeShipment.expectedTotal})`;
          } else {
            flashTitle = `Bulto ${parsed.packageNumber ?? ''} vinculado a ${pairedSuffix}`.trim();
          }

          setFlash({
            key: Date.now(),
            kind,
            title: flashTitle,
          });
          feedback(kind, { sound: config.sound, vibrate: config.vibrate });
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

      if (prevShipment && parsed.shipment && prevShipment !== parsed.shipment) {
        const prevSummary = allSummaries.find((entry) => entry.shipment === prevShipment);
        if (prevSummary && prevSummary.missingNumbers.length > 0) {
          toast.warning(
            `Envío ${prevSummary.shipment} incompleto`,
            `Quedaron ${prevSummary.missingNumbers.length} sin pistolear: ${prevSummary.missingSummary}`,
          );
        }
      }

      const kind: 'ok' | 'warn' | 'match' = isDuplicate
        ? 'warn'
        : activeShipment &&
            activeShipment.missingNumbers.length === 0 &&
            activeShipment.expectedTotal > 1
          ? 'match'
          : 'ok';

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
      } else if (activeShipment && activeShipment.expectedTotal > 1) {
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
      feedback(kind, { sound: config.sound, vibrate: config.vibrate });
      if (dateFilter !== 'all' && dateFilter !== created.dateLabel) {
        setDateFilter(created.dateLabel);
      }
      focusInput();
    },
    [blockDuplicates, config.sound, config.vibrate, dateFilter, focusInput],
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

          {/* Control por envío en móvil/tablet (en escritorio vive agrupado a la derecha) */}
          {shipmentSummaries.length > 0 ? (
            <Card
              className={cn(
                'overflow-hidden lg:hidden',
                incompleteShipments.length > 0 && 'border-warning/40',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Control por envío
                  </span>
                  {incompleteShipments.length > 0 ? (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-warning">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {incompleteShipments.length}{' '}
                      {incompleteShipments.length === 1 ? 'incompleto' : 'incompletos'} (
                      {formatNumber(totalMissingPackages)}{' '}
                      {totalMissingPackages === 1 ? 'faltante' : 'faltantes'})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-success">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      Series al día
                    </span>
                  )}
                </div>
                {shipmentSummaries.length > 2 ? (
                  <button
                    type="button"
                    onClick={() => setShipmentsExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink"
                  >
                    <span>
                      {shipmentsExpanded ? 'Menos' : `Ver ${shipmentSummaries.length}`}
                    </span>
                    {shipmentsExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : null}
              </div>

              <div className="divide-y divide-line">
                {validSelectedShipments.length > 0 ? (
                  <div className="hidden md:flex flex-wrap items-center justify-between gap-2 bg-brand-soft/45 px-3.5 py-2 text-xs">
                    <span className="font-semibold text-brand-strong dark:text-brand">
                      {formatNumber(validSelectedShipments.length)}{' '}
                      {validSelectedShipments.length === 1
                        ? 'envío seleccionado'
                        : 'envíos seleccionados'}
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
                {(shipmentsExpanded ? shipmentSummaries : shipmentSummaries.slice(0, 2)).map(
                  (entry) => {
                    const hasMissing = entry.missingNumbers.length > 0;
                    const isFiltered = query.trim() === entry.shipment;
                    const isSelected = validSelectedShipments.includes(entry.shipment);
                    const isEditing = editingShipment === entry.shipment;
                    const spansMultipleDays = entry.dates.length > 1;
                    const onlyOlderDay =
                      dateFilter !== 'all' &&
                      !spansMultipleDays &&
                      entry.firstDate &&
                      entry.firstDate !== dateFilter;

                    return (
                      <div
                        key={entry.shipment}
                        className={cn(
                          'px-3.5 py-2.5 transition',
                          isSelected && 'bg-brand-soft/25',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => toggleSelectShipment(entry.shipment)}
                            aria-label={`Seleccionar envío ${entry.shipment} para imprimir`}
                            aria-pressed={isSelected}
                            title={
                              isSelected
                                ? 'Quitar de la impresión 80 mm'
                                : 'Seleccionar para imprimir en ticket 80 mm'
                            }
                            className="hidden md:flex mt-0.5 h-7 w-7 shrink-0 items-center justify-center rounded-lg transition hover:bg-surface-2"
                          >
                            <span
                              className={cn(
                                'flex h-5 w-5 items-center justify-center rounded border transition',
                                isSelected
                                  ? 'border-brand bg-brand text-on-brand'
                                  : 'border-line bg-surface-2 text-transparent',
                              )}
                            >
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </span>
                          </button>
                          <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (isFiltered) {
                                setQuery('');
                                return;
                              }
                              setQuery(entry.shipment);
                              if (
                                dateFilter !== 'all' &&
                                entry.dates.some((d) => d !== dateFilter)
                              ) {
                                setDateFilter('all');
                              }
                            }}
                            className="w-full text-left"
                            title={
                              isFiltered
                                ? 'Quitar filtro de este envío'
                                : spansMultipleDays
                                  ? 'Ver todas las lecturas de este envío en todos los días'
                                  : 'Filtrar lecturas de este envío'
                            }
                          >
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span
                                className={cn(
                                  'font-mono text-sm font-bold',
                                  isFiltered
                                    ? 'text-brand-strong dark:text-brand'
                                    : 'text-ink',
                                )}
                              >
                                Envío {entry.shipment}
                              </span>
                              <span className="tabular text-xs font-semibold text-muted">
                                {formatNumber(entry.scannedNumbers.length)}/
                                {formatNumber(entry.expectedTotal)} bultos
                                {entry.declaredTotal
                                  ? ' (total fijado)'
                                  : entry.manifestExpectedPackages
                                    ? ' (manifiesto)'
                                    : ''}
                                {spansMultipleDays ? ` · ${entry.dates.length} días` : ''}
                                {onlyOlderDay ? ` · desde ${entry.firstDate}` : ''}
                              </span>
                            </div>
                            {entry.manifestRecipient ||
                            entry.manifestCommune ||
                            entry.manifestReference ? (
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs font-semibold text-brand-strong dark:text-brand">
                                <MapPin className="h-3.5 w-3.5 shrink-0" />
                                <span>
                                  {[
                                    entry.manifestRecipient,
                                    entry.manifestCommune,
                                    entry.manifestReference
                                      ? `Ref. ${entry.manifestReference}`
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              </p>
                            ) : null}
                            {hasMissing ? (
                              <p className="mt-1 text-[15px] font-bold leading-snug text-warning sm:text-base">
                                {entry.missingNumbers.length === 1
                                  ? 'Falta 1 bulto: '
                                  : `Faltan ${entry.missingNumbers.length} bultos: `}
                                <span className="font-mono text-base font-extrabold tracking-tight sm:text-lg">
                                  {entry.missingSummary}
                                </span>
                              </p>
                            ) : entry.expectedTotal > 1 ? (
                              <p className="mt-1 text-sm font-semibold text-success">
                                Serie completa (001–{formatPackageNumber(entry.expectedTotal)})
                                {spansMultipleDays ? ` · en ${entry.dates.length} días` : ''}
                              </p>
                            ) : (
                              <p className="mt-0.5 text-xs text-muted">
                                Bulto 001 leído · fija el total de etiqueta si esperas más
                              </p>
                            )}
                          </button>
                          {entry.manifestReference ? (
                            <ReferenceGmailLinks
                              reference={entry.manifestReference}
                              className="mt-1.5"
                            />
                          ) : null}
                          {entry.dispatchInvoices && entry.dispatchInvoices.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                              <span className="inline-flex items-center gap-1 font-semibold text-success">
                                <FileText className="h-3.5 w-3.5 shrink-0" />
                                Factura/s:{' '}
                                <span className="font-mono font-bold">
                                  {entry.dispatchInvoices.join(', ')}
                                </span>
                              </span>
                              <ReferenceGmailLinks
                                reference={entry.dispatchInvoices.join(', ')}
                              />
                            </div>
                          ) : entry.dispatchOrders && entry.dispatchOrders.length > 0 ? (
                            <p className="mt-1 text-[11px] text-muted">
                              Orden{' '}
                              <span className="font-mono font-semibold text-ink">
                                {entry.dispatchOrders.join(', ')}
                              </span>{' '}
                              · Sin factura vinculada aún
                            </p>
                          ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                openExpectedEditor(
                                  entry.shipment,
                                  entry.declaredTotal ?? entry.expectedTotal,
                                )
                              }
                              className={cn(
                                'inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition',
                                entry.declaredTotal
                                  ? 'border-brand/40 bg-brand-soft/60 text-brand-strong dark:text-brand'
                                  : 'border-line bg-surface-2 text-muted hover:text-ink',
                              )}
                              title="Fijar cantidad total impresa en la guía (ej. 16 de 1/16)"
                            >
                              <Hash className="h-3.5 w-3.5" />
                              <span>
                                {entry.declaredTotal
                                  ? `Total: ${entry.declaredTotal}`
                                  : 'Total guía'}
                              </span>
                            </button>
                            {canDeleteBatch ? (
                              <button
                                type="button"
                                onClick={() => void removeShipmentBatch(entry.shipment)}
                                aria-label={`Eliminar envío ${entry.shipment}`}
                                title="Eliminar todas las lecturas de este envío"
                                className="flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {isEditing ? (
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              saveExpectedForShipment(entry.shipment);
                            }}
                            className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2/70 p-2"
                          >
                            <label className="text-xs font-semibold text-muted">
                              Total etiqueta (ej. 16):
                            </label>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={999}
                              value={expectedInput}
                              onChange={(event) => setExpectedInput(event.target.value)}
                              autoFocus
                              className="h-9 w-20 rounded-lg border border-line bg-surface px-2.5 text-sm font-bold text-ink outline-none focus:border-brand"
                            />
                            <Button type="submit" size="sm" variant="primary">
                              Guardar
                            </Button>
                            {entry.declaredTotal ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  store.savePackageShipmentExpected(entry.shipment, null);
                                  setEditingShipment(null);
                                  focusInput();
                                }}
                              >
                                Quitar
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditingShipment(null)}
                            >
                              Cancelar
                            </Button>
                          </form>
                        ) : null}
                      </div>
                    );
                  },
                )}
              </div>
            </Card>
          ) : null}

          {/* Resumen rápido de último pistoleo */}
          {lastScanned ? (
            (() => {
              const parts = resolvePackageParts(lastScanned);
              const parsedMain = parsePackageBarcode(lastScanned.barcode);
              const formatted = parsedMain.formatted || lastScanned.barcode;
              const isContainerOnly = parsedMain.kind === 'container' && !parts.shipment;
              const isOrderOnly = parsedMain.kind === 'order' && !parts.shipment && !parts.containerCode;
              return (
                <div className="flex items-start justify-between gap-3 rounded-2xl border border-brand/30 bg-surface px-3.5 py-2.5 shadow-2xs">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      {isContainerOnly
                        ? 'Último contenedor leído'
                        : isOrderOnly
                          ? 'Última orden leída'
                          : 'Último bulto leído'}
                    </p>
                    <p className="mt-0.5 break-words font-mono text-sm font-bold text-ink sm:text-base">
                      {isOrderOnly ? `Orden ${formatted}` : formatted}
                    </p>
                    {parts.routing && parts.shipment && parts.packageNumber ? (
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                        <span>
                          Encam. <span className="font-mono text-ink/90">{parts.routing}</span> · Envío{' '}
                          <span className="font-mono font-semibold text-ink">{parts.shipment}</span> · Bulto{' '}
                          <span className="font-mono font-semibold text-brand-strong dark:text-brand">
                            {parts.packageNumber}
                          </span>
                        </span>
                        <CorreosTrackingLink
                          code={resolveFullCarrierBarcode(lastScanned)}
                          label="Rastrear en Correos"
                          compact
                          title="Copiar código de 26 dígitos y abrir Correos de Chile"
                        />
                      </div>
                    ) : null}
                    {(() => {
                      const mf = parts.shipment ? manifestByShipment.get(parts.shipment) : undefined;
                      if (!mf) return null;
                      return (
                        <div className="mt-0.5 space-y-1">
                          <p className="flex items-center gap-1 text-xs font-semibold text-brand-strong dark:text-brand">
                            <MapPin className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {[mf.recipient, mf.commune, mf.reference ? `Ref. ${mf.reference}` : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </p>
                          {mf.reference ? <ReferenceGmailLinks reference={mf.reference} /> : null}
                        </div>
                      );
                    })()}
                    {parts.containerCode && !isContainerOnly ? (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span className="inline-flex items-center gap-1 font-medium text-ink">
                          <Link2 className="h-3.5 w-3.5 shrink-0 text-brand" />
                          Contenedor{' '}
                          <span className="font-mono font-semibold">
                            {formatContainerDisplay(parts.containerCode)}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void unlinkContainer(lastScanned)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
                          title="Quitar vínculo con este contenedor"
                        >
                          <Unlink className="h-3 w-3" />
                          Desvincular
                        </button>
                      </div>
                    ) : isContainerOnly ? (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-info">
                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                        Contenedor Knop · escanea etiqueta de transporte u orden para vincular
                      </p>
                    ) : null}
                    {parts.orderNumber && !isOrderOnly ? (() => {
                      const dispatch = findDispatchForPackage(
                        parts,
                        dispatchByOrder,
                        dispatchByContainer,
                      );
                      return (
                        <div className="mt-0.5 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <span className="inline-flex items-center gap-1 font-medium text-ink">
                              <Hash className="h-3.5 w-3.5 shrink-0 text-brand" />
                              Orden <span className="font-mono font-semibold">{parts.orderNumber}</span>
                            </span>
                            {dispatch?.reference ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-success">
                                · Factura{' '}
                                <span className="font-mono font-bold">{dispatch.reference}</span>
                              </span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => void unlinkOrder(lastScanned)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
                              title="Quitar vínculo con esta orden"
                            >
                              <Unlink className="h-3 w-3" />
                              Desvincular
                            </button>
                          </div>
                          {dispatch?.reference ? (
                            <ReferenceGmailLinks reference={dispatch.reference} />
                          ) : null}
                        </div>
                      );
                    })() : isOrderOnly ? (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-info">
                        <Hash className="h-3.5 w-3.5 shrink-0" />
                        Orden de Despacho Knop · escanea contenedor o envío para vincular
                      </p>
                    ) : null}
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {lastScanned.dayLabel} · {lastScanned.dateLabel} · {lastScanned.timeLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeScan(lastScanned, true)}
                    aria-label="Deshacer último bulto"
                    title="Anular última lectura"
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Deshacer
                  </button>
                </div>
              );
            })()
          ) : null}

          {/* Controles compactos fijos en la columna izquierda de escritorio */}
          <div className="hidden space-y-3 lg:block">
            <Card className="px-3.5 py-0.5">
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
            </Card>

            {dailySummary.length > 0 ? (
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                  <span className="text-xs font-semibold text-muted">
                    Totales por día
                  </span>
                  <div className="flex items-center gap-3">
                    {dateFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={() => setDateFilter('all')}
                        className="text-xs font-semibold text-brand hover:underline"
                      >
                        Ver todos
                      </button>
                    ) : null}
                    {dailySummary.length > 4 ? (
                      <button
                        type="button"
                        onClick={() => setSummaryExpanded((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink"
                      >
                        <span>{summaryExpanded ? 'Menos' : `Ver ${dailySummary.length}`}</span>
                        {summaryExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="divide-y divide-line">
                  {(summaryExpanded ? dailySummary : dailySummary.slice(0, 4)).map((entry) => {
                    const selected = dateFilter === entry.dateLabel;
                    return (
                      <div
                        key={entry.dateLabel}
                        className={cn(
                          'flex min-h-[40px] items-center justify-between gap-2 pl-4 pr-2 py-1 text-xs transition',
                          selected
                            ? 'bg-brand-soft/65 font-semibold text-brand-strong dark:text-brand'
                            : 'text-ink hover:bg-surface-2/60',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setDateFilter(entry.dateLabel)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 py-1 text-left"
                        >
                          <span className="truncate">
                            {entry.dateLabel === today ? 'Hoy · ' : ''}
                            {entry.dayLabel} · <span className="tabular text-muted">{entry.dateLabel}</span>
                          </span>
                          <span className="tabular shrink-0 font-bold">
                            {formatNumber(entry.count)}
                          </span>
                        </button>
                        {canDeleteBatch ? (
                          <button
                            type="button"
                            onClick={() => void removeDayBatch(entry)}
                            aria-label={`Eliminar bultos del ${entry.dateLabel}`}
                            title="Eliminar todas las lecturas de este día"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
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
            <StatCard
              compact
              label="Última lectura"
              value={lastScanned ? lastScanned.timeLabel : '—'}
              hint={
                lastScanned
                  ? (() => {
                      const parts = resolvePackageParts(lastScanned);
                      const mf = parts.shipment ? manifestByShipment.get(parts.shipment) : undefined;
                      if (parts.shipment && parts.packageNumber) {
                        const extras = [
                          mf?.recipient ?? '',
                          parts.containerCode ? 'SSCC' : '',
                          parts.orderNumber ? `Ord. ${parts.orderNumber}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return extras
                          ? `Envío ${parts.shipment} · Bulto ${parts.packageNumber} (${extras})`
                          : `Envío ${parts.shipment} · Bulto ${parts.packageNumber}`;
                      }
                      if (parts.containerCode) {
                        return parts.orderNumber
                          ? `Contenedor ${formatContainerShort(parts.containerCode)} · Ord. ${parts.orderNumber}`
                          : `Contenedor ${formatContainerShort(parts.containerCode)}`;
                      }
                      if (parts.orderNumber) {
                        return `Orden ${parts.orderNumber}`;
                      }
                      return lastScanned.barcode;
                    })()
                  : 'Listo para pistoleo continuo'
              }
              icon={<Calendar className="h-4 w-4" />}
              tone="neutral"
            />
            <StatCard
              compact
              className="hidden xl:block"
              label="Envíos completos"
              value={formatNumber(completeShipmentsCount)}
              hint={
                shipmentSummaries.length > 0
                  ? `de ${formatNumber(shipmentSummaries.length)} en vista`
                  : 'Sin envíos aún'
              }
              icon={<CheckCircle2 className="h-4 w-4" />}
              tone={completeShipmentsCount > 0 ? 'success' : 'neutral'}
            />
            <StatCard
              compact
              className="hidden xl:block"
              label="Envíos incompletos"
              value={formatNumber(incompleteShipments.length)}
              hint={
                incompleteShipments.length > 0
                  ? `${formatNumber(totalMissingPackages)} bulto${totalMissingPackages === 1 ? '' : 's'} faltante${totalMissingPackages === 1 ? '' : 's'}`
                  : 'Sin faltantes'
              }
              icon={<AlertTriangle className="h-4 w-4" />}
              tone={incompleteShipments.length > 0 ? 'warning' : 'neutral'}
            />
          </div>

          {/* Control de duplicados del día (móvil/tablet; en escritorio vive en la columna izquierda) */}
          <Card className="px-3.5 py-0.5 lg:hidden">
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
          </Card>

          {dailySummary.length > 0 ? (
            <Card className="overflow-hidden lg:hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Totales por día
                </span>
                <div className="flex items-center gap-3">
                  {dateFilter !== 'all' ? (
                    <button
                      type="button"
                      onClick={() => setDateFilter('all')}
                      className="text-xs font-semibold text-brand hover:underline"
                    >
                      Ver todos
                    </button>
                  ) : null}
                  {dailySummary.length > 4 ? (
                    <button
                      type="button"
                      onClick={() => setSummaryExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink"
                    >
                      <span>{summaryExpanded ? 'Menos' : `Ver ${dailySummary.length}`}</span>
                      {summaryExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="divide-y divide-line">
                {(summaryExpanded ? dailySummary : dailySummary.slice(0, 4)).map((entry) => {
                  const selected = dateFilter === entry.dateLabel;
                  return (
                    <div
                      key={entry.dateLabel}
                      className={cn(
                        'flex min-h-[44px] items-center justify-between gap-2 pl-4 pr-2.5 py-1.5 text-sm transition',
                        selected
                          ? 'bg-brand-soft/65 font-semibold text-brand-strong dark:text-brand'
                          : 'text-ink hover:bg-surface-2/60',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setDateFilter(entry.dateLabel)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 py-1 text-left"
                      >
                        <span className="truncate">
                          {entry.dateLabel === today ? 'Hoy · ' : ''}
                          {entry.dayLabel} · <span className="tabular text-muted">{entry.dateLabel}</span>
                        </span>
                        <span className="tabular shrink-0 font-bold">
                          {formatNumber(entry.count)} {entry.count === 1 ? 'bulto' : 'bultos'}
                        </span>
                      </button>
                      {canDeleteBatch ? (
                        <button
                          type="button"
                          onClick={() => void removeDayBatch(entry)}
                          aria-label={`Eliminar bultos del ${entry.dateLabel}`}
                          title="Eliminar todas las lecturas de este día"
                          className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}

          {/* Barra unificada: fecha, búsqueda y selector de vista (Por envío | Lista) */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 sm:w-56">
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
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Buscar envío, local, comuna, ref., factura u orden…"
              className="flex-1"
            />
            <div
              className="inline-flex h-11 shrink-0 items-center rounded-xl border border-line bg-surface p-1"
              role="group"
              aria-label="Modo de visualización"
            >
              <button
                type="button"
                onClick={() => setViewMode('grouped')}
                aria-pressed={viewMode === 'grouped'}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition',
                  viewMode === 'grouped'
                    ? 'bg-brand text-on-brand shadow-2xs'
                    : 'text-muted hover:text-ink',
                )}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Por envío</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition',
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
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-xs text-muted">
                <span className="font-semibold uppercase tracking-wide">
                  Lecturas ({formatNumber(filteredPackages.length)})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={cycleListSort}
                    aria-label="Cambiar orden de lecturas"
                    title="Alternar orden: menor a mayor (#), por N° de bulto (001→) o más reciente"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 py-1 text-xs font-semibold text-ink transition hover:border-brand/40 hover:text-brand-strong dark:hover:text-brand"
                  >
                    {listSort === 'desc' ? (
                      <ArrowDown className="h-3.5 w-3.5 text-brand" />
                    ) : (
                      <ArrowUp className="h-3.5 w-3.5 text-brand" />
                    )}
                    <span>
                      {listSort === 'asc'
                        ? 'Menor a mayor'
                        : listSort === 'package'
                          ? 'Bulto 001→'
                          : 'Más reciente'}
                    </span>
                  </button>
                  {canDeleteBatch && filteredPackages.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => void removeFilteredBatch()}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-danger transition hover:bg-danger-soft"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Eliminar lote ({formatNumber(filteredPackages.length)})
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="divide-y divide-line">
                {filteredPackages.map((item) => {
                  const meta = orderedByDay.get(item.id);
                  const parts = resolvePackageParts(item);
                  const parsedMain = parsePackageBarcode(item.barcode);
                  const formatted = parsedMain.formatted || item.barcode;
                  const isContainerOnly = parsedMain.kind === 'container' && !parts.shipment;
                  const isOrderOnly = parsedMain.kind === 'order' && !parts.shipment && !parts.containerCode;
                  return (
                    <div
                      key={item.id}
                      className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-surface-2/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="tabular text-xs font-bold text-brand-strong dark:text-brand">
                            #{meta?.indexInDay ?? 1}
                          </span>
                          <span className="break-words font-mono text-sm font-bold text-ink sm:text-base">
                            {isOrderOnly ? `Orden ${formatted}` : formatted}
                          </span>
                          {meta?.duplicateInDay ? (
                            <span className="text-xs font-semibold text-warning">
                              · Repetido
                            </span>
                          ) : null}
                        </div>
                        {parts.routing && parts.shipment && parts.packageNumber ? (
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                            <span>
                              Encam. <span className="font-mono">{parts.routing}</span> · Envío{' '}
                              <span className="font-mono font-semibold text-ink">{parts.shipment}</span> · Bulto{' '}
                              <span className="font-mono font-semibold text-brand-strong dark:text-brand">
                                {parts.packageNumber}
                              </span>
                            </span>
                            <CorreosTrackingLink
                              code={resolveFullCarrierBarcode(item)}
                              label="Rastrear"
                              compact
                              title="Copiar código de 26 dígitos y abrir Correos de Chile"
                            />
                          </div>
                        ) : null}
                        {(() => {
                          const mf = parts.shipment ? manifestByShipment.get(parts.shipment) : undefined;
                          if (!mf) return null;
                          return (
                            <div className="mt-0.5 space-y-1">
                              <p className="flex items-center gap-1 text-xs font-semibold text-brand-strong dark:text-brand">
                                <MapPin className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">
                                  {[mf.recipient, mf.commune, mf.reference ? `Ref. ${mf.reference}` : '']
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              </p>
                              {mf.reference ? <ReferenceGmailLinks reference={mf.reference} /> : null}
                            </div>
                          );
                        })()}
                        {parts.containerCode && !isContainerOnly ? (
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                            <span className="inline-flex items-center gap-1">
                              <Link2 className="h-3.5 w-3.5 shrink-0 text-brand" />
                              Contenedor{' '}
                              <span className="font-mono font-semibold text-ink">
                                {formatContainerDisplay(parts.containerCode)}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => void unlinkContainer(item)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
                              title="Desvincular este contenedor"
                            >
                              <Unlink className="h-3 w-3" />
                              Desvincular
                            </button>
                          </div>
                        ) : isContainerOnly ? (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-info">
                            <Link2 className="h-3.5 w-3.5 shrink-0" />
                            Contenedor Knop · SSCC válido
                          </p>
                        ) : null}
                        {parts.orderNumber && !isOrderOnly ? (() => {
                          const dispatch = findDispatchForPackage(
                            parts,
                            dispatchByOrder,
                            dispatchByContainer,
                          );
                          return (
                            <div className="mt-0.5 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                                <span className="inline-flex items-center gap-1">
                                  <Hash className="h-3.5 w-3.5 shrink-0 text-brand" />
                                  Orden{' '}
                                  <span className="font-mono font-semibold text-ink">
                                    {parts.orderNumber}
                                  </span>
                                </span>
                                {dispatch?.reference ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-success">
                                    · Factura{' '}
                                    <span className="font-mono font-bold">
                                      {dispatch.reference}
                                    </span>
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => void unlinkOrder(item)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted underline-offset-2 hover:text-danger hover:underline"
                                  title="Desvincular esta orden"
                                >
                                  <Unlink className="h-3 w-3" />
                                  Desvincular
                                </button>
                              </div>
                              {dispatch?.reference ? (
                                <ReferenceGmailLinks reference={dispatch.reference} />
                              ) : null}
                            </div>
                          );
                        })() : isOrderOnly ? (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-info">
                            <Hash className="h-3.5 w-3.5 shrink-0" />
                            Orden de Despacho Knop · escanea contenedor o envío
                          </p>
                        ) : null}
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {item.dayLabel} · {item.dateLabel} · {item.timeLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeScan(item)}
                        aria-label={`Anular bulto ${formatted}`}
                        title="Anular lectura"
                        className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      </div>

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

      <ManifestImportModal
        open={manifestModalOpen}
        onClose={() => setManifestModalOpen(false)}
        scannedShipments={scannedShipmentsSet}
        onSelectShipment={(shipment) => {
          setQuery(shipment);
          setDateFilter('all');
        }}
      />
    </AppShell>
  );
}
