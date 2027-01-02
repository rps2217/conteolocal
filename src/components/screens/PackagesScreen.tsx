import { Suspense, lazy, useCallback, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  FlaskConical,
  LayoutGrid,
  Link2,
  List,
  PackageCheck,
  Printer,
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
import { Toggle } from '../ui/Toggle';
import { useConfirm } from '../ui/Confirm';
import { DailySummaryList } from '../packages/DailySummaryList';
import { ScanFeedbackOverlay } from '../packages/ScanFeedbackOverlay';
import { LastScannedCard } from '../packages/LastScannedCard';
import { PackageListView, type PackageListSort } from '../packages/PackageListView';
import { PackageScanControls } from '../packages/PackageScanControls';
import { PackagesStatGrid } from '../packages/PackagesStatGrid';
import { usePackageScanner } from '../packages/usePackageScanner';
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
import { sessionHasShipmentLink } from '../../store/sessionsSlice';
import { cn } from '../../lib/cn';
import { useIsTouchDevice } from '../../lib/useMediaQuery';
import { downloadFile, formatNumber, relativeTime } from '../../lib/format';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildManifestByShipmentMap,
  extractReferenceSearchTokens,
  findDispatchForPackage,
  formatContainerDisplay,
  formatPackageDayHeading,
  packageBarcodeKey,
  packageReportCsv,
  packageReportFilename,
  parsePackageBarcode,
  resolvePackageParts,
  summarizePackageShipments,
  todayDateLabel,
  type ShipmentSequenceSummary,
} from '../../lib/packages';
import { canDeleteSession } from '../../lib/permissions';
import { go } from '../../lib/router';
import { toast } from '../../lib/toast';
import type { PackageScan } from '../../types';

