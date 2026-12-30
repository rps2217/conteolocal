import * as zxingNs from '@zxing/library';
import { loadPdfJs } from './pdfjsClient';
import { matchesManifestTarget, normalizeManifestMatchText } from './manifestText';
import type { ManifestShipment } from '../types';

const zxing = (
  'BinaryBitmap' in zxingNs
    ? zxingNs
    : ((Reflect.get(zxingNs, 'default') as typeof zxingNs | undefined) ?? zxingNs)
) as typeof zxingNs;

const {
  BinaryBitmap,
  Code128Reader,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatOneDReader,
  RGBLuminanceSource,
} = zxing;

export interface VisionOcrEntry {
  rowNumber: number;
  recipient: string;
  commune: string;
  reference: string;
  shipment: string;
  expectedPackages: number;
}

export interface VisionOcrResult {
  isManifest: boolean;
  documentType: string;
  manifestNumber: string;
  manifestDate: string;
  hasTargetCommune: boolean;
  summary: string;
  decodedBarcodes: string[];
  totalEntriesDetected: number;
  entries: ManifestShipment[];
  communeOnlyMatches: Array<{
    rowNumber?: number;
    recipient: string;
    commune: string;
    reference?: string;
    shipment?: string;
  }>;
  missingTrackingCount: number;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return globalThis.btoa(binary);
}

function decodeBarcodesFromLuminance(
  lum: Uint8ClampedArray,
  width: number,
  height: number,
): string[] {
  const hints = new Map();
  hints.set(DecodeHintType.TRY_HARDER, true);
  const code128 = new Code128Reader();
  const oneD = new MultiFormatOneDReader(hints);
  const found = new Set<string>();

  const tryDecode = (sliceLum: Uint8ClampedArray, sw: number, sh: number) => {
    const source = new RGBLuminanceSource(sliceLum, sw, sh);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    try {
      const res = code128.decode(bitmap, hints);
      const digits = res.getText().replace(/\D+/g, '');
      if (digits.length >= 8 && digits.length <= 28) found.add(digits);
    } catch {
      try {
        const res = oneD.decode(bitmap, hints);
        const digits = res.getText().replace(/\D+/g, '');
        if (digits.length >= 8 && digits.length <= 28) found.add(digits);
      } catch {
        // sin código legible en esta franja
      }
    }
  };

  // Barrido en franjas horizontales solapadas (útil para tablas con varios códigos de barras)
  const bandHeight = Math.max(80, Math.floor(height / 8));
  const step = Math.max(40, Math.floor(bandHeight * 0.65));
  for (let y = 0; y < height; y += step) {
    const h = Math.min(bandHeight, height - y);
    if (h < 40) break;
    const start = y * width;
    const end = (y + h) * width;
    tryDecode(lum.subarray(start, end), width, h);
  }

  return [...found];
}

/**
 * Renderiza hasta `maxPages` páginas de un PDF escaneado en `<canvas>` y
 * ejecuta lectura local de códigos Code-128 para confirmar números de seguimiento.
 */
export async function scanPdfPageBarcodes(
  bytes: Uint8Array,
  maxPages = 3,
): Promise<{ decodedBarcodes: string[]; fallbackImages: Array<{ data: string; mimeType: string }> }> {
  if (typeof document === 'undefined') {
    return { decodedBarcodes: [], fallbackImages: [] };
  }

  const pdfjsLib = await loadPdfJs();
  const found = new Set<string>();
  const fallbackImages: Array<{ data: string; mimeType: string }> = [];
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });

  try {
    const doc = await loadingTask.promise;
    const pageLimit = Math.min(doc.numPages, Math.max(1, maxPages));

    for (let pageIndex = 1; pageIndex <= pageLimit; pageIndex += 1) {
      const page = await doc.getPage(pageIndex);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.0, Math.max(1.2, 1600 / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const px = imageData.data;
      const lum = new Uint8ClampedArray(canvas.width * canvas.height);
      for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
        lum[i] = Math.round(0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2]);
      }

      for (const code of decodeBarcodesFromLuminance(lum, canvas.width, canvas.height)) {
        found.add(code);
      }

      if (bytes.length > 9 * 1024 * 1024) {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        fallbackImages.push({
          data: dataUrl.replace(/^data:image\/jpeg;base64,/, ''),
          mimeType: 'image/jpeg',
        });
      }

      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    // Si pdfjs no logra renderizar alguna página, continuamos con el análisis visual directo del PDF
  } finally {
    await loadingTask.destroy?.();
  }

  return { decodedBarcodes: [...found], fallbackImages };
}

