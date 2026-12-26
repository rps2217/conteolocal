import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cloud,
  FileText,
  FileUp,
  Mail,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { Input, Select } from './ui/Input';
import { useConfirm } from './ui/Confirm';
import { useApp, store } from '../store/appStore';
import { dbGetAll } from '../lib/db';
import { matchesManifestTarget, parseCorreosManifestPdf } from '../lib/manifestPdf';
import {
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
} from '../lib/storage';
import { canDeleteSession } from '../lib/permissions';
import { cn } from '../lib/cn';
import { formatDateTime, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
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

  const [syncingGmail, setSyncingGmail] = useState(false);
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

  const groupedManifests = useMemo<ManifestGroup[]>(() => {
    const byManifest = new Map<string, ManifestShipment[]>();
    for (const item of state.manifests) {
      if (item.deletedAt) continue;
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
    setSyncingGmail(true);
    try {
      const result = await store.syncManifestsFromGmail({
        q: cleanQuery,
        days: Number(days) || 60,
        includeProcessed,
        ignoreTargetFilter: !filterLocalOnly,
        silent: false,
      });

      if (!result.ok) {
        setStatusMessage({
          tone: 'error',
          text: result.message || 'No se pudo consultar Gmail.',
        });
        return;
      }

      if (result.entries > 0) {
        const extra = result.hasMore
          ? ' Hay más correos en el rango: vuelve a presionar para traer el siguiente lote.'
          : '';
        if (result.missingManifestsBackend) {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos desde ${formatNumber(result.files)} PDF en este equipo, pero Code.gs en Google Sheets necesita actualizarse a v1.6.1 para compartirlos en CONTEO_MANIFIESTOS.`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Falta actualizar Code.gs', text);
        } else if (!result.syncedToSheets) {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos en este equipo (${formatNumber(result.pendingManifests ?? 0)} pendientes de subir a Google Sheets).`;
          setStatusMessage({ tone: 'warn', text });
          toast.warning('Pendiente de subir a Sheets', text);
        } else {
          const text = `Se decodificaron ${formatNumber(result.entries)} envíos desde ${formatNumber(result.files)} PDF y se guardaron en CONTEO_MANIFIESTOS.${extra}`;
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
          text = `Se revisaron ${formatNumber(result.files)} PDF(s): los ${formatNumber(result.alreadyLoadedRows)} envío(s) coincidentes ya estaban cargados.${warningText}`;
        } else if (result.filteredOutRows > 0 && result.matchedRows === 0 && filterLocalOnly && targetLabel) {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s) (${formatNumber(result.totalRowsDetected)} filas detectadas), pero ninguna coincide con «${targetLabel}».${sampleStr} Si quieres importar todos los locales para revisar, abre «Filtro» y desmarca «Filtrar solo mi local».${warningText}`;
        } else if (result.alreadyLoadedRows > 0 && result.filteredOutRows > 0) {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s): ${formatNumber(result.alreadyLoadedRows)} envío(s) de tu local ya estaban cargados y ${formatNumber(result.filteredOutRows)} eran de otros destinatarios.${sampleStr}${warningText}`;
        } else if (result.unrecognizedFiles.length > 0 || result.totalRowsDetected === 0) {
          const filesHint =
            result.unrecognizedFiles.length > 0
              ? ` (${result.unrecognizedFiles.join(', ')})`
              : result.reviewedFiles.length > 0
                ? ` (${result.reviewedFiles.slice(0, 3).join(', ')})`
                : '';
          text = `Se revisaron ${formatNumber(result.files)} PDF(s)${filesHint}, pero no se reconoció la tabla de CorreosChile o no contenían códigos Code-128.${warningText}`;
        } else {
          text = `Se revisaron ${formatNumber(result.files)} PDF(s), sin envíos nuevos por agregar${warningText}`;
        }
        setStatusMessage({ tone: 'warn', text });
      }

      if (result.warnings.length > 0 && result.entries > 0) {
        toast.warning('Revisa advertencias en PDF', result.warnings[0]);
      }
    } finally {
      setSyncingGmail(false);
    }
  };

  const handleUploadPdf = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setStatusMessage(null);
    setParsingPdf(true);
    try {
      const allEntries: ManifestShipment[] = [];
      const warnings: string[] = [];
      let totalRowsDetected = 0;
      const sampleUnmatched = new Set<string>();
      for (const file of Array.from(files)) {
        try {
          const bytes = await file.arrayBuffer();
          const parsed = await parseCorreosManifestPdf(bytes, {
            source: 'pdf',
            filename: file.name,
            importedAt: Date.now(),
            recipientFilter: filterLocalOnly ? config.manifestFilterRecipient : '',
            communeFilter: filterLocalOnly ? config.manifestFilterCommune : '',
          });
          totalRowsDetected += parsed.rowsDetected;
          for (const sample of parsed.sampleUnmatched) {
            if (sampleUnmatched.size < 3) {
              sampleUnmatched.add(
                sample.commune ? `${sample.recipient} (${sample.commune})` : sample.recipient,
              );
            }
          }
          allEntries.push(...parsed.entries);
          warnings.push(...parsed.warnings);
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
        const text = `El PDF se leyó (${totalRowsDetected} filas), pero ninguna corresponde a ${filterLabel}.${sampleText}`;
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin coincidencias para el local', text);
      } else {
        const text =
          warnings[0] ||
          'Los envíos de ese PDF ya estaban registrados o no contenían códigos de barras válidos.';
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin cambios nuevos', text);
      }
    } finally {
      setParsingPdf(false);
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
                disabled={syncingGmail}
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
                  ? 'Busca PDFs de CorreosChile adjuntos en Gmail y los guarda en CONTEO_MANIFIESTOS.'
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
                    disabled={!isGmailReady || parsingPdf}
                    onClick={() => void runGmailSync(false)}
                    icon={<RefreshCw className="h-4 w-4" />}
                  >
                    Traer nuevos de Gmail
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!isGmailReady || syncingGmail || parsingPdf}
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
                  <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3">
                    <div className="grid gap-2.5 sm:grid-cols-[135px_1fr]">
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
                    <div className="space-y-1.5 border-t border-line/70 pt-2">
                      {activeRecipientFilter || activeCommuneFilter ? (
                        <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                          <input
                            type="checkbox"
                            checked={filterLocalOnly}
                            onChange={(event) => setFilterLocalOnly(event.target.checked)}
                            className="mt-0.5 h-3.5 w-3.5 accent-brand"
                          />
                          <span>
                            Filtrar solo{' '}
                            <strong>
                              {[activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ')}
                            </strong>{' '}
                            <span className="text-muted">
                              (desmarca para traer todos los locales del PDF)
                            </span>
                          </span>
                        </label>
                      ) : null}
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={requireWordDraft}
                          onChange={(event) => setRequireWordDraft(event.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-brand"
                        />
                        <span>
                          Exigir palabra «manifiesto» en asunto o texto del correo{' '}
                          <span className="text-muted">
                            (déjalo desmarcado para incluir correos con adjuntos tipo Manifiesto_fecha.pdf)
                          </span>
                        </span>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-muted">
                        {sendersDirty
                          ? `${parsedDraftSenders.length} correo(s) o regla listos para guardar en este equipo`
                          : `Guardado en este equipo (${savedSenders.length} remitentes activos)`}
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
            {statusMessage.tone !== 'ok' && (
              <div className="pt-0.5">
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
                  <RefreshCw className="h-3 w-3 inline" /> Forzar recarga limpia de la aplicación
                </button>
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
                                    {item.reference || '—'}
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
      </div>
    </Modal>
  );
}