export function PackagesScreen() {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      packages: s.packages,
      manifests: s.manifests,
      sessions: s.sessions,
      sessionTransferMeta: s.sessionTransferMeta,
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
  const isTouchDevice = useIsTouchDevice();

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
  const [labelPhotoTarget, setLabelPhotoTarget] = useState<LabelPhotoTarget | null>(null);
  const [linkSessionTarget, setLinkSessionTarget] = useState<ShipmentSequenceSummary | null>(null);
  const [linkingSessionId, setLinkingSessionId] = useState<string | null>(null);
  const [lookingUpShipment, setLookingUpShipment] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grouped' | 'list'>('grouped');
  const [statusFilter, setStatusFilter] = useState<ShipmentStatusFilter>('all');
  const boardRef = useRef<HTMLDivElement>(null);

  const today = todayDateLabel();
  const blockDuplicates = config.blockDuplicatePackages ?? true;
  const canDeleteBatch = canDeleteSession(config.role);
  const gmailBridgeEnabled = Boolean(
    config.gmailManifestsEnabled && (config.gmailBridgeUrl ?? '').trim(),
  );

  const scanner = usePackageScanner({
    isTouchDevice,
    blockDuplicates,
    sound: config.sound,
    vibrate: config.vibrate,
    dateFilter,
    onDateFilterChange: setDateFilter,
  });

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

  const openSessionByShipment = useMemo(() => {
    const map: Record<string, string> = {};
    const openSessions = state.sessions
      .filter((session) => !session.deletedAt && session.status === 'open')
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
    if (openSessions.length === 0) return map;

    const prepared = openSessions.map((session) => {
      const meta = state.sessionTransferMeta[session.id];
      const metaTokens = new Set<string>();
      if (meta?.shipment) metaTokens.add(meta.shipment.toUpperCase());
      if (meta?.guideNumber) metaTokens.add(meta.guideNumber.toUpperCase());
      if (meta?.baseDocument) metaTokens.add(meta.baseDocument.toUpperCase());
      if (meta?.reference) {
        for (const tok of extractReferenceSearchTokens(meta.reference)) {
          metaTokens.add(tok.toUpperCase());
        }
      }
      if (meta?.guides) {
        for (const g of meta.guides) {
          if (g.guideNumber) metaTokens.add(g.guideNumber.toUpperCase());
          if (g.baseDocument) metaTokens.add(g.baseDocument.toUpperCase());
        }
      }
      const haystack = `${session.name} ${session.scopeLabel ?? ''} ${session.notes ?? ''}`.toUpperCase();
      return { id: session.id, metaTokens, haystack };
    });

    for (const entry of allShipmentSummaries) {
      const shipmentKey = entry.shipment.toUpperCase();
      const tokens = [
        ...extractReferenceSearchTokens(entry.manifestReference),
        ...(entry.dispatchInvoices ?? []).flatMap((inv) => extractReferenceSearchTokens(inv)),
      ]
        .filter((tok) => tok.length >= 4)
        .map((tok) => tok.toUpperCase());

      const match = prepared.find(
        (s) =>
          s.metaTokens.has(shipmentKey) ||
          (shipmentKey.length >= 4 && s.haystack.includes(shipmentKey)) ||
          tokens.some((tok) => s.metaTokens.has(tok) || s.haystack.includes(tok)),
      );
      if (match) {
        map[entry.shipment] = match.id;
      }
    }
    return map;
  }, [allShipmentSummaries, state.sessionTransferMeta, state.sessions]);

  const openSessionsForLinking = useMemo(() => {
    return state.sessions
      .filter((session) => !session.deletedAt && session.status === 'open')
      .map((session) => ({
        session,
        hasShipment: sessionHasShipmentLink(session, state.sessionTransferMeta[session.id]),
        linkedShipment: state.sessionTransferMeta[session.id]?.shipment,
      }))
      .sort((a, b) => {
        if (a.hasShipment !== b.hasShipment) return a.hasShipment ? 1 : -1;
        return (b.session.updatedAt || b.session.createdAt) - (a.session.updatedAt || a.session.createdAt);
      });
  }, [state.sessions, state.sessionTransferMeta]);

  const handleConfirmLinkShipmentToSession = async (sessionId: string) => {
    if (!linkSessionTarget || linkingSessionId) return;
    setLinkingSessionId(sessionId);
    try {
      const updated = await store.linkSessionToShipment(sessionId, {
        shipment: linkSessionTarget.shipment,
        reference: linkSessionTarget.manifestReference,
        manifestNumber: linkSessionTarget.manifestNumber,
      });
      if (updated) {
        toast.success(
          'Envío vinculado al conteo',
          `Envío ${linkSessionTarget.shipment} quedó asociado a «${updated.name}» (#${updated.code}).`,
        );
        setLinkSessionTarget(null);
      }
    } catch (caught) {
      toast.error(
        'No se pudo vincular el envío',
        caught instanceof Error ? caught.message : String(caught),
      );
    } finally {
      setLinkingSessionId(null);
    }
  };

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
    scanner.focusInput();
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
    scanner.focusInput();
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
    scanner.focusInput();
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
    scanner.focusInput();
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

  const unlinkContainer = async (item: PackageScan) => {
    const updated = await store.unlinkPackageContainer(item.id);
    if (!updated) return;
    toast.info('Contenedor desvinculado', 'Puedes volver a pistolear la etiqueta en otro bulto.');
    scanner.focusInput();
  };

  const unlinkOrder = async (item: PackageScan) => {
    const updated = await store.unlinkPackageOrder(item.id);
    if (!updated) return;
    toast.info('Orden desvinculada', 'Puedes volver a pistolear el código de orden en otro bulto.');
    scanner.focusInput();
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
    scanner.focusInput();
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
              onClick={scanner.simulateDemoScan}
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
        <PackageScanControls
          inputRef={scanner.inputRef}
          inputSource={scanner.inputSource}
          manualOpen={scanner.manualOpen}
          keyboardEnabled={scanner.keyboardEnabled}
          codeInput={scanner.codeInput}
          cameraFacing={config.cameraFacing}
          scannerPaused={scanner.scannerPaused}
          flash={scanner.flash}
          blockDuplicates={blockDuplicates}
          gmailBridgeEnabled={gmailBridgeEnabled}
          autoPipelineEnabled={autoPipelineEnabled}
          dailySummary={dailySummary}
          dateFilter={dateFilter}
          today={today}
          summaryExpanded={summaryExpanded}
          canDeleteBatch={canDeleteBatch}
          onSwitchToCamera={scanner.switchToCamera}
          onSwitchToPda={scanner.switchToPda}
          onToggleManualKeyboard={scanner.toggleManualKeyboard}
          onScanCode={(code) => void scanner.handleScan(code)}
          onScannerPausedChange={scanner.setScannerPaused}
          onCodeInputChange={scanner.setCodeInput}
          onSubmitInput={scanner.submitInput}
          onClearCodeInput={() => {
            scanner.setCodeInput('');
            scanner.focusInput(true);
          }}
          onToggleBlockDuplicates={(checked) => {
            store.updateConfig({ blockDuplicatePackages: checked });
            scanner.focusInput();
          }}
          onToggleAutoPipeline={(checked) => {
            store.updateConfig({ autoPipelineOnScan: checked });
            scanner.focusInput();
          }}
          onToggleSummaryExpanded={() => setSummaryExpanded((prev) => !prev)}
          onSelectDate={setDateFilter}
          onRemoveDayBatch={(entry) => void removeDayBatch(entry)}
        />

        {/* Columna principal: resumen visual y tablero de envíos / lecturas */}
        <div className="min-w-0 space-y-3">
          <PackagesStatGrid
            activeTotalLabel={activeTotalLabel}
            filteredCount={filteredPackages.length}
            liveTotalCount={livePackages.length}
            todayCount={todayCount}
            availableDatesCount={availableDates.length}
            dateFilter={dateFilter}
            today={today}
            lastScanned={lastScanned}
            incompleteCount={incompleteShipments.length}
            totalMissingPackages={totalMissingPackages}
            completeCount={completeShipmentsCount}
            shipmentSummariesCount={shipmentSummaries.length}
            viewMode={viewMode}
            statusFilter={statusFilter}
            autoPipelineStatus={state.autoPipelineStatus}
            preloadedGuideCount={preloadedGuideCount}
            gmailBridgeEnabled={gmailBridgeEnabled}
            onOpenLastScanned={() => setLastScannedModalOpen(true)}
            onJumpToStatus={handleJumpToStatus}
            onGoToSessions={() => go({ name: 'sessions' })}
            onForceRunAutoPipeline={() => void store.runPackageAutoPipeline({ force: true })}
          />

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
                      scanner.focusInput();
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
                        scanner.focusInput();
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
                scanner.focusInput();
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
              openSessionByShipment={openSessionByShipment}
              hasOpenSessionsForLinking={openSessionsForLinking.length > 0}
              onOpenExistingSession={(sessionId) =>
                go({ name: 'session', sessionId, tab: 'count' })
              }
              onStartTransferCount={(shipment) => {
                store.setPendingTransferCode(shipment);
                go({ name: 'sessions' });
              }}
              onLinkShipmentToSession={(entry) => setLinkSessionTarget(entry)}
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

      <Modal
        open={Boolean(linkSessionTarget)}
        onClose={() => {
          if (!linkingSessionId) setLinkSessionTarget(null);
        }}
        title="Vincular envío a un conteo abierto"
        subtitle={
          linkSessionTarget
            ? `Envío ${linkSessionTarget.shipment}${
                linkSessionTarget.manifestReference ? ` · Ref. ${linkSessionTarget.manifestReference}` : ''
              }`
            : ''
        }
        icon={<Link2 className="h-5 w-5" />}
        size="md"
        footer={
          <Button
            variant="secondary"
            disabled={Boolean(linkingSessionId)}
            onClick={() => setLinkSessionTarget(null)}
          >
            Cancelar
          </Button>
        }
      >
        <div className="space-y-2.5">
          <p className="text-xs leading-relaxed text-muted">
            Selecciona el conteo que ya está en proceso. No se pierde ninguna lectura ni avance; solo
            queda registrada la cubeta en la sesión.
          </p>
          <div className="thin-scrollbar max-h-72 space-y-2 overflow-y-auto pr-0.5">
            {openSessionsForLinking.map(({ session, hasShipment, linkedShipment }) => {
              const isLinking = linkingSessionId === session.id;
              return (
                <button
                  key={session.id}
                  type="button"
                  disabled={Boolean(linkingSessionId)}
                  onClick={() => void handleConfirmLinkShipmentToSession(session.id)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-left transition hover:border-brand/50 hover:bg-brand-soft/35 disabled:opacity-60"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{session.name}</p>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      <span className="font-mono font-semibold text-ink/80">#{session.code}</span>
                      {' · '}
                      {relativeTime(session.updatedAt || session.createdAt)}
                      {session.hasTheoretical
                        ? ` · ${formatNumber(session.expectedTotal)} un. esperadas`
                        : ''}
                    </p>
                    <p
                      className={cn(
                        'mt-0.5 text-[11px] font-semibold',
                        hasShipment ? 'text-muted' : 'text-brand-strong dark:text-brand',
                      )}
                    >
                      {hasShipment
                        ? linkedShipment
                          ? `Ya vinculado a envío ${linkedShipment} (se actualizará)`
                          : 'Ya tiene envío asociado'
                        : 'Sin cubeta vinculada aún'}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-bold text-brand-strong dark:text-brand">
                    {isLinking ? 'Vinculando…' : 'Vincular'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </Modal>

      <ScanFeedbackOverlay alert={scanner.scanAlert} />
    </AppShell>
  );
}