export async function analyzeScannedManifestWithVision(
  bytes: Uint8Array,
  options: {
    filename: string;
    source: ManifestShipment['source'];
    gmailMessageId?: string;
    recipientFilter?: string;
    communeFilter?: string;
    communeOnly?: boolean;
    ignoreTargetFilter?: boolean;
  },
): Promise<VisionOcrResult> {
  // Paso 1: intentar capturar códigos de barras localmente en las páginas renderizadas
  const { decodedBarcodes, fallbackImages } = await scanPdfPageBarcodes(bytes, 3);

  // Paso 2: enviar el PDF (o imágenes JPEG si supera 9 MB) al endpoint servidor de visión IA
  const sendAsPdf = bytes.length <= 9 * 1024 * 1024;
  const payload = {
    filename: options.filename,
    communeFilter: options.communeFilter || 'ANTOFAGASTA',
    recipientFilter: options.ignoreTargetFilter || options.communeOnly ? '' : options.recipientFilter || '',
    decodedBarcodes,
    ...(sendAsPdf
      ? { pdfBase64: uint8ToBase64(bytes) }
      : { pageImages: fallbackImages }),
  };

  const response = await fetch('/api/manifest-ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    result?: {
      isManifest: boolean;
      documentType: string;
      manifestNumber: string;
      manifestDate: string;
      hasTargetCommune: boolean;
      summary: string;
      entries: VisionOcrEntry[];
    };
  };

  if (!response.ok || !data.ok || !data.result) {
    if (response.status === 404) {
      throw new Error(
        'Esta URL no tiene activo el servidor de lectura IA (/api/manifest-ocr). Si estás en la versión publicada/compartida o en un hosting estático, republica la app o ábrela desde el entorno con servidor.',
      );
    }
    if (response.status === 503) {
      throw new Error(
        data.error ||
          'El servicio de visión IA no está configurado en el servidor. Revisa GEMINI_API_KEY en Settings > Secrets.',
      );
    }
    throw new Error(data.error || `No se pudo analizar el PDF escaneado (HTTP ${response.status}).`);
  }

  const rawResult = data.result;
  const importedAt = Date.now();
  const manifestNumber =
    rawResult.manifestNumber.trim() ||
    options.filename.replace(/\.pdf$/i, '').trim() ||
    `IA-${importedAt}`;
  const effectiveRecipientFilter =
    options.ignoreTargetFilter || options.communeOnly ? '' : options.recipientFilter;
  const effectiveCommuneFilter = options.ignoreTargetFilter ? '' : options.communeFilter;
  const hasFilter = Boolean(
    normalizeManifestMatchText(effectiveRecipientFilter) ||
      normalizeManifestMatchText(effectiveCommuneFilter),
  );
  const normCommune = normalizeManifestMatchText(options.communeFilter || 'ANTOFAGASTA');

  const entries: ManifestShipment[] = [];
  const communeOnlyMatches: VisionOcrResult['communeOnlyMatches'] = [];
  let missingTrackingCount = 0;

  for (const row of rawResult.entries) {
    const cleanShipment = (row.shipment || '').replace(/\D+/g, '');
    const rowMatchesFilter =
      !hasFilter ||
      matchesManifestTarget(
        { recipient: row.recipient, commune: row.commune },
        effectiveRecipientFilter,
        effectiveCommuneFilter,
      );

    if (!rowMatchesFilter) {
      if (
        normCommune &&
        (normalizeManifestMatchText(row.commune).includes(normCommune) ||
          normalizeManifestMatchText(row.recipient).includes(normCommune))
      ) {
        communeOnlyMatches.push({
          rowNumber: row.rowNumber,
          recipient: row.recipient || 'Sin destinatario',
          commune: row.commune || options.communeFilter || 'ANTOFAGASTA',
          ...(row.reference ? { reference: row.reference } : {}),
          ...(cleanShipment ? { shipment: cleanShipment } : {}),
        });
      }
      continue;
    }

    if (cleanShipment.length < 6) {
      missingTrackingCount += 1;
      continue;
    }

    entries.push({
      id: `mf_${manifestNumber}_${cleanShipment}`,
      manifestNumber,
      manifestDate: rawResult.manifestDate || '',
      rowNumber: row.rowNumber,
      recipient: row.recipient || `Envío ${cleanShipment}`,
      ...(row.commune ? { commune: row.commune } : {}),
      ...(row.reference ? { reference: row.reference } : {}),
      shipment: cleanShipment,
      expectedPackages: Math.max(1, row.expectedPackages || 1),
      source: options.source,
      ...(options.gmailMessageId ? { gmailMessageId: options.gmailMessageId } : {}),
      importedAt,
    });
  }

  return {
    isManifest: rawResult.isManifest,
    documentType: rawResult.documentType,
    manifestNumber,
    manifestDate: rawResult.manifestDate,
    hasTargetCommune: rawResult.hasTargetCommune || communeOnlyMatches.length > 0,
    summary: rawResult.summary,
    decodedBarcodes,
    totalEntriesDetected: rawResult.entries.length,
    entries,
    communeOnlyMatches,
    missingTrackingCount,
  };
}
