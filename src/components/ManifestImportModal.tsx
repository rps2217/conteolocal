import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode,
  FileText,
  FileUp,
  KeyRound,
  Link2,
  Mail,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { Toggle } from './ui/Toggle';
import { Input, Select } from './ui/Input';
import { useConfirm } from './ui/Confirm';
import { CodeViewerModal } from './CodeViewerModal';
import { useApp, store } from '../store/appStore';
import { parseCorreosManifestPdf } from '../lib/manifestPdf';
import { canDeleteSession, canManageConnection } from '../lib/permissions';
import { cn } from '../lib/cn';
import { copyText, formatDateTime, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import type { ManifestShipment } from '../types';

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

const DEFAULT_GMAIL_QUERY = 'Manifiesto has:attachment filename:pdf';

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
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(() => !config.gmailBridgeUrl?.trim());
  const [copyingBridge, setCopyingBridge] = useState(false);
  const [days, setDays] = useState('30');
  const [queryDraft, setQueryDraft] = useState(
    () => config.gmailManifestQuery || DEFAULT_GMAIL_QUERY,
  );
  const [bridgeUrlDraft, setBridgeUrlDraft] = useState(() => config.gmailBridgeUrl ?? '');
  const [bridgeTokenDraft, setBridgeTokenDraft] = useState(() => config.gmailBridgeToken ?? '');
  const [expandedManifest, setExpandedManifest] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [viewerModal, setViewerModal] = useState<{
    open: boolean;
    title: string;
    filename: string;
    url: string;
    subtitle?: string;
  } | null>(null);

  useEffect(() => {
    setBridgeUrlDraft(config.gmailBridgeUrl ?? '');
    setBridgeTokenDraft(config.gmailBridgeToken ?? '');
  }, [config.gmailBridgeUrl, config.gmailBridgeToken]);

  const bridgeScriptUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL ?? '/';
    return `${base}GmailBridge.gs`.replace(/\/+/g, '/').replace(':/', '://');
  }, []);

  const canDelete = canDeleteSession(config.role);
  const canEditBridge = canManageConnection(config.role);
  const gmailEnabled = Boolean(config.gmailManifestsEnabled);
  const hasBridgeUrl = Boolean((config.gmailBridgeUrl ?? '').trim());
  const isGmailReady = gmailEnabled && hasBridgeUrl && !config.demo && state.online;
  const bridgeDirty =
    bridgeUrlDraft.trim() !== (config.gmailBridgeUrl ?? '').trim() ||
    bridgeTokenDraft.trim() !== (config.gmailBridgeToken ?? '').trim();

  const groupedManifests = useMemo<ManifestGroup[]>(() => {
    const byManifest = new Map<string, ManifestShipment[]>();
    for (const item of state.manifests) {
      if (item.deletedAt) continue;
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
  }, [state.manifests, scannedShipments]);

  const totalLiveShipments = useMemo(
    () => groupedManifests.reduce((sum, g) => sum + g.items.length, 0),
    [groupedManifests],
  );

  const saveBridgeConfig = () => {
    if (!canEditBridge) return;
    store.updateConfig({
      gmailBridgeUrl: bridgeUrlDraft.trim(),
      gmailBridgeToken: bridgeTokenDraft.trim(),
    });
    toast.success('Puente Gmail guardado');
  };

  const copyBridgeScript = async () => {
    setCopyingBridge(true);
    try {
      const response = await fetch(bridgeScriptUrl);
      if (!response.ok) throw new Error('No se pudo cargar GmailBridge.gs.');
      const ok = await copyText(await response.text());
      if (!ok) throw new Error('El navegador no permitió copiar al portapapeles.');
      toast.success('GmailBridge.gs copiado', 'Pégalo en script.google.com en la cuenta de correo con los manifiestos.');
    } catch (caught) {
      toast.error('No se pudo copiar', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCopyingBridge(false);
    }
  };

  const runGmailSync = async (includeProcessed = false) => {
    if (bridgeDirty && canEditBridge) {
      store.updateConfig({
        gmailBridgeUrl: bridgeUrlDraft.trim(),
        gmailBridgeToken: bridgeTokenDraft.trim(),
      });
    }
    const cleanQuery = queryDraft.trim() || DEFAULT_GMAIL_QUERY;
    if (cleanQuery !== (config.gmailManifestQuery || DEFAULT_GMAIL_QUERY)) {
      store.updateConfig({
        gmailManifestQuery: cleanQuery === DEFAULT_GMAIL_QUERY ? undefined : cleanQuery,
      });
    }
    setStatusMessage(null);
    setSyncingGmail(true);
    try {
      const result = await store.syncManifestsFromGmail({
        q: cleanQuery,
        days: Number(days) || 30,
        includeProcessed,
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
        const text = `Se decodificaron ${formatNumber(result.entries)} envíos desde ${formatNumber(result.files)} PDF y se guardaron en la hoja CONTEO_MANIFIESTOS.${extra}`;
        setStatusMessage({ tone: 'ok', text });
        toast.success('Manifiestos actualizados', text);
      } else if (result.files === 0) {
        const text =
          result.skippedProcessed > 0
            ? `Sin PDFs nuevos (${result.skippedProcessed} correos recientes ya estaban procesados).`
            : 'No se encontraron PDFs de manifiestos en ese rango de búsqueda.';
        setStatusMessage({ tone: 'warn', text });
        toast.info('Sin manifiestos nuevos', text);
      } else {
        const warningText = result.warnings[0] ? ` · ${result.warnings[0]}` : '';
        const text = `Se revisaron ${result.files} PDF(s), sin envíos nuevos por agregar${warningText}`;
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
      for (const file of Array.from(files)) {
        try {
          const bytes = await file.arrayBuffer();
          const parsed = await parseCorreosManifestPdf(bytes, {
            source: 'pdf',
            filename: file.name,
            importedAt: Date.now(),
          });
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
        const text = `${formatNumber(added)} envíos cargados desde ${files.length} PDF${files.length === 1 ? '' : 's'} y listos para compartir con todos los equipos.`;
        setStatusMessage({ tone: 'ok', text });
        toast.success('PDF leído correctamente', text);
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
              : `${formatNumber(groupedManifests.length)} ${groupedManifests.length === 1 ? 'manifiesto' : 'manifiestos'} · ${formatNumber(totalLiveShipments)} envíos en memoria`}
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

          {/* Lectura opcional de Gmail (script independiente GmailBridge.gs + interruptor) */}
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
                  Bandeja Gmail (opcional)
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
                      ? 'Falta URL'
                      : config.demo
                        ? 'Modo demo'
                        : state.online
                          ? 'Activo'
                          : 'Sin red'}
                </Badge>
              </div>

              <div className="rounded-xl border border-line bg-surface px-3 py-0.5">
                <Toggle
                  checked={gmailEnabled}
                  onChange={(next) => {
                    store.updateConfig({ gmailManifestsEnabled: next });
                    if (next && !hasBridgeUrl) setSetupOpen(true);
                  }}
                  label="Habilitar búsqueda en Gmail"
                  description="Script separado de Code.gs. Si está apagado, no toca ni pide permisos de correo."
                />
              </div>
            </div>

            {gmailEnabled ? (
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
                  <button
                    type="button"
                    onClick={() => setSetupOpen((prev) => !prev)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-muted transition hover:text-ink"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Conector</span>
                  </button>
                </div>

                {optionsOpen ? (
                  <div className="grid gap-2.5 rounded-xl border border-line bg-surface p-3 sm:grid-cols-[120px_1fr]">
                    <Select
                      label="Antigüedad"
                      value={days}
                      onChange={setDays}
                      options={[
                        { value: '7', label: 'Últimos 7 días' },
                        { value: '30', label: 'Últimos 30 días' },
                        { value: '90', label: 'Últimos 90 días' },
                      ]}
                    />
                    <Input
                      label="Búsqueda en Gmail"
                      value={queryDraft}
                      onChange={(event) => setQueryDraft(event.target.value)}
                      placeholder={DEFAULT_GMAIL_QUERY}
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2 pt-1 text-xs text-muted">
                <p>
                  Tus conteos y bultos operan normal con <span className="font-mono text-ink">Code.gs</span>. Si quieres inspeccionar o preparar el lector independiente de Gmail, puedes verlo o descargarlo aquí:
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      setViewerModal({
                        open: true,
                        title: 'Código de GmailBridge.gs',
                        filename: 'GmailBridge.gs',
                        url: bridgeScriptUrl,
                        subtitle:
                          'Script independiente para leer PDFs de manifiestos en Gmail sin requerir permisos de correo en tu planilla principal.',
                      })
                    }
                    icon={<FileCode className="h-4 w-4" />}
                  >
                    Ver código
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={copyingBridge}
                    onClick={() => void copyBridgeScript()}
                    icon={<Copy className="h-4 w-4" />}
                  >
                    Copiar
                  </Button>
                  <a
                    href={bridgeScriptUrl}
                    download="GmailBridge.gs"
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-2"
                  >
                    <Download className="h-4 w-4" />
                    Descargar
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>

        {gmailEnabled ? (
          <div className="space-y-2.5 rounded-2xl border border-line bg-surface p-3.5">
            <div className="border-b border-line pb-1">
              <Toggle
                checked={Boolean(config.autoImportGmailManifests)}
                onChange={(autoImportGmailManifests) =>
                  store.updateConfig({ autoImportGmailManifests })
                }
                icon={<Mail className="h-4 w-4 text-brand" />}
                label="Auto-importar desde Gmail al sincronizar (solo PC oficina)"
                description="Al presionar Sincronizar o en sincronización automática revisa Gmail en segundo plano sin afectar el resto de la app."
              />
            </div>

            <button
              type="button"
              onClick={() => setSetupOpen((prev) => !prev)}
              className="flex w-full items-center justify-between text-xs font-bold text-ink"
            >
              <span>Configuración del lector independiente (GmailBridge.gs)</span>
              {setupOpen ? (
                <ChevronUp className="h-4 w-4 text-muted" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted" />
              )}
            </button>

            {setupOpen ? (
              <div className="space-y-3 pt-1">
                <p className="text-xs leading-relaxed text-muted">
                  Este pequeño script se crea aparte en{' '}
                  <span className="font-mono text-ink">script.google.com</span> con la cuenta de
                  correo donde llegan los manifiestos. Así tu planilla principal (
                  <span className="font-mono">Code.gs</span>) nunca pide permisos de correo.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      setViewerModal({
                        open: true,
                        title: 'Código de GmailBridge.gs',
                        filename: 'GmailBridge.gs',
                        url: bridgeScriptUrl,
                        subtitle:
                          'Script independiente para leer PDFs adjuntos en Gmail sin pedir permisos de correo en tu planilla.',
                      })
                    }
                    icon={<FileCode className="h-4 w-4" />}
                  >
                    Ver código
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={copyingBridge}
                    onClick={() => void copyBridgeScript()}
                    icon={<Copy className="h-4 w-4" />}
                  >
                    Copiar GmailBridge.gs
                  </Button>
                  <a
                    href={bridgeScriptUrl}
                    download="GmailBridge.gs"
                    className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-2"
                  >
                    <Download className="h-4 w-4" />
                    Descargar
                  </a>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Input
                    label="URL /exec de GmailBridge"
                    value={bridgeUrlDraft}
                    onChange={(event) => setBridgeUrlDraft(event.target.value)}
                    disabled={!canEditBridge}
                    placeholder="https://script.google.com/macros/s/…/exec"
                    icon={<Link2 className="h-4 w-4" />}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <Input
                    label="Token de GmailBridge"
                    value={bridgeTokenDraft}
                    onChange={(event) => setBridgeTokenDraft(event.target.value)}
                    disabled={!canEditBridge}
                    placeholder="Token generado por configurarGmail()"
                    icon={<KeyRound className="h-4 w-4" />}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!bridgeDirty || !canEditBridge}
                    onClick={saveBridgeConfig}
                    icon={<Save className="h-4 w-4" />}
                  >
                    Guardar conector Gmail
                  </Button>
                </div>
              </div>
            ) : null}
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
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted">
              Manifiestos cargados ({formatNumber(groupedManifests.length)})
            </h3>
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

      {viewerModal ? (
        <CodeViewerModal
          open={viewerModal.open}
          onClose={() => setViewerModal(null)}
          title={viewerModal.title}
          subtitle={viewerModal.subtitle}
          filename={viewerModal.filename}
          url={viewerModal.url}
        />
      ) : null}
    </Modal>
  );
}
