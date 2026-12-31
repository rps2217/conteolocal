import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ImagePlus,
  Loader2,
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
import { store } from '../../store/appStore';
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

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<LabelOcrResult | null>(null);

  const [referenceDraft, setReferenceDraft] = useState('');
  const [expectedDraft, setExpectedDraft] = useState('');
  const [recipientDraft, setRecipientDraft] = useState('');
  const [communeDraft, setCommuneDraft] = useState('');

  useEffect(() => {
    if (!open || !target) return;
    setPreviewUrl(null);
    setAnalyzing(false);
    setSaving(false);
    setError(null);
    setOcrResult(null);
    setReferenceDraft(target.currentReference ?? '');
    setExpectedDraft(target.currentExpected > 1 ? String(target.currentExpected) : '');
    setRecipientDraft('');
    setCommuneDraft('');
  }, [open, target]);

  if (!target) return null;

  const handleSelectedFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setOcrResult(null);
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
      else if (res.orderNumber && !referenceDraft) setReferenceDraft(res.orderNumber);
      if (res.expectedPackages >= 1) setExpectedDraft(String(res.expectedPackages));
      if (res.recipient) setRecipientDraft(res.recipient);
      if (res.commune) setCommuneDraft(res.commune);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo procesar la foto.');
    } finally {
      setAnalyzing(false);
    }
  };

  const trackingMismatch =
    Boolean(ocrResult?.shipment) &&
    ocrResult!.shipment.length >= 8 &&
    target.shipment.length >= 8 &&
    !ocrResult!.shipment.includes(target.shipment) &&
    !target.shipment.includes(ocrResult!.shipment);

  const handleSave = async () => {
    const cleanRef = referenceDraft.trim();
    const parsedExpected = Number.parseInt(expectedDraft.trim(), 10);
    const hasExpected = Number.isFinite(parsedExpected) && parsedExpected >= 1;

    if (!cleanRef && !hasExpected) {
      toast.warning(
        'Falta información',
        'Ingresa al menos una referencia o la cantidad total de bultos.',
      );
      return;
    }

    setSaving(true);
    try {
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Foto de etiqueta"
      subtitle={`Envío ${target.shipment} · extracción opcional de referencia`}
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
            disabled={analyzing || (!referenceDraft.trim() && !expectedDraft.trim())}
            icon={<Save className="h-4 w-4" />}
          >
            Guardar datos
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-muted">
          Toma una sola foto nítida de una etiqueta de este envío para leer su{' '}
          <strong className="text-ink">referencia</strong> y total de bultos (ej.{' '}
          <span className="font-mono text-ink">1/16</span>). Los datos exactos del código de
          barras pisteado no se modifican.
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
          <div className="space-y-1.5 rounded-xl border border-success/30 bg-success-soft/50 px-3.5 py-2.5 text-xs text-ink">
            <p className="flex items-center gap-1.5 font-semibold text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Lectura completada — revisa y confirma</span>
            </p>
            {ocrResult.notes ? <p className="text-muted">{ocrResult.notes}</p> : null}
            {ocrResult.orderNumber || ocrResult.pedidoNumber ? (
              <p className="text-muted">
                {ocrResult.orderNumber ? (
                  <>
                    Orden detectada:{' '}
                    <span className="font-mono font-semibold text-ink">
                      {ocrResult.orderNumber}
                    </span>
                  </>
                ) : null}
                {ocrResult.orderNumber && ocrResult.pedidoNumber ? ' · ' : null}
                {ocrResult.pedidoNumber ? (
                  <>
                    Pedido detectado:{' '}
                    <span className="font-mono font-semibold text-ink">
                      {ocrResult.pedidoNumber}
                    </span>
                  </>
                ) : null}
              </p>
            ) : null}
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
          <ReferenceGmailLinks reference={referenceDraft.trim()} label="Vista previa Gmail:" />
        ) : null}
      </div>
    </Modal>
  );
}
