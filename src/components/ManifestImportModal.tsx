import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FileUp,
  List,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { useConfirm } from './ui/Confirm';
import { KnopDispatchTable } from './manifest/KnopDispatchTable';
import { ManifestBatchList, type ManifestGroup } from './manifest/ManifestBatchList';
import { ManifestGmailFilterPanel } from './manifest/ManifestGmailFilterPanel';
import { ManifestGmailCandidates } from './manifest/ManifestGmailCandidates';
import {
  buildEmailAnalysisState,
  emailItemKey,
  persistedToEmailAnalysisState,
  type EmailAnalysisState,
} from './manifest/manifestAnalysis';
import { shallowEqual, store, useAppSelector } from '../store/appStore';
import { dbGetAll } from '../lib/db';
import {
  compareManifestGroupsByDate,
  decodeBase64ToBytes,
  matchesManifestTarget,
} from '../lib/manifestText';
import {
  buildImportedManifestIndex,
  loadAnalyzedAttachments,
  resolveAttachmentAnalysis,
  saveAnalyzedAttachment,
  type PersistedAttachmentAnalysis,
} from '../lib/analyzedAttachments';
import {
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
} from '../lib/storage';
import {
  buildDispatchManifestEntry,
  isOrderDispatchManifest,
} from '../lib/knopDispatchShared';
import {
  buildDispatchByOrderMap,
  resolvePackageParts,
} from '../lib/packages';
import { canDeleteSession } from '../lib/permissions';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import type { GmailManifestEmailItem } from '../lib/api';
import type { ManifestShipment, OutboxItem } from '../types';

interface ManifestImportModalProps {
  open: boolean;
  onClose: () => void;
  scannedShipments: Set<string>;
  onSelectShipment?: (shipment: string) => void;
}

