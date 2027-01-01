import type { ManifestShipment } from '../types';

export interface LabelOcrResult {
  reference: string;
  orderNumber: string;
  pedidoNumber: string;
  containerCode?: string;
  boxNumber?: number;
  expectedPackages: number;
  shipment: string;
  recipient: string;
  commune: string;
  notes: string;
}

export async function compressLabelImage(
  file: File,
  maxEdgePx = 1600,
  quality = 0.84,
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo abrir la imagen seleccionada.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxEdgePx / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo preparar la imagen para leerla.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/i, '');
    return {
      base64,
      mimeType: 'image/jpeg',
      previewUrl: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function analyzeShipmentLabelPhoto(payload: {
  imageBase64: string;
  mimeType: string;
  shipment?: string;
}): Promise<{ ok: true; result: LabelOcrResult } | { ok: false; error: string }> {
  try {
    const response = await fetch('/api/label-ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => null)) as
      | { ok?: boolean; result?: LabelOcrResult; error?: string }
      | null;
    if (!response.ok || !data?.ok || !data.result) {
      return {
        ok: false,
        error: data?.error || 'No se pudo analizar la fotografía de la etiqueta.',
      };
    }
    return { ok: true, result: data.result };
  } catch (caught) {
    return {
      ok: false,
      error: caught instanceof Error ? caught.message : 'Error de conexión al analizar la foto.',
    };
  }
}

export function buildLabelManifestEntry(input: {
  shipment: string;
  reference: string;
  expectedPackages?: number;
  recipient?: string;
  commune?: string;
  importedAt?: number;
}): ManifestShipment | null {
  const cleanShipment = input.shipment.replace(/\D+/g, '').trim();
  const cleanRef = input.reference.trim().toUpperCase();
  if (!cleanShipment || !cleanRef) return null;

  const expected =
    input.expectedPackages && Number.isFinite(input.expectedPackages) && input.expectedPackages >= 1
      ? Math.min(999, Math.floor(input.expectedPackages))
      : 1;

  return {
    id: `mf_lbl_${cleanShipment}`,
    manifestNumber: `ETIQUETA-${cleanShipment.slice(-6)}`,
    manifestDate: '',
    recipient: input.recipient?.trim() || 'FARMACIAS KNOP LOCAL 121',
    ...(input.commune?.trim() ? { commune: input.commune.trim() } : {}),
    reference: cleanRef,
    shipment: cleanShipment,
    expectedPackages: expected,
    source: 'manual',
    importedAt: input.importedAt ?? Date.now(),
  };
}
