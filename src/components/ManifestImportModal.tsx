import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Download,
  FileText,
  FileUp,
  List,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { Input, Select } from './ui/Input';
import { useConfirm } from './ui/Confirm';
import { ReferenceGmailLinks } from './ReferenceGmailLinks';
import { useApp, store } from '../store/appStore';
import { dbGetAll } from '../lib/db';
import {
  decodeBase64ToBytes,
  matchesManifestTarget,
  parseCorreosManifestPdf,
} from '../lib/manifestPdf';
import {
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
} from '../lib/storage';
import {
  buildDispatchManifestEntry,
  extractOrderNumberFromDispatch,
  isOrderDispatchManifest,
  parseKnopDispatchPdf,
} from '../lib/knopDispatchPdf';
import {
  buildDispatchByOrderMap,
  formatContainerDisplay,
  resolvePackageParts,
} from '../lib/packages';
import { canDeleteSession } from '../lib/permissions';
import { cn } from '../lib/cn';
import { formatDateTime, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import type { GmailManifestEmailItem } from '../lib/api';
import type { ManifestShipment, OutboxItem } from '../types';

interface ManifestImportModalProps {
  open: boolean;
  onClose: () => void;
  scannedShipments: Set<string>;
  onSelectShipment?: (shipment: string) => void;
}

interface ManifestGroup {
  manifestNumber: string;
  manifestDate: string;
  source: ManifestShipment['source'];
  importedAt: number;
  items: ManifestShipment[];
  totalExpectedPackages: number;
  matchedCount: number;
}

interface EmailAnalysisState {
  status:
    | 'loaded'
    | 'already_loaded'
    | 'has_commune_only'
    | 'has_commune_unparsed'
    | 'other_stores'
    | 'no_commune'
    | 'scanned'
    | 'unrecognized'
    | 'error';
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  summary: string;
  rowsDetected: number;
  entriesAdded: number;
  alreadyLoaded: number;
  hasTargetCommuneInText: boolean;
  isLikelyScanned: boolean;
  pageTextSample: string;
  communeOnlyMatches: Array<{ rowNumber?: number; recipient: string; commune: string; reference?: string; shipment?: string }>;
  warnings: string[];
  pdfBlobUrl?: string;
  usedDriveOcr?: boolean;
  manifestNumber?: string;
  manifestDate?: string;
  ocrMatchedLines?: string[];
  ocrTableRowCount?: number;
  ocrTableSource?: 'html' | 'doc' | 'none';
  ocrMatchedRowCells?: string[][];
  ocrCandidateTrackingNumbers?: string[];
  ocrCandidateReferences?: string[];
  importedShipments?: Array<{ shipment: string; reference?: string; expectedPackages?: number }>;
  decodedBarcodesCount?: number;
  unreadableTrackingCount?: number;
}

function emailItemKey(item: GmailManifestEmailItem): string {
  return `${item.messageId}:${item.attachmentIndex}:${item.filename}`;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function cleanSenderName(from: string): string {
  const angle = from.match(/<([^>]+)>/);
  return angle ? angle[1].trim() : from.trim();
}

export function ManifestImportModal({
  open,
  onClose,
  scannedShipments,
  onSelectShipment,
}: ManifestImportModalProps) {
  const state = useApp();
  const confirm = useConfirm();
  const { config } = state;
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<string[]>([]);

  const [syncingGmail, setSyncingGmail] = useState(false);
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [listingEmails, setListingEmails] = useState(false);
  const [parsingPdf, setParsingPdf] = useState(false);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [savingSenders, setSavingSenders] = useState(false);
  const [pendingManifestOutbox, setPendingManifestOutbox] = useState(0);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [days, setDays] = useState('60');
  const [sendersDraft, setSendersDraft] = useState(
    () => (config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS).join(', '),
  );
  const [requireWordDraft, setRequireWordDraft] = useState(() => Boolean(config.manifestRequireWord));
  const [filterLocalOnly, setFilterLocalOnly] = useState(true);
  const [communeOnlyMode, setCommuneOnlyMode] = useState(false);
  const [candidateEmails, setCandidateEmails] = useState<GmailManifestEmailItem[]>([]);
  const [candidateListOpen, setCandidateListOpen] = useState(false);
  const [candidateHasMore, setCandidateHasMore] = useState(false);
  const [candidateNotice, setCandidateNotice] = useState<string | null>(null);
  const [cachedBase64Map, setCachedBase64Map] = useState<Record<string, string>>({});
  const [analyzingKeys, setAnalyzingKeys] = useState<Record<string, boolean>>({});
  const [ocrProgress, setOcrProgress] = useState('');
  const [analysisByKey, setAnalysisByKey] = useState<Record<string, EmailAnalysisState>>({});
  const [manualTrackingByKey, setManualTrackingByKey] = useState<Record<string, string>>({});
  const [manualReferenceByKey, setManualReferenceByKey] = useState<Record<string, string>>({});
  const [savingManualKey, setSavingManualKey] = useState<string | null>(null);
  const [expandedEmailKey, setExpandedEmailKey] = useState<string | null>(null);
  const [expandedManifest, setExpandedManifest] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setSendersDraft((config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS).join(', '));
  }, [config.manifestEmailSenders]);

  useEffect(() => {
    setRequireWordDraft(Boolean(config.manifestRequireWord));
  }, [config.manifestRequireWord]);

  useEffect(() => {
    return () => {
      for (const url of blobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      blobUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void dbGetAll<OutboxItem>('outbox')
      .then((items) => {
        if (!cancelled) {
          setPendingManifestOutbox(items.filter((item) => item.kind === 'manifest').length);
        }
      })
      .catch(() => {
        if (!cancelled) setPendingManifestOutbox(0);
      });
    return () => {
      cancelled = true;
    };
  }, [open, state.outboxCount, state.manifests.length]);

  const canDelete = canDeleteSession(config.role);
  const gmailEnabled = Boolean(config.gmailManifestsEnabled);
  const hasBridgeUrl = Boolean((config.gmailBridgeUrl ?? '').trim());
  const isGmailReady = gmailEnabled && hasBridgeUrl && !config.demo && state.online;

  const activeRecipientFilter = (config.manifestFilterRecipient ?? '').trim();
  const activeCommuneFilter = (config.manifestFilterCommune ?? '').trim();

  const dispatchEntries = useMemo(
    () =>
      state.manifests
        .filter((item) => !item.deletedAt && isOrderDispatchManifest(item))
        .sort((a, b) => b.importedAt - a.importedAt),
    [state.manifests],
  );

  const linkedOrdersStats = useMemo(() => {
    const orderSet = new Set<string>();
    for (const pkg of state.packages) {
      if (pkg.deletedAt) continue;
      const parts = resolvePackageParts(pkg);
      if (parts.orderNumber) {
        const clean = parts.orderNumber.replace(/\D+/g, '').trim();
        if (clean.length >= 4) orderSet.add(clean);
      }
    }
    const dispatchByOrder = buildDispatchByOrderMap(state.manifests);
    const pending = [...orderSet].filter((ord) => !dispatchByOrder.get(ord)?.reference).length;
    return { total: orderSet.size, pending };
  }, [state.packages, state.manifests]);

  const groupedManifests = useMemo<ManifestGroup[]>(() => {
    const byManifest = new Map<string, ManifestShipment[]>();
    for (const item of state.manifests) {
      if (item.deletedAt || isOrderDispatchManifest(item)) continue;
      if (
        !matchesManifestTarget(
          item,
          config.manifestFilterRecipient,
          config.manifestFilterCommune,
        )
      ) {
        continue;
      }
      const key = item.manifestNumber || 'Sin número';
      const list = byManifest.get(key) ?? [];
      list.push(item);
      byManifest.set(key, list);
    }

    const groups: ManifestGroup[] = [];
    for (const [manifestNumber, rawItems] of byManifest.entries()) {
      const items = [...rawItems].sort(
        (a, b) => (a.rowNumber ?? 9999) - (b.rowNumber ?? 9999),
      );
      const latest = items.reduce(
        (best, entry) => (entry.importedAt > best.importedAt ? entry : best),
        items[0],
      );
      const totalExpectedPackages = items.reduce(
        (sum, entry) => sum + Math.max(1, entry.expectedPackages || 1),
        0,
      );
      const matchedCount = items.filter((entry) =>
        scannedShipments.has(entry.shipment),
      ).length;
      groups.push({
        manifestNumber,
        manifestDate: latest.manifestDate || '',
        source: latest.source,
        importedAt: latest.importedAt,
        items,
        totalExpectedPackages,
        matchedCount,
      });
    }

    return groups.sort((a, b) => b.importedAt - a.importedAt);
  }, [
    state.manifests,
    scannedShipments,
    config.manifestFilterRecipient,
    config.manifestFilterCommune,
  ]);

  const totalLiveShipments = useMemo(
    () => groupedManifests.reduce((sum, g) => sum + g.items.length, 0),
    [groupedManifests],
  );

  const parsedDraftSenders = useMemo(
    () => parseManifestSenders(sendersDraft),
    [sendersDraft],
  );
  const savedSenders = useMemo(
    () => parseManifestSenders(config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS),
    [config.manifestEmailSenders],
  );
  const sendersDirty =
    JSON.stringify(parsedDraftSenders) !== JSON.stringify(savedSenders) ||
    requireWordDraft !== Boolean(config.manifestRequireWord);

  const saveSenders = async () => {
    if (parsedDraftSenders.length === 0) {
      toast.warning(
        'Correo no válido',
        'Ingresa al menos una dirección de correo válida separada por coma.',
      );
      return;
    }
    setSavingSenders(true);
    try {
      const res = await store.saveManifestSenders(parsedDraftSenders, requireWordDraft);
      setSendersDraft(res.senders.join(', '));
      toast.success(
        'Correos guardados',
        res.syncedRemote
          ? `${res.senders.length} dirección(es) guardadas en este equipo y en Google Sheets.`
          : `${res.senders.length} dirección(es) guardadas en este equipo.`,
      );
    } finally {
      setSavingSenders(false);
    }
  };

  const runGmailSync = async (includeProcessed = false) => {
    const activeSenders =
      parsedDraftSenders.length > 0 ? parsedDraftSenders : savedSenders;
    if (sendersDirty && activeSenders.length > 0) {
      await store.saveManifestSenders(activeSenders, requireWordDraft);
    }
    const cleanQuery = buildGmailManifestQuery(activeSenders, requireWordDraft);
    setStatusMessage(null);
    setOcrProgress('Buscando PDFs en Gmail…');
    setSyncingGmail(true);
    try {
      const result = await store.syncManifestsFromGmail({
        q: cleanQuery,
        days: Number(days) || 60,
        includeProcessed,
        ignoreTargetFilter: !filterLocalOnly,
        communeOnly: communeOnlyMode,
        silent: false,
        onProgress: (status) => setOcrProgress(status),
      });

      if (!result.ok) {
        setStatusMessage({
          tone: 'error',
          text: result.message || 'No se pudo consultar Gmail.',
        });
        return;
      }

      const ocrNote =
        result.ocrFilesScanned > 0
          ? ` (${formatNumber(result.ocrFilesScanned)} foto/escaneo${result.ocrFilesScanned === 1 ? '' : 's'} leído${result.ocrFilesScanned === 1 ? '' : 's'} con OCR de Google Drive)`
          : '';

      if (result.entries > 0) {
        const extra = result.hasMore
          ? ' Hay más correos en el rango: vuelve a presionar para traer el siguiente lote.'
          : '';
        if (result.missingManifestsBackend) {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos desde ${formatNumber(result.files)} PDF${ocrNote}, pero Code.gs en Google Sheets necesita actualizarse a v1.6.1 para compartirlos en CONTEO_MANIFIESTOS.`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Falta actualizar Code.gs', text);
        } else if (!result.syncedToSheets) {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos en este equipo${ocrNote} (${formatNumber(result.pendingManifests ?? 0)} pendientes de subir a Google Sheets).`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Pendiente de subir a Sheets', text);
        } else {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos desde ${formatNumber(result.files)} PDF${ocrNote} y se guardaron en CONTEO_MANIFIESTOS.${extra}`;
          setStatusMessage({ tone: 'ok', text });
          toast.success('Manifiestos actualizados', text);
        }
      } else if (result.files === 0) {
        const text =
          result.skippedProcessed > 0
            ? `Sin PDFs nuevos (${result.skippedProcessed} correos en el rango ya estaban marcados como procesados). Usa «Releer últimos» para repasarlos.`
            : 'No se encontraron PDFs en Gmail con esos remitentes y antigüedad. Prueba ampliar «Antigüedad» en Filtro o revisar los correos de origen.';
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin manifiestos nuevos', text);
      } else {
        const warningText = result.warnings[0] ? ` · ${result.warnings[0]}` : '';
        const targetLabel = [activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ');
        const sampleStr =
          result.sampleUnmatched.length > 0
            ? ` Ejemplos encontrados: ${result.sampleUnmatched.slice(0, 3).join(', ')}.`
            : '';

        let text: string;
        if (result.alreadyLoadedRows > 0 && result.filteredOutRows === 0) {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${ocrNote}: los ${formatNumber(result.alreadyLoadedRows)} envío(s) coincidentes ya estaban cargados.${warningText}`;
        } else if (result.filteredOutRows > 0 && result.matchedRows === 0 && filterLocalOnly && targetLabel) {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${ocrNote} (${formatNumber(result.totalRowsDetected)} filas detectadas), pero ninguna coincide con «${targetLabel}».${sampleStr} Si quieres importar todos los locales para revisar, abre «Filtro» y desmarca «Filtrar solo mi local».${warningText}`;
        } else if (result.alreadyLoadedRows > 0 && result.filteredOutRows > 0) {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${ocrNote}: ${formatNumber(result.alreadyLoadedRows)} envío(s) de tu local ya estaban cargados y ${formatNumber(result.filteredOutRows)} eran de otros destinatarios.${sampleStr}${warningText}`;
        } else if (result.unrecognizedFiles.length > 0 || result.totalRowsDetected === 0) {
          const filesHint =
            result.unrecognizedFiles.length > 0
              ? ` (${result.unrecognizedFiles.join(', ')})`
              : result.reviewedFiles.length > 0
                ? ` (${result.reviewedFiles.slice(0, 3).join(', ')})`
                : '';
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${ocrNote}${filesHint}, pero no se encontraron envíos legibles para tu local.${warningText}`;
        } else {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${ocrNote}, sin envíos nuevos por agregar${warningText}`;
        }
        setStatusMessage({ tone: 'warn', text });
      }

      if (result.warnings.length > 0 && result.entries > 0) {
        toast.warning('Revisa advertencias en PDF', result.warnings[0]);
      }
    } finally {
      setSyncingGmail(false);
      setOcrProgress('');
    }
  };

  const runOrderDispatchSync = async () => {
    setStatusMessage(null);
    setOcrProgress('Buscando avisos de despacho en Gmail…');
    setSyncingOrders(true);
    try {
      const res = await store.syncOrderDispatchesFromGmail({
        days: Math.max(90, Number(days) || 60),
        onProgress: (status) => setOcrProgress(status),
      });
      if (!res.ok) {
        const text = res.message || 'No se pudieron buscar avisos de despacho en Gmail.';
        setStatusMessage({ tone: 'error', text });
        toast.error('Error buscando facturas Knop', text);
        return;
      }

      const examplePairs = res.invoices
        .slice(0, 4)
        .map((item) =>
          item.invoices.length > 0
            ? `${item.orderNumber} → ${item.invoices.join(', ')}`
            : item.orderNumber,
        );
      const examplesNote = examplePairs.length > 0 ? ` (${examplePairs.join(' · ')})` : '';
      const warningNote = res.warnings[0] ? ` · ${res.warnings[0]}` : '';

      if (res.entriesAdded > 0) {
        if (res.missingManifestsBackend) {
          const text = `Se vincularon ${formatNumber(res.entriesAdded)} orden(es)/factura(s) en este equipo${examplesNote}, pero Code.gs necesita actualizarse a v1.6.1 para compartirlas en CONTEO_MANIFIESTOS.`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Falta actualizar Code.gs', text);
        } else if (!res.syncedToSheets) {
          const text = `Se vincularon ${formatNumber(res.entriesAdded)} orden(es)/factura(s)${examplesNote} en este equipo (pendientes de subir a Google Sheets).`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Pendiente de subir a Sheets', text);
        } else {
          const text = `Se vincularon ${formatNumber(res.entriesAdded)} orden(es) con su factura desde aclientes@knop.cl${examplesNote} y se guardaron en CONTEO_MANIFIESTOS.`;
          setStatusMessage({ tone: 'ok', text });
          toast.success('Facturas Knop vinculadas', text);
        }
      } else if (res.matchedOrders > 0) {
        const text = `Se revisaron ${formatNumber(res.emailsFound)} correo(s): las ${formatNumber(res.matchedOrders)} orden(es) coincidentes${examplesNote} ya estaban registradas.${warningNote}`;
        setStatusMessage({ tone: 'ok', text });
        toast.info('Sin facturas nuevas', text);
      } else if (res.message) {
        setStatusMessage({ tone: 'warn', text: res.message });
        toast.info('Búsqueda de facturas Knop', res.message);
      } else {
        const text =
          res.emailsFound === 0
            ? `No se encontraron avisos de despacho en aclientes@knop.cl para tus ${formatNumber(res.ordersChecked)} orden(es) pistoleadas en los últimos ${Math.max(90, Number(days) || 60)} días.`
            : `Se revisaron ${formatNumber(res.emailsFound)} PDF(s) de aclientes@knop.cl, pero ninguno coincidió con tus órdenes o contenedores pistoleados.${warningNote}`;
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin coincidencias de órdenes', text);
      }
    } finally {
      setSyncingOrders(false);
      setOcrProgress('');
    }
  };

  const handleListEmails = async () => {
    const activeSenders =
      parsedDraftSenders.length > 0 ? parsedDraftSenders : savedSenders;
    if (sendersDirty && activeSenders.length > 0) {
      await store.saveManifestSenders(activeSenders, requireWordDraft);
    }
    const cleanQuery = buildGmailManifestQuery(activeSenders, requireWordDraft);
    setStatusMessage(null);
    setCandidateNotice(null);
    setListingEmails(true);
    try {
      const res = await store.listGmailCandidateEmails({
        q: cleanQuery,
        days: Number(days) || 60,
        limit: 80,
      });
      if (!res.ok) {
        setStatusMessage({
          tone: 'error',
          text: res.message || 'No se pudo listar los correos de Gmail.',
        });
        return;
      }
      setCandidateEmails(res.items);
      setCachedBase64Map((prev) => ({ ...prev, ...res.cachedBase64ByKey }));
      setCandidateHasMore(res.hasMore);
      setCandidateNotice(res.message ?? null);
      setCandidateListOpen(true);
      if (res.items.length === 0) {
        setStatusMessage({
          tone: 'warn',
          text: 'No se encontraron correos con adjuntos PDF en ese rango y remitentes.',
        });
      }
    } finally {
      setListingEmails(false);
    }
  };

  const handleAnalyzeEmail = async (
    item: GmailManifestEmailItem,
    overrides?: { ignoreTargetFilter?: boolean; communeOnly?: boolean },
  ) => {
    const key = emailItemKey(item);
    setAnalyzingKeys((prev) => ({ ...prev, [key]: true }));
    setOcrProgress(`Analizando ${item.filename}…`);
    try {
      const res = await store.analyzeSingleGmailAttachment(item, {
        cachedBase64: cachedBase64Map[key],
        ignoreTargetFilter: overrides?.ignoreTargetFilter ?? !filterLocalOnly,
        communeOnly: overrides?.communeOnly ?? communeOnlyMode,
        autoDriveOcr: true,
        onProgress: (status) => setOcrProgress(status),
      });

      let pdfBlobUrl = analysisByKey[key]?.pdfBlobUrl;
      if (res.base64) {
        setCachedBase64Map((prev) => (prev[key] ? prev : { ...prev, [key]: res.base64! }));
        if (!pdfBlobUrl) {
          const bytes = decodeBase64ToBytes(res.base64);
          const safeBytes = new Uint8Array(bytes);
          const blob = new Blob([safeBytes], { type: 'application/pdf' });
          pdfBlobUrl = URL.createObjectURL(blob);
          blobUrlsRef.current.push(pdfBlobUrl);
        }
      }

      const communeWord = activeCommuneFilter || 'ANTOFAGASTA';
      const ocrTag = res.usedDriveOcr ? 'Drive OCR: ' : '';
      const barcodeCount = res.decodedBarcodes?.length ?? 0;
      const barcodeNote =
        barcodeCount > 0 ? ` (${barcodeCount} código(s) de barras leídos)` : '';
      let nextState: EmailAnalysisState;

      if (!res.ok) {
        nextState = {
          status: 'error',
          label: 'Error',
          tone: 'danger',
          summary: res.message || 'No se pudo descargar o leer este PDF.',
          rowsDetected: 0,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: false,
          isLikelyScanned: false,
          pageTextSample: '',
          communeOnlyMatches: [],
          warnings: [],
          pdfBlobUrl,
        };
      } else if (res.entriesAdded > 0) {
        nextState = {
          status: 'loaded',
          label: `${ocrTag}Cargados ${res.entriesAdded}`,
          tone: 'success',
          summary: `Se importaron ${res.entriesAdded} envío(s) del manifiesto ${res.manifestNumber || item.filename}${barcodeNote}${res.syncedToSheets ? ' y se respaldaron en Sheets' : ''}.`,
          rowsDetected: res.rowsDetected,
          entriesAdded: res.entriesAdded,
          alreadyLoaded: res.alreadyLoaded,
          hasTargetCommuneInText: res.hasTargetCommuneInText,
          isLikelyScanned: res.isLikelyScanned,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: res.communeOnlyMatches,
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
        toast.success('Envíos cargados', `${res.entriesAdded} envío(s) desde ${item.filename}`);
      } else if (res.alreadyLoaded > 0) {
        nextState = {
          status: 'already_loaded',
          label: `${ocrTag}Ya cargado`,
          tone: 'info',
          summary: `Se encontraron ${res.alreadyLoaded} envío(s) coincidentes (${res.manifestNumber || item.filename})${barcodeNote}, pero ya estaban cargados.`,
          rowsDetected: res.rowsDetected,
          entriesAdded: 0,
          alreadyLoaded: res.alreadyLoaded,
          hasTargetCommuneInText: res.hasTargetCommuneInText,
          isLikelyScanned: res.isLikelyScanned,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: res.communeOnlyMatches,
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else if (res.communeOnlyMatches.length > 0) {
        nextState = {
          status: 'has_commune_only',
          label: `Hay ${res.communeOnlyMatches.length} en ${communeWord}`,
          tone: 'warning',
          summary: `Se detectaron ${res.communeOnlyMatches.length} fila(s) con comuna ${communeWord}${barcodeNote}, pero el destinatario no coincidió exactamente con «${activeRecipientFilter}».`,
          rowsDetected: res.rowsDetected,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: true,
          isLikelyScanned: res.isLikelyScanned,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: res.communeOnlyMatches,
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else if (res.isLikelyScanned) {
        nextState = {
          status: 'scanned',
          label: res.needsDriveOcrSetup ? 'Falta Drive API' : 'PDF escaneado',
          tone: 'warning',
          summary: res.needsDriveOcrSetup
            ? 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos y escaneos con Google Drive.'
            : 'Este PDF es una foto o escaneo sin texto seleccionable. Revisa la advertencia inferior o descárgalo para confirmarlo.',
          rowsDetected: 0,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: false,
          isLikelyScanned: true,
          pageTextSample: '',
          communeOnlyMatches: [],
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else if (res.rowsDetected === 0 && res.hasTargetCommuneInText) {
        nextState = {
          status: 'has_commune_unparsed',
          label: `Menciona ${communeWord}`,
          tone: 'warning',
          summary: res.usedDriveOcr
            ? `El OCR de Google Drive detectó «${communeWord}»${barcodeNote}, pero no se distinguió el número de seguimiento. Descarga el PDF para confirmarlo.`
            : `El texto del PDF sí contiene «${communeWord}», pero el formato de tabla no coincide con el estándar de CorreosChile. Descárgalo para revisarlo.`,
          rowsDetected: 0,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: true,
          isLikelyScanned: false,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: [],
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else if (res.rowsDetected === 0) {
        nextState = {
          status: res.hasTargetCommuneInText ? 'has_commune_unparsed' : 'unrecognized',
          label: res.hasTargetCommuneInText ? `Menciona ${communeWord}` : `Sin ${communeWord}`,
          tone: 'neutral',
          summary: res.usedDriveOcr
            ? `Revisado con OCR de Google Drive${barcodeNote}: no se encontró «${communeWord}» en este documento.`
            : `No es un manifiesto de CorreosChile o no menciona «${communeWord}».`,
          rowsDetected: 0,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: res.hasTargetCommuneInText,
          isLikelyScanned: false,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: [],
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else if (res.filteredOutRows > 0 && !res.hasTargetCommuneInText) {
        const samples = res.sampleUnmatched
          .slice(0, 3)
          .map((s) => (s.commune ? `${s.recipient} (${s.commune})` : s.recipient))
          .join(', ');
        nextState = {
          status: 'other_stores',
          label: `Sin ${communeWord}`,
          tone: 'neutral',
          summary: `Se leyeron ${res.rowsDetected} fila(s), pero ninguna corresponde a ${communeWord}.${samples ? ` Ejemplos: ${samples}.` : ''}`,
          rowsDetected: res.rowsDetected,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: false,
          isLikelyScanned: false,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: [],
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      } else {
        const warnText = res.warnings[0] ? ` ${res.warnings[0]}` : '';
        nextState = {
          status: res.hasTargetCommuneInText ? 'has_commune_unparsed' : 'no_commune',
          label:
            res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
              ? 'Sin seguimiento legible'
              : `Sin ${communeWord}`,
          tone:
            res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
              ? 'warning'
              : 'neutral',
          summary:
            res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
              ? `Se detectó la fila de tu local/comuna${barcodeNote}, pero no se pudo leer el número de seguimiento.${warnText}`
              : `No se encontraron filas coincidentes en las ${res.rowsDetected} filas leídas.${warnText}`,
          rowsDetected: res.rowsDetected,
          entriesAdded: 0,
          alreadyLoaded: 0,
          hasTargetCommuneInText: res.hasTargetCommuneInText,
          isLikelyScanned: false,
          pageTextSample: res.pageTextSample,
          communeOnlyMatches: [],
          warnings: res.warnings,
          pdfBlobUrl,
          usedDriveOcr: res.usedDriveOcr,
          ocrMatchedLines: res.ocrMatchedLines,
          decodedBarcodesCount: barcodeCount,
          unreadableTrackingCount: res.unreadableTrackingCount,
        };
      }

      if (res.ok) {
        nextState = {
          ...nextState,
          manifestNumber: res.manifestNumber,
          manifestDate: res.manifestDate,
          ocrTableRowCount: res.ocrTableRowCount,
          ocrTableSource: res.ocrTableSource,
          ocrMatchedRowCells: res.ocrMatchedRowCells,
          ocrCandidateTrackingNumbers: res.ocrCandidateTrackingNumbers,
          ocrCandidateReferences: res.ocrCandidateReferences,
          importedShipments: res.importedShipments,
        };
      }

      setAnalysisByKey((prev) => ({ ...prev, [key]: nextState }));
      setExpandedEmailKey(key);
    } finally {
      setAnalyzingKeys((prev) => ({ ...prev, [key]: false }));
      setOcrProgress('');
    }
  };

  const copyReferenceText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Referencia copiada', `${value} lista para buscar en Gmail.`);
    } catch {
      toast.warning('No se pudo copiar', value);
    }
  };

  const handleSaveManualTracking = async (
    item: GmailManifestEmailItem,
    analysis: EmailAnalysisState,
    rawCode: string,
    rawRef = '',
  ) => {
    const shipment = rawCode.replace(/\D+/g, '').trim();
    const reference = rawRef.replace(/\s+/g, '').trim().toUpperCase();
    if (shipment.length < 8) {
      toast.warning('Seguimiento inválido', 'Ingresa al menos 8 dígitos del número de seguimiento.');
      return;
    }
    const key = emailItemKey(item);
    const subjectFallbackNum = item.subject
      .match(/MANIFIESTO\s*(?:N[°ºo.]*\s*)?((?=[A-Z0-9_-]*\d)[A-Z0-9_-]{5,28})/i)?.[1]
      ?.trim();
    const manifestNumber =
      analysis.manifestNumber ||
      subjectFallbackNum ||
      item.filename.replace(/\.pdf$/i, '').trim() ||
      `DRV-${Date.now()}`;
    const subjectDateMatch = item.subject.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
    const manifestDate =
      analysis.manifestDate ||
      (subjectDateMatch
        ? `${subjectDateMatch[1].padStart(2, '0')}-${subjectDateMatch[2].padStart(2, '0')}-${subjectDateMatch[3]}`
        : '');

    setSavingManualKey(key);
    try {
      const entry: ManifestShipment = {
        id: `mf_${manifestNumber}_${shipment}`,
        manifestNumber,
        manifestDate,
        rowNumber: 1,
        recipient: activeRecipientFilter || 'FARMACIAS KNOP LOCAL 121',
        commune: activeCommuneFilter || 'ANTOFAGASTA',
        ...(reference ? { reference } : {}),
        shipment,
        expectedPackages: 1,
        source: 'gmail',
        gmailMessageId: item.messageId,
        importedAt: Date.now(),
      };
      const added = await store.importManifestEntries([entry]);
      let syncedToSheets = false;
      if (added > 0 && config.apiUrl && !config.demo && state.online) {
        const cloud = await store.syncManifestsNow();
        syncedToSheets = cloud.syncedToSheets;
      }
      setManualTrackingByKey((prev) => ({ ...prev, [key]: '' }));
      setManualReferenceByKey((prev) => ({ ...prev, [key]: '' }));
      setAnalysisByKey((prev) => ({
        ...prev,
        [key]: {
          ...analysis,
          status: added > 0 ? 'loaded' : 'already_loaded',
          label: added > 0 ? 'Cargado manual' : 'Ya cargado',
          tone: added > 0 ? 'success' : 'info',
          entriesAdded: added,
          alreadyLoaded: added > 0 ? 0 : 1,
          importedShipments: [{ shipment, ...(reference ? { reference } : {}) }],
          warnings: [],
          summary:
            added > 0
              ? `Seguimiento ${shipment}${reference ? ` (Ref ${reference})` : ''} guardado en manifiesto ${manifestNumber}${syncedToSheets ? ' y respaldado en Sheets.' : '.'}`
              : `El seguimiento ${shipment} ya estaba cargado en este manifiesto.`,
        },
      }));
      toast.success(
        added > 0 ? 'Seguimiento guardado' : 'Ya estaba cargado',
        `${shipment}${reference ? ` · Ref ${reference}` : ''} · Manifiesto ${manifestNumber}`,
      );
    } finally {
      setSavingManualKey(null);
    }
  };

  const handleUploadPdf = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setStatusMessage(null);
    setOcrProgress('');
    setParsingPdf(true);
    try {
      const allEntries: ManifestShipment[] = [];
      const warnings: string[] = [];
      let totalRowsDetected = 0;
      let scannedCount = 0;
      const sampleUnmatched = new Set<string>();
      for (const file of Array.from(files)) {
        try {
          const bytes = await file.arrayBuffer();
          const uint8 = new Uint8Array(bytes);
          // Detectar primero si el PDF es un "Aviso de despacho de la orden Nro." de Laboratorios Knop
          const dispatchParsed = await parseKnopDispatchPdf(uint8);
          if (dispatchParsed.isDispatchPdf && dispatchParsed.orderNumber) {
            const dispatchEntry = buildDispatchManifestEntry(dispatchParsed, {
              source: 'pdf',
              importedAt: Date.now(),
            });
            if (dispatchEntry) {
              allEntries.push(dispatchEntry);
              totalRowsDetected += 1;
              continue;
            }
          }

          const recipientFilter = filterLocalOnly ? config.manifestFilterRecipient : '';
          const communeFilter = filterLocalOnly ? config.manifestFilterCommune : '';
          const parsed = await parseCorreosManifestPdf(uint8, {
            source: 'pdf',
            filename: file.name,
            importedAt: Date.now(),
            recipientFilter,
            communeFilter,
            communeOnly: communeOnlyMode,
          });
          totalRowsDetected += parsed.rowsDetected;
          for (const sample of parsed.sampleUnmatched) {
            if (sampleUnmatched.size < 3) {
              sampleUnmatched.add(
                sample.commune ? `${sample.recipient} (${sample.commune})` : sample.recipient,
              );
            }
          }

          if (parsed.isLikelyScanned || parsed.rowsDetected === 0) {
            scannedCount += 1;
            warnings.push(
              `${file.name}: es una foto o escaneo sin texto seleccionable. El OCR local está desactivado; ábrelo desde «Bandeja Gmail» para leerlo con OCR de Google Drive.`,
            );
          } else {
            allEntries.push(...parsed.entries);
            warnings.push(...parsed.warnings);
          }
        } catch (err) {
          warnings.push(
            `${file.name}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      const added = await store.importManifestEntries(allEntries);
      if (added > 0) {
        const cloud = await store.syncManifestsNow();
        if (cloud.missingManifestsBackend) {
          const text = `${formatNumber(added)} envíos leídos en este equipo, pero Code.gs en Google Sheets debe actualizarse a v1.6.1 para compartirlos con otros dispositivos.`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Falta actualizar Code.gs', text);
        } else if (cloud.syncedToSheets) {
          const text = `${formatNumber(added)} envíos cargados desde ${files.length} PDF${files.length === 1 ? '' : 's'} y guardados en CONTEO_MANIFIESTOS para todos los equipos.`;
          setStatusMessage({ tone: 'ok', text });
          toast.success('PDF leído y compartido', text);
        } else {
          const text = `${formatNumber(added)} envíos cargados en este equipo (se subirán a Google Sheets al sincronizar).`;
          setStatusMessage({ tone: 'warn', text });
          toast.info('PDF leído localmente', text);
        }
      } else if (allEntries.length === 0 && totalRowsDetected > 0 && filterLocalOnly && (activeRecipientFilter || activeCommuneFilter)) {
        const filterLabel = [activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ');
        const sampleText =
          sampleUnmatched.size > 0
            ? ` Ejemplos leídos: ${[...sampleUnmatched].join(', ')}.`
            : '';
        const text =
          warnings[0] ||
          `El PDF se leyó (${totalRowsDetected} filas), pero ninguna corresponde a ${filterLabel}.${sampleText}`;
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin coincidencias para el local', text);
      } else {
        const text =
          warnings[0] ||
          (scannedCount > 0
            ? 'Este PDF parece ser una foto o escaneo. Ábrelo desde «Bandeja Gmail» para procesarlo con OCR de Google Drive.'
            : 'Los envíos de ese PDF ya estaban registrados o no contenían códigos de barras válidos.');
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin cambios nuevos', text);
      }
    } finally {
      setParsingPdf(false);
      setOcrProgress('');
    }
  };

  const handleSyncSheets = async () => {
    setStatusMessage(null);
    setSyncingSheets(true);
    try {
      const res = await store.syncManifestsNow();
      if (!res.ok) {
        setStatusMessage({
          tone: 'error',
          text: res.message || 'No se pudo sincronizar con Google Sheets.',
        });
        return;
      }
      if (res.missingManifestsBackend) {
        setStatusMessage({
          tone: 'warn',
          text: 'Code.gs en Google Sheets aún no soporta CONTEO_MANIFIESTOS (v1.6.1). Actualiza la implementación Web App en Apps Script.',
        });
      } else if (!res.syncedToSheets) {
        setStatusMessage({
          tone: 'warn',
          text: `Quedan ${formatNumber(res.pendingManifests)} envíos pendientes de subir a Google Sheets.`,
        });
      } else {
        setStatusMessage({
          tone: 'ok',
          text: 'Manifiestos sincronizados con CONTEO_MANIFIESTOS en Google Sheets.',
        });
      }
    } finally {
      setSyncingSheets(false);
    }
  };

  const deleteManifest = async (group: ManifestGroup) => {
    if (!canDelete) return;
    const ok = await confirm({
      title: `Eliminar manifiesto ${group.manifestNumber}`,
      message: `Se quitarán ${formatNumber(group.items.length)} envíos de este manifiesto en este equipo y en la hoja CONTEO_MANIFIESTOS.`,
      confirmLabel: 'Eliminar manifiesto',
      variant: 'danger',
    });
    if (!ok) return;
    const removed = await store.deleteManifestBatch(group.manifestNumber);
    toast.info(
      'Manifiesto eliminado',
      `${formatNumber(removed)} envíos quitados (${group.manifestNumber}).`,
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title="Manifiestos CorreosChile"
      subtitle="Cruza cada código pistoleado con su Destinatario (Local), Comuna y Referencia desde PDF o Gmail."
      icon={<FileText className="h-5 w-5" />}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {groupedManifests.length === 0
              ? 'Sin manifiestos cargados todavía'
              : `${formatNumber(groupedManifests.length)} ${groupedManifests.length === 1 ? 'manifiesto' : 'manifiestos'} · ${formatNumber(totalLiveShipments)} envíos`}
            {!config.demo && config.apiUrl && groupedManifests.length > 0
              ? pendingManifestOutbox > 0
                ? ` · ${formatNumber(pendingManifestOutbox)} pendientes de respaldo en Sheets`
                : ' · Respaldados en Sheets'
              : ''}
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Listo
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Carga manual PDF: siempre disponible sin tocar permisos de Gmail */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface-2/60 p-4">
            <div className="space-y-1.5">
              <p className="flex items-center gap-2 text-sm font-bold text-ink">
                <FileUp className="h-4 w-4 text-brand" />
                Cargar PDF manualmente
              </p>
              <p className="text-xs leading-relaxed text-muted">
                Funciona de inmediato sin permisos de Gmail. Sube el archivo{' '}
                <span className="font-mono">Manifiesto_*.pdf</span> para decodificar los códigos y
                compartirlos con los móviles vía Sheets.
              </p>
            </div>

            <div className="space-y-2.5">
              <input
                ref={pdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  void handleUploadPdf(event.target.files);
                  event.target.value = '';
                }}
              />
              <Button
                size="sm"
                variant="primary"
                loading={parsingPdf}
                disabled={syncingGmail || syncingOrders}
                onClick={() => pdfInputRef.current?.click()}
                icon={<FileUp className="h-4 w-4" />}
              >
                Seleccionar PDF de manifiesto
              </Button>
            </div>
          </div>

          {/* Lectura operativa desde Gmail (configuración en Ajustes → Configuración avanzada y administrador) */}
          <div
            className={cn(
              'flex flex-col justify-between gap-3 rounded-2xl border p-4 transition',
              gmailEnabled
                ? 'border-brand/30 bg-brand-soft/30'
                : 'border-line bg-surface-2/35',
            )}
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Mail className="h-4 w-4 text-brand" />
                  Bandeja Gmail
                </p>
                <Badge
                  tone={
                    !gmailEnabled
                      ? 'neutral'
                      : !hasBridgeUrl
                        ? 'warning'
                        : isGmailReady
                          ? 'success'
                          : 'warning'
                  }
                  dot
                >
                  {!gmailEnabled
                    ? 'Desactivado'
                    : !hasBridgeUrl
                      ? 'Sin configurar'
                      : config.demo
                        ? 'Modo demo'
                        : state.online
                          ? 'Activo'
                          : 'Sin red'}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {gmailEnabled && hasBridgeUrl
                  ? 'Lee PDFs digitales y fotos escaneadas automáticamente usando el OCR de Google Drive con tablas HTML.'
                  : 'Activa y configura Manifiestos en Gmail desde Ajustes → Configuración avanzada y administrador.'}
              </p>
            </div>

            {gmailEnabled && hasBridgeUrl ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    loading={syncingGmail}
                    disabled={!isGmailReady || syncingOrders || parsingPdf || listingEmails}
                    onClick={() => void runGmailSync(false)}
                    icon={<RefreshCw className="h-4 w-4" />}
                  >
                    Sincronizar manifiestos
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={listingEmails}
                    disabled={!isGmailReady || syncingGmail || syncingOrders || parsingPdf}
                    onClick={() => void handleListEmails()}
                    icon={<List className="h-4 w-4" />}
                  >
                    Ver correos
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={syncingOrders}
                    disabled={!isGmailReady || syncingGmail || parsingPdf || listingEmails}
                    onClick={() => void runOrderDispatchSync()}
                    icon={<Search className="h-4 w-4" />}
                  >
                    {linkedOrdersStats.pending > 0
                      ? `Buscar facturas (${linkedOrdersStats.pending})`
                      : 'Buscar facturas'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!isGmailReady || syncingGmail || syncingOrders || parsingPdf || listingEmails}
                    onClick={() => void runGmailSync(true)}
                  >
                    Releer últimos
                  </Button>
                  <button
                    type="button"
                    onClick={() => setOptionsOpen((prev) => !prev)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-muted transition hover:text-ink"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Filtro</span>
                  </button>
                </div>

                {optionsOpen ? (
                  <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
                    <div className="space-y-2.5">
                      <Select
                        label="Antigüedad"
                        value={days}
                        onChange={setDays}
                        options={[
                          { value: '30', label: 'Últimos 30 días' },
                          { value: '60', label: 'Últimos 60 días' },
                          { value: '90', label: 'Últimos 90 días' },
                          { value: '180', label: 'Últimos 180 días' },
                        ]}
                      />
                      <Input
                        label="Correos de origen (separados por coma)"
                        value={sendersDraft}
                        onChange={(event) => setSendersDraft(event.target.value)}
                        placeholder="bodegamaquilas@farmaciasknop.cl, recetario1@farmaciasknop.cl"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    </div>
                    <div className="space-y-2 border-t border-line/70 pt-2.5">
                      {activeRecipientFilter || activeCommuneFilter ? (
                        <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                          <input
                            type="checkbox"
                            checked={filterLocalOnly}
                            onChange={(event) => setFilterLocalOnly(event.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
                          />
                          <span>
                            Filtrar solo{' '}
                            <strong>
                              {[activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ')}
                            </strong>{' '}
                            <span className="text-muted">
                              (desmarca para traer todos los locales)
                            </span>
                          </span>
                        </label>
                      ) : null}
                      {filterLocalOnly && activeCommuneFilter ? (
                        <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                          <input
                            type="checkbox"
                            checked={communeOnlyMode}
                            onChange={(event) => setCommuneOnlyMode(event.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
                          />
                          <span>
                            Buscar solo por columna comuna{' '}
                            <strong>{activeCommuneFilter}</strong>{' '}
                            <span className="text-muted">
                              (ignora diferencias en el nombre del destinatario)
                            </span>
                          </span>
                        </label>
                      ) : null}
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={requireWordDraft}
                          onChange={(event) => setRequireWordDraft(event.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
                        />
                        <span>
                          Exigir palabra «manifiesto» en asunto o texto{' '}
                          <span className="text-muted">
                            (desmarcado incluye adjuntos tipo Manifiesto_fecha.pdf)
                          </span>
                        </span>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-muted">
                        {sendersDirty
                          ? `${parsedDraftSenders.length} correo(s) o regla listos para guardar`
                          : `Guardado (${savedSenders.length} remitentes activos)`}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={savingSenders}
                        disabled={!sendersDirty || parsedDraftSenders.length === 0}
                        onClick={() => void saveSenders()}
                      >
                        Guardar filtro
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {ocrProgress ? (
          <div className="flex items-center gap-2 rounded-2xl border border-brand/25 bg-brand-soft/40 px-3.5 py-2 text-xs font-medium text-ink">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
            <span className="truncate">{ocrProgress}</span>
          </div>
        ) : null}

        {statusMessage ? (
          <div
            className={cn(
              'space-y-1.5 rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed',
              statusMessage.tone === 'ok' &&
                'border-success/30 bg-success-soft text-success',
              statusMessage.tone === 'warn' &&
                'border-warning/35 bg-warning-soft text-warning',
              statusMessage.tone === 'error' &&
                'border-danger/35 bg-danger-soft text-danger',
            )}
          >
            <p className="font-semibold">{statusMessage.text}</p>
            {statusMessage.tone !== 'ok' ? (
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      if ('serviceWorker' in navigator) {
                        const regs = await navigator.serviceWorker.getRegistrations();
                        for (const reg of regs) await reg.unregister();
                      }
                      if ('caches' in window) {
                        const keys = await caches.keys();
                        for (const key of keys) await caches.delete(key);
                      }
                    } finally {
                      window.location.reload();
                    }
                  }}
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 opacity-90 hover:opacity-100"
                >
                  <RefreshCw className="inline h-3 w-3" /> Forzar recarga limpia de la aplicación
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Listado interactivo de correos detectados en Gmail (más reciente a más antiguo) */}
        {candidateListOpen ? (
          <div className="space-y-2 rounded-2xl border border-brand/25 bg-surface-2/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink">
                  <Mail className="h-3.5 w-3.5 text-brand" />
                  Correos detectados ({formatNumber(candidateEmails.length)})
                </h3>
                <span className="text-[11px] text-muted">
                  Más reciente primero ·{' '}
                  {formatNumber(
                    candidateEmails.filter((item) => Boolean(analysisByKey[emailItemKey(item)])).length,
                  )}{' '}
                  analizados
                  {candidateHasMore ? ' · Hay más correos antiguos' : ''}
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCandidateListOpen(false)}
              >
                Ocultar lista
              </Button>
            </div>

            {candidateNotice ? (
              <p className="rounded-xl border border-warning/30 bg-warning-soft/70 px-3 py-2 text-[11px] leading-relaxed text-warning">
                {candidateNotice}
              </p>
            ) : null}

            {candidateEmails.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">
                No hay correos con archivos PDF adjuntos en el rango seleccionado.
              </p>
            ) : (
              <div className="max-h-[340px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
                {candidateEmails.map((item) => {
                  const key = emailItemKey(item);
                  const isAnalyzing = Boolean(analyzingKeys[key]);
                  const analysis = analysisByKey[key];
                  const isExpanded = expandedEmailKey === key;
                  const sizeLabel = formatFileSize(item.size);
                  return (
                    <div key={key} className="p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-mono text-xs font-bold text-ink">
                              {item.filename}
                            </span>
                            {sizeLabel ? (
                              <span className="text-[11px] text-muted">{sizeLabel}</span>
                            ) : null}
                            {analysis ? (
                              <Badge tone={analysis.tone}>{analysis.label}</Badge>
                            ) : (
                              <Badge tone="neutral">Sin analizar</Badge>
                            )}
                          </div>
                          <p className="truncate text-xs text-ink/90">
                            {item.subject || '(Sin asunto)'}
                          </p>
                          <p className="text-[11px] text-muted">
                            {formatDateTime(item.dateMs)} · {cleanSenderName(item.from)}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant={analysis ? 'secondary' : 'primary'}
                            loading={isAnalyzing}
                            disabled={syncingGmail || parsingPdf}
                            onClick={() => void handleAnalyzeEmail(item)}
                            icon={<Search className="h-3.5 w-3.5" />}
                          >
                            {analysis ? 'Reanalizar' : 'Analizar'}
                          </Button>
                          {analysis?.pdfBlobUrl ? (
                            <a
                              href={analysis.pdfBlobUrl}
                              download={item.filename}
                              className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface-2 px-2.5 text-xs font-semibold text-ink transition hover:bg-surface"
                              title="Descargar este PDF para revisarlo"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">PDF</span>
                            </a>
                          ) : null}
                          {analysis ? (
                            <button
                              type="button"
                              onClick={() => setExpandedEmailKey(isExpanded ? null : key)}
                              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink"
                              aria-label="Ver detalle del análisis"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {analysis && isExpanded ? (
                        <div className="mt-2.5 space-y-2 rounded-xl border border-line/80 bg-surface-2/60 p-2.5 text-[11px] leading-relaxed">
                          <p className="font-medium text-ink">{analysis.summary}</p>
                          <div className="flex flex-wrap gap-2 text-muted">
                            <span>
                              Filas tabla: <strong className="text-ink">{analysis.rowsDetected}</strong>
                            </span>
                            <span>
                              ¿Contiene «{activeCommuneFilter || 'ANTOFAGASTA'}»?:{' '}
                              <strong
                                className={
                                  analysis.hasTargetCommuneInText ? 'text-success' : 'text-muted'
                                }
                              >
                                {analysis.hasTargetCommuneInText ? 'Sí' : 'No'}
                              </strong>
                            </span>
                            {analysis.usedDriveOcr ? (
                              <span>
                                Lectura: <strong className="text-ink">OCR Google Drive</strong>
                              </span>
                            ) : null}
                            {analysis.ocrTableRowCount && analysis.ocrTableRowCount > 0 ? (
                              <span>
                                {analysis.ocrTableSource === 'html' ? 'Tabla HTML' : 'Tabla Docs'}:{' '}
                                <strong className="text-success">
                                  {analysis.ocrTableRowCount} filas
                                </strong>
                              </span>
                            ) : analysis.usedDriveOcr ? (
                              <span>
                                Tabla: <strong className="text-warning">no detectada</strong>
                              </span>
                            ) : null}
                            {analysis.decodedBarcodesCount ? (
                              <span>
                                Códigos de barras leídos:{' '}
                                <strong className="text-success">
                                  {analysis.decodedBarcodesCount}
                                </strong>
                              </span>
                            ) : null}
                          </div>
                          {analysis.ocrMatchedRowCells && analysis.ocrMatchedRowCells.length > 0 ? (
                            <div className="space-y-1.5 rounded-lg border border-line bg-surface px-2.5 py-2">
                              <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                                Celdas de la fila {activeCommuneFilter || 'ANTOFAGASTA'} (
                                {analysis.ocrTableSource === 'html' ? 'HTML' : 'Docs'})
                              </p>
                              <div className="space-y-1">
                                {analysis.ocrMatchedRowCells.slice(0, 5).map((cells, rIdx) => (
                                  <div
                                    key={`${key}-rowcells-${rIdx}`}
                                    className="flex flex-wrap gap-1"
                                  >
                                    {cells.map((cell, cIdx) => (
                                      <span
                                        key={`${key}-rowcells-${rIdx}-${cIdx}`}
                                        className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink"
                                      >
                                        {cell}
                                      </span>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : analysis.ocrMatchedLines && analysis.ocrMatchedLines.length > 0 ? (
                            <div className="space-y-1 rounded-lg border border-line bg-surface px-2.5 py-2">
                              <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                                Líneas con {activeCommuneFilter || 'ANTOFAGASTA'} detectadas
                              </p>
                              <ul className="space-y-0.5 font-mono text-[10px] text-ink">
                                {analysis.ocrMatchedLines.slice(0, 5).map((line, idx) => (
                                  <li key={`${key}-ocr-${idx}`} className="truncate">
                                    {line}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {analysis.warnings.length > 0 ? (
                            <p className="rounded-lg border border-warning/30 bg-warning-soft/60 px-2 py-1 text-warning">
                              {analysis.warnings[0]}
                            </p>
                          ) : null}
                          {analysis.communeOnlyMatches.length > 0 ? (
                            <div className="space-y-1.5 rounded-lg border border-warning/30 bg-warning-soft/50 p-2">
                              <p className="font-semibold text-warning">
                                Filas encontradas en {activeCommuneFilter || 'ANTOFAGASTA'}:
                              </p>
                              <ul className="space-y-0.5 text-ink">
                                {analysis.communeOnlyMatches.slice(0, 5).map((m, idx) => (
                                  <li key={`${key}-cm-${idx}`}>
                                    Fila {m.rowNumber ?? '?'}: <strong>{m.recipient}</strong>
                                    {m.reference ? ` · Ref ${m.reference}` : ''}
                                  </li>
                                ))}
                              </ul>
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={isAnalyzing}
                                onClick={() =>
                                  void handleAnalyzeEmail(item, {
                                    ignoreTargetFilter: false,
                                    communeOnly: true,
                                  })
                                }
                              >
                                Importar filas de {activeCommuneFilter || 'ANTOFAGASTA'}
                              </Button>
                            </div>
                          ) : null}
                          {analysis.importedShipments && analysis.importedShipments.length > 0 ? (
                            <div className="space-y-1.5 rounded-lg border border-success/30 bg-success-soft/40 p-2.5">
                              <p className="text-[10px] font-bold uppercase tracking-wide text-success">
                                Envíos capturados (Seguimiento y Referencia)
                              </p>
                              <div className="space-y-1">
                                {analysis.importedShipments.slice(0, 6).map((row) => (
                                  <div
                                    key={`${key}-imp-${row.shipment}`}
                                    className="space-y-1.5 rounded-lg border border-line/70 bg-surface px-2.5 py-1.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                                        <span className="text-ink">
                                          <span className="text-muted">Seg:</span>{' '}
                                          <strong>{row.shipment}</strong>
                                        </span>
                                        <span className="text-ink">
                                          <span className="text-muted">Ref:</span>{' '}
                                          <strong>{row.reference || '—'}</strong>
                                        </span>
                                        <span className="text-ink">
                                          <span className="text-muted">Bultos:</span>{' '}
                                          <strong>{row.expectedPackages ?? 1}</strong>
                                        </span>
                                      </div>
                                      {row.reference ? (
                                        <button
                                          type="button"
                                          onClick={() => void copyReferenceText(row.reference!)}
                                          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-ink transition hover:border-brand/50 hover:text-brand"
                                          title="Copiar referencia para buscar la guía en Gmail"
                                        >
                                          <Copy className="h-3 w-3" />
                                          Copiar ref
                                        </button>
                                      ) : null}
                                    </div>
                                    {row.reference ? (
                                      <ReferenceGmailLinks reference={row.reference} />
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          {analysis.hasTargetCommuneInText &&
                          analysis.entriesAdded === 0 &&
                          analysis.alreadyLoaded === 0 ? (
                            <div className="space-y-2 rounded-lg border border-brand/25 bg-surface p-2.5">
                              {analysis.ocrCandidateTrackingNumbers &&
                              analysis.ocrCandidateTrackingNumbers.length > 0 ? (
                                <div className="space-y-1">
                                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                                    Posibles números de seguimiento leídos por Drive (toca para elegir)
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {analysis.ocrCandidateTrackingNumbers.slice(0, 12).map((num) => (
                                      <button
                                        key={`${key}-cand-${num}`}
                                        type="button"
                                        onClick={() =>
                                          setManualTrackingByKey((prev) => ({
                                            ...prev,
                                            [key]: num,
                                          }))
                                        }
                                        className={cn(
                                          'rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition',
                                          manualTrackingByKey[key] === num
                                            ? 'border-brand bg-brand-soft text-brand'
                                            : 'border-line bg-surface-2 text-ink hover:border-brand/50',
                                        )}
                                      >
                                        {num}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {analysis.ocrCandidateReferences &&
                              analysis.ocrCandidateReferences.length > 0 ? (
                                <div className="space-y-1">
                                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                                    Posibles referencias leídas por Drive (toca para elegir)
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {analysis.ocrCandidateReferences.slice(0, 12).map((ref) => (
                                      <button
                                        key={`${key}-ref-${ref}`}
                                        type="button"
                                        onClick={() =>
                                          setManualReferenceByKey((prev) => ({
                                            ...prev,
                                            [key]: ref,
                                          }))
                                        }
                                        className={cn(
                                          'rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition',
                                          manualReferenceByKey[key] === ref
                                            ? 'border-brand bg-brand-soft text-brand'
                                            : 'border-line bg-surface-2 text-ink hover:border-brand/50',
                                        )}
                                      >
                                        {ref}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={manualTrackingByKey[key] ?? ''}
                                  onChange={(event) =>
                                    setManualTrackingByKey((prev) => ({
                                      ...prev,
                                      [key]: event.target.value,
                                    }))
                                  }
                                  placeholder="N° seguimiento (ej. 770003901851)"
                                  className="min-h-9 min-w-[180px] flex-1 rounded-xl border border-line bg-surface-2 px-3 font-mono text-xs text-ink outline-none focus:border-brand"
                                />
                                <input
                                  type="text"
                                  value={manualReferenceByKey[key] ?? ''}
                                  onChange={(event) =>
                                    setManualReferenceByKey((prev) => ({
                                      ...prev,
                                      [key]: event.target.value,
                                    }))
                                  }
                                  placeholder="Referencia / Guía (ej. F2316/1299528)"
                                  autoCapitalize="characters"
                                  className="min-h-9 min-w-[180px] flex-1 rounded-xl border border-line bg-surface-2 px-3 font-mono text-xs text-ink outline-none focus:border-brand"
                                />
                                <Button
                                  size="sm"
                                  variant="primary"
                                  loading={savingManualKey === key}
                                  disabled={(manualTrackingByKey[key] ?? '').replace(/\D+/g, '').length < 8}
                                  onClick={() =>
                                    void handleSaveManualTracking(
                                      item,
                                      analysis,
                                      manualTrackingByKey[key] ?? '',
                                      manualReferenceByKey[key] ?? '',
                                    )
                                  }
                                >
                                  Guardar
                                </Button>
                              </div>
                            </div>
                          ) : null}
                          {analysis.pageTextSample ? (
                            <p className="line-clamp-2 font-mono text-[10px] text-muted">
                              Vista previa: {analysis.pageTextSample}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* Listado de manifiestos cargados */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted">
                Manifiestos cargados ({formatNumber(groupedManifests.length)})
              </h3>
              {activeRecipientFilter || activeCommuneFilter ? (
                <span className="rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
                  Solo: {[activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ')}
                </span>
              ) : null}
            </div>
            {!config.demo && config.apiUrl ? (
              <Button
                size="sm"
                variant="ghost"
                loading={syncingSheets}
                disabled={!state.online || syncingGmail || parsingPdf}
                onClick={() => void handleSyncSheets()}
                icon={<Cloud className="h-3.5 w-3.5" />}
              >
                Sincronizar Sheets
              </Button>
            ) : null}
          </div>

          {groupedManifests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface-2/40 px-4 py-7 text-center">
              <AlertTriangle className="mx-auto h-6 w-6 text-muted" />
              <p className="mt-2 text-sm font-semibold text-ink">
                Aún no hay manifiestos cargados
              </p>
              <p className="mt-1 text-xs text-muted">
                Sube un archivo PDF manualmente o activa el conector opcional de Gmail para cruzar
                automáticamente cada envío con su local, comuna y referencia.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {groupedManifests.map((group) => {
                const isExpanded = expandedManifest === group.manifestNumber;
                return (
                  <div key={group.manifestNumber} className="p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedManifest(isExpanded ? null : group.manifestNumber)
                        }
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-ink">
                            {group.manifestNumber}
                          </span>
                          <Badge tone={group.source === 'gmail' ? 'info' : 'neutral'}>
                            {group.source === 'gmail' ? 'Gmail' : 'PDF'}
                          </Badge>
                          {group.matchedCount > 0 ? (
                            <Badge tone="success">
                              {group.matchedCount}/{group.items.length} pistoleados
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          {group.manifestDate ? `${group.manifestDate} · ` : ''}
                          {formatNumber(group.items.length)} envíos ·{' '}
                          {formatNumber(group.totalExpectedPackages)} bultos totales · Cargado{' '}
                          {formatDateTime(group.importedAt)}
                        </p>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setExpandedManifest(isExpanded ? null : group.manifestNumber)
                          }
                          icon={
                            isExpanded ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )
                          }
                        >
                          {isExpanded ? 'Ocultar' : 'Ver detalle'}
                        </Button>
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => void deleteManifest(group)}
                            aria-label={`Eliminar manifiesto ${group.manifestNumber}`}
                            title="Eliminar manifiesto"
                            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-surface-2/40">
                        <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-line bg-surface-2 text-[11px] font-bold uppercase tracking-wide text-muted">
                              <th className="px-3 py-2">N°</th>
                              <th className="px-3 py-2">Destinatario</th>
                              <th className="px-3 py-2">Comuna</th>
                              <th className="px-3 py-2">Referencia</th>
                              <th className="px-3 py-2">Seguimiento</th>
                              <th className="px-3 py-2 text-right">Bultos</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line/70">
                            {group.items.map((item) => {
                              const scanned = scannedShipments.has(item.shipment);
                              return (
                                <tr
                                  key={item.id}
                                  onClick={() => {
                                    if (scanned && onSelectShipment) {
                                      onSelectShipment(item.shipment);
                                      onClose();
                                    }
                                  }}
                                  className={cn(
                                    scanned && 'bg-success-soft/45',
                                    scanned && onSelectShipment && 'cursor-pointer hover:bg-success-soft/75',
                                  )}
                                >
                                  <td className="tabular px-3 py-2 text-muted">
                                    {item.rowNumber ?? '—'}
                                  </td>
                                  <td className="px-3 py-2 font-semibold text-ink">
                                    {item.recipient}
                                  </td>
                                  <td className="px-3 py-2 text-muted">{item.commune || '—'}</td>
                                  <td className="px-3 py-2 font-mono text-ink/90">
                                    {item.reference ? (
                                      <span className="inline-flex items-center gap-1.5">
                                        <span>{item.reference}</span>
                                        <button
                                          type="button"
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            void copyReferenceText(item.reference!);
                                          }}
                                          aria-label={`Copiar referencia ${item.reference}`}
                                          title="Copiar referencia para buscar la guía en Gmail"
                                          className="inline-flex items-center justify-center rounded p-0.5 text-muted transition hover:bg-surface-2 hover:text-brand"
                                        >
                                          <Copy className="h-3 w-3" />
                                        </button>
                                      </span>
                                    ) : (
                                      '—'
                                    )}
                                  </td>
                                  <td className="px-3 py-2 font-mono font-bold text-ink">
                                    {item.shipment}
                                  </td>
                                  <td className="tabular px-3 py-2 text-right font-bold text-ink">
                                    {formatNumber(item.expectedPackages)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Órdenes de despacho Knop y facturas vinculadas (aclientes@knop.cl) */}
        {dispatchEntries.length > 0 ? (
          <div className="space-y-2">
            <h3 className="px-0.5 text-xs font-bold uppercase tracking-wide text-muted">
              Órdenes / Facturas Knop ({formatNumber(dispatchEntries.length)})
            </h3>
            <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-surface-2 text-[11px] font-bold uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Orden</th>
                    <th className="px-3 py-2">Factura/s</th>
                    <th className="px-3 py-2">Local</th>
                    <th className="px-3 py-2">Contenedor</th>
                    <th className="px-3 py-2">Fecha</th>
                    {canDelete ? <th className="px-3 py-2 text-right" /> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {dispatchEntries.map((entry) => {
                    const orderNumber = extractOrderNumberFromDispatch(entry);
                    return (
                      <tr key={entry.id}>
                        <td className="px-3 py-2 font-mono font-bold text-ink">
                          {orderNumber || entry.manifestNumber}
                        </td>
                        <td className="px-3 py-2">
                          {entry.reference ? (
                            <div className="space-y-1">
                              <span className="font-mono font-bold text-success">
                                {entry.reference}
                              </span>
                              <ReferenceGmailLinks reference={entry.reference} />
                            </div>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-ink">{entry.recipient}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-muted whitespace-nowrap">
                          {entry.communeOrigin ? formatContainerDisplay(entry.communeOrigin) : '—'}
                        </td>
                        <td className="px-3 py-2 text-muted">{entry.manifestDate || '—'}</td>
                        {canDelete ? (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => void store.deleteManifestBatch(entry.manifestNumber)}
                              aria-label={`Eliminar orden ${orderNumber}`}
                              className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg border border-line bg-surface-2 text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