export function ManifestImportModal({
  open,
  onClose,
  scannedShipments,
  onSelectShipment,
}: ManifestImportModalProps) {
  const { config, manifests, packages, outboxCount, online } = useAppSelector(
    (state) => ({
      config: state.config,
      manifests: state.manifests,
      packages: state.packages,
      outboxCount: state.outboxCount,
      online: state.online,
    }),
    shallowEqual,
  );
  const confirm = useConfirm();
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
  const [persistedAnalyses, setPersistedAnalyses] = useState<
    Record<string, PersistedAttachmentAnalysis>
  >(() => loadAnalyzedAttachments());
  const [hideAnalyzedEmails, setHideAnalyzedEmails] = useState(false);
  const [manualTrackingByKey, setManualTrackingByKey] = useState<Record<string, string>>({});
  const [manualReferenceByKey, setManualReferenceByKey] = useState<Record<string, string>>({});
  const [savingManualKey, setSavingManualKey] = useState<string | null>(null);
  const [expandedEmailKey, setExpandedEmailKey] = useState<string | null>(null);
  const [expandedManifest, setExpandedManifest] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  const importedByMessageId = useMemo(
    () => buildImportedManifestIndex(manifests),
    [manifests],
  );

  const persistAnalysisResult = (
    item: GmailManifestEmailItem,
    nextState: EmailAnalysisState,
  ) => {
    if (nextState.status === 'error') return;
    const status = nextState.status;
    const key = emailItemKey(item);
    setPersistedAnalyses((prev) =>
      saveAnalyzedAttachment(prev, {
        key,
        messageId: item.messageId,
        attachmentIndex: item.attachmentIndex,
        filename: item.filename,
        status,
        label: nextState.label,
        tone: nextState.tone,
        summary: nextState.summary,
        rowsDetected: nextState.rowsDetected,
        entriesAdded: nextState.entriesAdded,
        alreadyLoaded: nextState.alreadyLoaded,
        hasTargetCommuneInText: nextState.hasTargetCommuneInText,
        isLikelyScanned: nextState.isLikelyScanned,
        manifestNumber: nextState.manifestNumber,
        manifestDate: nextState.manifestDate,
        importedShipments: nextState.importedShipments,
        usedDriveOcr: nextState.usedDriveOcr,
        decodedBarcodesCount: nextState.decodedBarcodesCount,
        unreadableTrackingCount: nextState.unreadableTrackingCount,
        analyzedAt: Date.now(),
      }),
    );
  };

  const getEffectiveAnalysis = (item: GmailManifestEmailItem): EmailAnalysisState | undefined => {
    const key = emailItemKey(item);
    const live = analysisByKey[key];
    if (live) return live;
    const stored = resolveAttachmentAnalysis(item, persistedAnalyses, importedByMessageId);
    if (!stored) return undefined;
    return persistedToEmailAnalysisState(stored);
  };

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
  }, [open, outboxCount, manifests.length]);

  const canDelete = canDeleteSession(config.role);
  const gmailEnabled = Boolean(config.gmailManifestsEnabled);
  const hasBridgeUrl = Boolean((config.gmailBridgeUrl ?? '').trim());
  const isGmailReady = gmailEnabled && hasBridgeUrl && !config.demo && online;

  const activeRecipientFilter = (config.manifestFilterRecipient ?? '').trim();
  const activeCommuneFilter = (config.manifestFilterCommune ?? '').trim();

  const dispatchEntries = useMemo(
    () =>
      manifests
        .filter((item) => !item.deletedAt && isOrderDispatchManifest(item))
        .sort((a, b) => b.importedAt - a.importedAt),
    [manifests],
  );

  const linkedOrdersStats = useMemo(() => {
    const orderSet = new Set<string>();
    for (const pkg of packages) {
      if (pkg.deletedAt) continue;
      const parts = resolvePackageParts(pkg);
      if (parts.orderNumber) {
        const clean = parts.orderNumber.replace(/\D+/g, '').trim();
        if (clean.length >= 4) orderSet.add(clean);
      }
    }
    const dispatchByOrder = buildDispatchByOrderMap(manifests);
    const pending = [...orderSet].filter((ord) => !dispatchByOrder.get(ord)?.reference).length;
    return { total: orderSet.size, pending };
  }, [packages, manifests]);

  const groupedManifests = useMemo<ManifestGroup[]>(() => {
    const byManifest = new Map<string, ManifestShipment[]>();
    for (const item of manifests) {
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
      const manifestDate =
        latest.manifestDate ||
        items.find((entry) => Boolean(entry.manifestDate?.trim()))?.manifestDate ||
        '';
      groups.push({
        manifestNumber,
        manifestDate,
        source: latest.source,
        importedAt: latest.importedAt,
        items,
        totalExpectedPackages,
        matchedCount,
      });
    }

    return groups.sort(compareManifestGroupsByDate);
  }, [
    manifests,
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

      const nextState = buildEmailAnalysisState(res, item, {
        activeCommuneFilter,
        activeRecipientFilter,
        pdfBlobUrl,
      });
      if (res.ok && res.entriesAdded > 0) {
        toast.success('Envíos cargados', `${res.entriesAdded} envío(s) desde ${item.filename}`);
      }

      setAnalysisByKey((prev) => ({ ...prev, [key]: nextState }));
      persistAnalysisResult(item, nextState);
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
      if (added > 0 && config.apiUrl && !config.demo && online) {
        const cloud = await store.syncManifestsNow();
        syncedToSheets = cloud.syncedToSheets;
      }
      setManualTrackingByKey((prev) => ({ ...prev, [key]: '' }));
      setManualReferenceByKey((prev) => ({ ...prev, [key]: '' }));
      const manualNextState: EmailAnalysisState = {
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
      };
      setAnalysisByKey((prev) => ({
        ...prev,
        [key]: manualNextState,
      }));
      persistAnalysisResult(item, manualNextState);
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
          const { parseKnopDispatchPdf } = await import('../lib/knopDispatchPdf');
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
          const { parseCorreosManifestPdf } = await import('../lib/manifestPdf');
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
                        : online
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
                  <ManifestGmailFilterPanel
                    days={days}
                    sendersDraft={sendersDraft}
                    filterLocalOnly={filterLocalOnly}
                    communeOnlyMode={communeOnlyMode}
                    requireWordDraft={requireWordDraft}
                    activeRecipientFilter={activeRecipientFilter}
                    activeCommuneFilter={activeCommuneFilter}
                    sendersDirty={sendersDirty}
                    parsedDraftSendersCount={parsedDraftSenders.length}
                    savedSendersCount={savedSenders.length}
                    savingSenders={savingSenders}
                    onDaysChange={setDays}
                    onSendersDraftChange={setSendersDraft}
                    onFilterLocalOnlyChange={setFilterLocalOnly}
                    onCommuneOnlyModeChange={setCommuneOnlyMode}
                    onRequireWordDraftChange={setRequireWordDraft}
                    onSaveSenders={() => void saveSenders()}
                  />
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

        {candidateListOpen ? (
          <ManifestGmailCandidates
            candidateEmails={candidateEmails}
            candidateHasMore={candidateHasMore}
            candidateNotice={candidateNotice}
            hideAnalyzedEmails={hideAnalyzedEmails}
            analyzingKeys={analyzingKeys}
            expandedEmailKey={expandedEmailKey}
            manualTrackingByKey={manualTrackingByKey}
            manualReferenceByKey={manualReferenceByKey}
            savingManualKey={savingManualKey}
            activeCommuneFilter={activeCommuneFilter}
            syncingGmail={syncingGmail}
            parsingPdf={parsingPdf}
            getEffectiveAnalysis={getEffectiveAnalysis}
            onToggleHideAnalyzed={() => setHideAnalyzedEmails((prev) => !prev)}
            onCloseList={() => setCandidateListOpen(false)}
            onToggleExpandedEmail={setExpandedEmailKey}
            onAnalyzeEmail={(item, overrides) => void handleAnalyzeEmail(item, overrides)}
            onCopyReference={(val) => void copyReferenceText(val)}
            onManualTrackingChange={(key, value) =>
              setManualTrackingByKey((prev) => ({ ...prev, [key]: value }))
            }
            onManualReferenceChange={(key, value) =>
              setManualReferenceByKey((prev) => ({ ...prev, [key]: value }))
            }
            onSaveManualTracking={(item, analysis, code, ref) =>
              void handleSaveManualTracking(item, analysis, code, ref)
            }
          />
        ) : null}

        <ManifestBatchList
          groups={groupedManifests}
          expandedManifest={expandedManifest}
          onToggleExpand={setExpandedManifest}
          activeRecipientFilter={activeRecipientFilter}
          activeCommuneFilter={activeCommuneFilter}
          canDelete={canDelete}
          showSyncSheets={Boolean(!config.demo && config.apiUrl)}
          syncingSheets={syncingSheets}
          syncSheetsDisabled={!online || syncingGmail || parsingPdf}
          scannedShipments={scannedShipments}
          onSyncSheets={() => void handleSyncSheets()}
          onDeleteManifest={(group) => void deleteManifest(group)}
          onCopyReference={(ref) => void copyReferenceText(ref)}
          onSelectShipment={onSelectShipment}
          onCloseModal={onClose}
        />

        <KnopDispatchTable
          entries={dispatchEntries}
          canDelete={canDelete}
          onDelete={(manifestNumber) => void store.deleteManifestBatch(manifestNumber)}
        />
      </div>
    </Modal>
  );
}
