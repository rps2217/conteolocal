import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Mail,
  MailSearch,
  Save,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import {
  analyzeShipmentLabelPhoto,
  buildLabelManifestEntry,
  compressLabelImage,
  type LabelOcrResult,
} from '../../lib/labelOcr';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildGmailSearchUrl,
  formatContainerShort,
  resolvePackageParts,
} from '../../lib/packages';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import { toast } from '../../lib/toast';

export interface LabelPhotoTarget {
  shipment: string;
  currentExpected: number;
  currentReference?: string;
}

interface LabelPhotoModalProps {
  open: boolean;
  target: LabelPhotoTarget | null;
  onClose: () => void;
}

export function LabelPhotoModal({ open, target, onClose }: LabelPhotoModalProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const appState = useAppSelector(
    (s) => ({
      config: s.config,
      packages: s.packages,
      manifests: s.manifests,
    }),
    shallowEqual,
  );

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [lookingUpInvoice, setLookingUpInvoice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<LabelOcrResult | null>(null);

  const [referenceDraft, setReferenceDraft] = useState('');
  const [expectedDraft, setExpectedDraft] = useState('');
  const [orderDraft, setOrderDraft] = useState('');
  const [containerDraft, setContainerDraft] = useState('');
  const [pedidoDraft, setPedidoDraft] = useState('');
  const [recipientDraft, setRecipientDraft] = useState('');
  const [communeDraft, setCommuneDraft] = useState('');
  const [invoiceFeedback, setInvoiceFeedback] = useState<string | null>(null);

  const gmailBridgeEnabled = Boolean(
    appState.config.gmailManifestsEnabled && (appState.config.gmailBridgeUrl ?? '').trim(),
  );

  useEffect(() => {
    if (!open || !target) return;
    setPreviewUrl(null);
    setAnalyzing(false);
    setLookingUpInvoice(false);
    setSaving(false);
    setError(null);
    setOcrResult(null);
    setReferenceDraft(target.currentReference ?? '');
    setExpectedDraft(target.currentExpected > 1 ? String(target.currentExpected) : '');
    setOrderDraft('');
    setContainerDraft('');
    setPedidoDraft('');
    setRecipientDraft('');
    setCommuneDraft('');
    setInvoiceFeedback(null);
  }, [open, target]);

  const matchedDispatch = useMemo(() => {
    const cleanOrder = orderDraft.replace(/\D+/g, '').trim();
    const cleanContainer = containerDraft.replace(/\D+/g, '').trim();
    if (!cleanOrder && !cleanContainer) return null;
    if (cleanOrder) {
      const byOrder = buildDispatchByOrderMap(appState.manifests);
      const found = byOrder.get(cleanOrder);
      if (found) return found;
    }
    if (cleanContainer) {
      const byContainer = buildDispatchByContainerMap(appState.manifests);
      const found = byContainer.get(cleanContainer) ?? byContainer.get(cleanContainer.replace(/^00/, ''));
      if (found) return found;
    }
    return null;
  }, [appState.manifests, containerDraft, orderDraft]);

  if (!target) return null;

  const cleanOrder = orderDraft.replace(/\D+/g, '').trim();
  const cleanPedido = pedidoDraft.replace(/\D+/g, '').trim();
  const cleanContainer = containerDraft.replace(/\D+/g, '').trim();

  const handleSelectedFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setOcrResult(null);
    setInvoiceFeedback(null);
    setAnalyzing(true);
    try {
      const compressed = await compressLabelImage(file);
      setPreviewUrl(compressed.previewUrl);

      const response = await analyzeShipmentLabelPhoto({
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
        shipment: target.shipment,
      });

      if (!response.ok) {
        setError(response.error);
        return;
      }

      const res = response.result;
      setOcrResult(res);
      if (res.reference) setReferenceDraft(res.reference);
      if (res.orderNumber) setOrderDraft(res.orderNumber);
      if (res.pedidoNumber) setPedidoDraft(res.pedidoNumber);
      if (res.containerCode) setContainerDraft(res.containerCode);
      if (res.expectedPackages >= 1) setExpectedDraft(String(res.expectedPackages));
      if (res.recipient) setRecipientDraft(res.recipient);
      if (res.commune) setCommuneDraft(res.commune);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo procesar la foto.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleLookupInvoice = async () => {
    if (lookingUpInvoice || (!cleanOrder && !cleanContainer)) return;
    setLookingUpInvoice(true);
    setInvoiceFeedback(null);
    try {
      const res = await store.syncOrderDispatchesFromGmail({
        targetOrders: cleanOrder ? [cleanOrder] : [],
        targetContainers: cleanContainer ? [cleanContainer] : [],
        includeMatched: true,
      });
      if (!res.ok) {
        setInvoiceFeedback(res.message ?? 'No se pudo consultar GmailBridge.');
        return;
      }
      if (res.invoices.length > 0) {
        const summary = res.invoices
          .map((item) =>
            item.invoices.length > 0
              ? `Ord. ${item.orderNumber} → Fact. ${item.invoices.join(', ')}`
              : `Ord. ${item.orderNumber} encontrada`,
          )
          .join(' · ');
        setInvoiceFeedback(`Coincidencia encontrada: ${summary}`);
        toast.success('Factura encontrada', summary);
      } else {
        setInvoiceFeedback(
          'Sin factura aún en el correo de Knop para esa Orden/Contenedor. Puedes buscarla directo en Gmail abajo.',
        );
      }
    } finally {
      setLookingUpInvoice(false);
    }
  };

  const trackingMismatch =
    Boolean(ocrResult?.shipment) &&
    ocrResult!.shipment.length >= 8 &&
    target.shipment.length >= 8 &&
    !ocrResult!.shipment.includes(target.shipment) &&
    !target.shipment.includes(ocrResult!.shipment);

  const canSave = Boolean(
    referenceDraft.trim() || expectedDraft.trim() || cleanOrder || cleanContainer,
  );

  const handleSave = async () => {
    const cleanRef = referenceDraft.trim();
    const parsedExpected = Number.parseInt(expectedDraft.trim(), 10);
    const hasExpected = Number.isFinite(parsedExpected) && parsedExpected >= 1;

    if (!cleanRef && !hasExpected && !cleanOrder && !cleanContainer) {
      toast.warning(
        'Falta información',
        'Ingresa una referencia, orden Knop, contenedor SSCC o el total de bultos.',
      );
      return;
    }

    setSaving(true);
    try {
      const shipmentPackages = appState.packages
        .filter((pkg) => !pkg.deletedAt && resolvePackageParts(pkg).shipment === target.shipment)
        .sort((a, b) => a.createdAt - b.createdAt);

      const boxNum = ocrResult?.boxNumber && ocrResult.boxNumber >= 1 ? ocrResult.boxNumber : null;
      const boxMatch = boxNum
        ? shipmentPackages.find(
            (pkg) => Number.parseInt(resolvePackageParts(pkg).packageNumber ?? '0', 10) === boxNum,
          )
        : undefined;

      if (cleanOrder && shipmentPackages.length > 0) {
        const orderTarget =
          boxMatch && !resolvePackageParts(boxMatch).orderNumber
            ? boxMatch
            : shipmentPackages.find((pkg) => !resolvePackageParts(pkg).orderNumber) ??
              shipmentPackages[0];
        await store.linkPackageOrder(orderTarget.id, cleanOrder);
      }

      if (cleanContainer && shipmentPackages.length > 0) {
        const containerTarget =
          boxMatch && !resolvePackageParts(boxMatch).containerCode
            ? boxMatch
            : shipmentPackages.find((pkg) => !resolvePackageParts(pkg).containerCode);
        if (containerTarget) {
          await store.linkPackageContainer(containerTarget.id, cleanContainer);
        }
      }

      if (cleanRef) {
        const entry = buildLabelManifestEntry({
          shipment: target.shipment,
          reference: cleanRef,
          expectedPackages: hasExpected ? parsedExpected : target.currentExpected,
          recipient: recipientDraft,
          commune: communeDraft,
        });
        if (entry) {
          await store.importManifestEntries([entry]);
        }
      }

      if (hasExpected) {
        store.savePackageShipmentExpected(target.shipment, parsedExpected);
      }

      toast.success(
        'Datos de etiqueta guardados',
        [
          cleanOrder ? `Ord. ${cleanOrder}` : '',
          cleanContainer ? `Cont. ${formatContainerShort(cleanContainer)}` : '',
          cleanRef ? `Ref. ${cleanRef}` : '',
          hasExpected ? `Total: ${parsedExpected} bultos` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      onClose();
    } catch (caught) {
      toast.error(
        'No se pudo guardar',
        caught instanceof Error ? caught.message : 'Intenta nuevamente.',
      );
    } finally {
      setSaving(false);
    }
  };

  const gmailChips = [
    cleanOrder ? { key: 'ord', label: `Ord. ${cleanOrder}`, query: cleanOrder } : null,
    cleanPedido ? { key: 'ped', label: `Ped. ${cleanPedido}`, query: cleanPedido } : null,
    cleanContainer
      ? {
          key: 'sscc',
          label: `SSCC ${formatContainerShort(cleanContainer)}`,
          query: cleanContainer.replace(/^00/, ''),
        }
      : null,
  ].filter((x): x is { key: string; label: string; query: string } => x !== null);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Foto de etiqueta"
      subtitle={`Envío ${target.shipment} · CorreosChile o Preparación Knop`}
      icon={<Camera className="h-5 w-5" />}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            onClick={() => void handleSave()}
            loading={saving}
            disabled={analyzing || !canSave}
            icon={<Save className="h-4 w-4" />}
          >
            Guardar datos
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-muted">
          Toma una foto nítida de una etiqueta de <strong className="text-ink">CorreosChile</strong>{' '}
          (referencia y total de bultos, ej. <span className="font-mono text-ink">1/16</span>) o de{' '}
          <strong className="text-ink">Preparación de Knop Laboratorios</strong> (Orden, Pedido y
          SSCC para cruzar facturas en Gmail). Los códigos de barras escaneados no se sobrescriben.
        </p>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={previewUrl ? 'secondary' : 'primary'}
            onClick={() => cameraInputRef.current?.click()}
            disabled={analyzing}
            icon={<Camera className="h-4 w-4" />}
          >
            {previewUrl ? 'Tomar otra foto' : 'Tomar foto'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={analyzing}
            icon={<ImagePlus className="h-4 w-4" />}
          >
            Subir imagen
          </Button>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void handleSelectedFile(file);
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void handleSelectedFile(file);
            }}
          />
        </div>

        {previewUrl ? (
          <div className="overflow-hidden rounded-xl border border-line bg-surface-2">
            <img
              src={previewUrl}
              alt={`Etiqueta del envío ${target.shipment}`}
              className="max-h-56 w-full object-contain"
            />
          </div>
        ) : null}

        {analyzing ? (
          <div className="flex items-center gap-2 rounded-xl border border-brand/30 bg-brand-soft/60 px-3.5 py-2.5 text-xs font-semibold text-brand-strong dark:text-brand">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Leyendo etiqueta…</span>
          </div>
        ) : null}

        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {ocrResult ? (
          <div className="space-y-1 rounded-xl border border-success/30 bg-success-soft/50 px-3.5 py-2.5 text-xs text-ink">
            <p className="flex items-center gap-1.5 font-semibold text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Lectura completada — revisa y confirma</span>
            </p>
            {ocrResult.notes ? <p className="text-muted">{ocrResult.notes}</p> : null}
          </div>
        ) : null}

        {trackingMismatch ? (
          <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Atención: en la foto se leyó el seguimiento{' '}
              <strong className="font-mono">{ocrResult!.shipment}</strong>, distinto a{' '}
              <strong className="font-mono">{target.shipment}</strong>. Verifica que la foto
              corresponda a este envío antes de guardar.
            </span>
          </div>
        ) : null}

        {/* Campos de etiqueta Knop Laboratorios (cruce con facturas) */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Orden Knop"
            value={orderDraft}
            onChange={(event) => setOrderDraft(event.target.value.replace(/\D/g, '').slice(0, 12))}
            placeholder="Ej. 257786"
            inputMode="numeric"
          />
          <Input
            label="Contenedor SSCC (opcional)"
            value={containerDraft}
            onChange={(event) =>
              setContainerDraft(event.target.value.replace(/\D/g, '').slice(0, 22))
            }
            placeholder="Ej. 00678025500004204140"
            inputMode="numeric"
          />
        </div>

        {/* Cruce inmediato de factura (local o vía GmailBridge) */}
        {matchedDispatch?.reference ? (
          <div className="space-y-1.5 rounded-xl border border-success/35 bg-success-soft/45 px-3.5 py-2.5 text-xs">
            <p className="font-semibold text-success">
              Factura ya cruzada en la app: <span className="font-mono">{matchedDispatch.reference}</span>
            </p>
            <ReferenceGmailLinks reference={matchedDispatch.reference} label="Abrir en Gmail:" />
          </div>
        ) : gmailChips.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold text-muted">
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span>Buscar factura en Gmail:</span>
              </span>
              {gmailChips.map((chip) => (
                <a
                  key={chip.key}
                  href={buildGmailSearchUrl(chip.query)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink transition hover:border-brand/50 hover:bg-brand-soft/60 hover:text-brand-strong dark:hover:text-brand"
                >
                  {chip.label}
                </a>
              ))}
            </div>
            {gmailBridgeEnabled && (cleanOrder || cleanContainer) ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={lookingUpInvoice}
                  onClick={() => void handleLookupInvoice()}
                  icon={<MailSearch className="h-3.5 w-3.5 text-brand" />}
                >
                  Buscar factura en correo Knop
                </Button>
                {invoiceFeedback ? (
                  <span className="text-[11px] text-muted">{invoiceFeedback}</span>
                ) : null}
              </div>
            ) : invoiceFeedback ? (
              <p className="text-[11px] text-muted">{invoiceFeedback}</p>
            ) : null}
          </div>
        ) : null}

        {/* Campos de etiqueta CorreosChile */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Referencia / Folio"
            value={referenceDraft}
            onChange={(event) => setReferenceDraft(event.target.value)}
            placeholder="Ej. 597871 o RT2496/1299991"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <Input
            label="Total de bultos (guía)"
            value={expectedDraft}
            onChange={(event) => setExpectedDraft(event.target.value.replace(/\D/g, '').slice(0, 3))}
            placeholder="Ej. 16 (de 1/16)"
            inputMode="numeric"
          />
        </div>

        {referenceDraft.trim() ? (
          <ReferenceGmailLinks reference={referenceDraft.trim()} label="Vista previa Gmail ref.:" />
        ) : null}
      </div>
    </Modal>
  );
}
