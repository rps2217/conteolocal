import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as zxingNs from '@zxing/library';
import { createWorker, type Worker } from 'tesseract.js';
import { matchesManifestTarget, normalizeManifestMatchText } from './manifestPdf';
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

export interface OcrLineInput {
  text: string;
  yCenter?: number;
}

export interface DecodedBarcodeBox {
  code: string;
  yCenter: number;
}

export interface LocalOcrResult {
  manifestNumber: string;
  manifestDate: string;
  hasTargetCommune: boolean;
  ocrTextSample: string;
  matchedLines: string[];
  decodedBarcodes: string[];
  entries: ManifestShipment[];
  communeOnlyMatches: Array<{
    rowNumber?: number;
    recipient: string;
    commune: string;
    reference?: string;
    shipment?: string;
  }>;
  unreadableTrackingCount: number;
  pagesScanned: number;
}

let sharedWorkerPromise: Promise<Worker> | null = null;
let progressListener: ((status: string) => void) | null = null;

async function getOcrWorker(onProgress?: (status: string) => void): Promise<Worker> {
  progressListener = onProgress ?? null;
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = createWorker('spa', 1, {
      logger: (msg) => {
        if (!progressListener) return;
        if (msg.status === 'loading language traineddata') {
          const pct = Math.round((msg.progress || 0) * 100);
          progressListener(`Cargando idioma español (${pct}%)…`);
        } else if (msg.status === 'recognizing text') {
          const pct = Math.round((msg.progress || 0) * 100);
          progressListener(`Leyendo texto de la foto (${pct}%)…`);
        }
      },
    }).catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

/**
 * Extrae número de manifiesto y fecha desde el asunto del correo o texto OCR
 * (ej. "MANIFIESTO N°26119836 CORREOS DEL 21/12/2026").
 */
export function extractSubjectManifestInfo(
  subject?: string,
  fallbackDateMs?: number,
): { manifestNumber: string; manifestDate: string } {
  const s = (subject ?? '').trim();
  const numMatch =
    s.match(/MANIFIESTO\s*(?:N[°ºo.]*\s*)?([A-Z0-9_-]{5,28})/i) ||
    s.match(/\b(\d{2}-\d{2}-\d{4}_\d+_\d+)\b/) ||
    s.match(/N[°º]\s*(\d{5,15})/i);

  const dateMatch = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  let manifestDate = '';
  if (dateMatch) {
    const dd = dateMatch[1].padStart(2, '0');
    const mm = dateMatch[2].padStart(2, '0');
    manifestDate = `${dd}-${mm}-${dateMatch[3]}`;
  } else if (fallbackDateMs && Number.isFinite(fallbackDateMs)) {
    const d = new Date(fallbackDateMs);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    manifestDate = `${dd}-${mm}-${d.getFullYear()}`;
  }

  return {
    manifestNumber: numMatch ? numMatch[1].trim() : '',
    manifestDate,
  };
}

function ocrFuzzyNormalize(value: string): string {
  return normalizeManifestMatchText(value)
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/5/g, 's')
    .replace(/6/g, 'g')
    .replace(/8/g, 'b')
    .replace(/\|/g, 'l');
}

function looksLikeCommune(text: string, communeFilter: string): boolean {
  const normTarget = normalizeManifestMatchText(communeFilter || 'ANTOFAGASTA');
  if (!normTarget) return false;
  const normText = normalizeManifestMatchText(text);
  if (normText.includes(normTarget)) return true;

  const fuzzyTarget = ocrFuzzyNormalize(communeFilter || 'ANTOFAGASTA');
  const fuzzyText = ocrFuzzyNormalize(text);
  if (fuzzyText.includes(fuzzyTarget)) return true;

  // Tolerar recorte leve en OCR para ANTOFAGASTA (ej. "antofagast", "antofag", "tofagasta")
  if (fuzzyTarget === 'antofagasta') {
    return (
      fuzzyText.includes('antofagast') ||
      fuzzyText.includes('antofagas') ||
      fuzzyText.includes('tofagasta') ||
      /\bantofa\w*/.test(fuzzyText)
    );
  }
  return false;
}

function looksLikeRecipientNumber(text: string, recipientFilter?: string): boolean {
  const normRec = normalizeManifestMatchText(recipientFilter);
  if (!normRec) return true;
  if (matchesManifestTarget({ recipient: text }, recipientFilter, '')) return true;
  const storeNum = normRec.match(/\b(\d{2,4})\b/)?.[1];
  if (!storeNum) return false;
  const normText = normalizeManifestMatchText(text);
  return new RegExp(`\\b${storeNum}\\b`).test(normText) && /knop|local|farmac/i.test(ocrFuzzyNormalize(text));
}

function extractTrackingCandidates(text: string): string[] {
  const candidates = new Set<string>();
  const withoutRefs = text
    .replace(/\b[A-Z]\d{3,6}\/\d{4,10}\b/gi, ' ')
    .replace(/\b\d{5,9}\/\d{4,10}\b/g, ' ')
    .replace(/\bF\d{3,6}[-\s]\d{4,10}\b/gi, ' ');
  // Secuencias continuas de 10 a 16 dígitos (CorreosChile suele usar 12 dígitos)
  for (const m of withoutRefs.matchAll(/\b(\d{10,16})\b/g)) {
    candidates.add(m[1]);
  }
  // Secuencias con un espacio en medio por error de OCR (ej. "7700 0390 1851" o "770003 901851")
  const collapsed = withoutRefs.replace(/(\d)\s+(?=\d)/g, '$1');
  for (const m of collapsed.matchAll(/\b(\d{10,16})\b/g)) {
    candidates.add(m[1]);
  }
  // Priorizar números que empiezan con prefijos típicos de CorreosChile (77/78/88/99)
  return [...candidates].sort((a, b) => {
    const score = (v: string) =>
      (v.length === 12 ? 3 : v.length >= 10 && v.length <= 14 ? 2 : 1) +
      (/^(77|78|88|99)/.test(v) ? 2 : 0);
    return score(b) - score(a);
  });
}

function extractReference(text: string): string {
  const m =
    text.match(/\b([A-Z]\d{3,6}\/\d{4,10})\b/i) ||
    text.match(/\b(\d{5,9}\/\d{4,10})\b/) ||
    text.match(/\b(F\d{3,6}[-\s]\d{4,10})\b/i);
  return m ? m[1].replace(/\s+/g, '').toUpperCase() : '';
}

function extractPackagesCount(text: string, shipment: string): number {
  const cleaned = shipment ? text.replace(shipment, ' ') : text;
  const bultosMatch = cleaned.match(/(?:bultos?|piezas?|cant\.?)\s*[:.]?\s*(\d{1,3})\b/i);
  if (bultosMatch) {
    const n = Number.parseInt(bultosMatch[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return n;
  }
  const trailing = cleaned.trim().match(/\s([1-9]\d?)$/);
  if (trailing) {
    const n = Number.parseInt(trailing[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 30) return n;
  }
  return 1;
}

/**
 * Analiza las líneas devueltas por Tesseract + códigos de barras Code-128 detectados
 * y extrae los envíos coincidentes con la comuna / destinatario objetivo.
 */
export function parseOcrLinesToShipments(
  lines: OcrLineInput[],
  barcodes: DecodedBarcodeBox[],
  options: {
    pageHeight: number;
    manifestNumber: string;
    manifestDate: string;
    filename: string;
    source: ManifestShipment['source'];
    gmailMessageId?: string;
    recipientFilter?: string;
    communeFilter?: string;
    communeOnly?: boolean;
    ignoreTargetFilter?: boolean;
  },
): {
  entries: ManifestShipment[];
  matchedLines: string[];
  hasTargetCommune: boolean;
  communeOnlyMatches: LocalOcrResult['communeOnlyMatches'];
  unreadableTrackingCount: number;
} {
  const communeTarget = options.communeFilter || 'ANTOFAGASTA';
  const importedAt = Date.now();
  const entries: ManifestShipment[] = [];
  const usedBarcodes = new Set<string>();
  const seenShipments = new Set<string>();
  const matchedLines: string[] = [];
  const communeOnlyMatches: LocalOcrResult['communeOnlyMatches'] = [];
  let hasTargetCommune = false;
  let unreadableTrackingCount = 0;

  const cleanLines = lines
    .map((line) => ({ text: line.text.replace(/\s+/g, ' ').trim(), yCenter: line.yCenter }))
    .filter((line) => line.text.length >= 2);

  for (let i = 0; i < cleanLines.length; i += 1) {
    const current = cleanLines[i];
    const windowText = [
      cleanLines[i - 1]?.text ?? '',
      current.text,
      cleanLines[i + 1]?.text ?? '',
    ]
      .filter(Boolean)
      .join(' ');

    const isCommuneHere = looksLikeCommune(current.text, communeTarget);
    if (isCommuneHere) {
      hasTargetCommune = true;
      if (matchedLines.length < 6 && !matchedLines.includes(current.text)) {
        matchedLines.push(current.text);
      }
    }

    if (!options.ignoreTargetFilter && !isCommuneHere) {
      continue;
    }

    if (options.ignoreTargetFilter && !looksLikeCommune(current.text, communeTarget) && extractTrackingCandidates(current.text).length === 0) {
      continue;
    }

    const recipientMatches =
      options.ignoreTargetFilter ||
      options.communeOnly ||
      !options.recipientFilter ||
      looksLikeRecipientNumber(windowText, options.recipientFilter);

    // Buscar código de barras cercano verticalmente
    let matchedShipment = '';
    if (typeof current.yCenter === 'number' && barcodes.length > 0) {
      let best: DecodedBarcodeBox | null = null;
      let bestDist = Infinity;
      const maxDist = Math.max(85, options.pageHeight * 0.08);
      for (const bc of barcodes) {
        if (usedBarcodes.has(bc.code)) continue;
        const dist = Math.abs(bc.yCenter - current.yCenter);
        if (dist <= maxDist && dist < bestDist) {
          best = bc;
          bestDist = dist;
        }
      }
      if (best) {
        matchedShipment = best.code;
        usedBarcodes.add(best.code);
      }
    }

    // Fallback: leer el número de seguimiento impreso en la misma fila/ventana OCR
    if (!matchedShipment) {
      const textNums = extractTrackingCandidates(current.text);
      const windowNums = textNums.length > 0 ? textNums : extractTrackingCandidates(windowText);
      const pick = windowNums.find((num) => !seenShipments.has(num));
      if (pick) matchedShipment = pick;
    }

    const reference = extractReference(current.text) || extractReference(windowText);
    const recipientLabel =
      /knop|local|farmac/i.test(ocrFuzzyNormalize(windowText))
        ? options.recipientFilter || 'FARMACIAS KNOP LOCAL 121'
        : current.text.slice(0, 70);

    if (!recipientMatches) {
      if (communeOnlyMatches.length < 10) {
        communeOnlyMatches.push({
          rowNumber: i + 1,
          recipient: recipientLabel,
          commune: communeTarget,
          ...(reference ? { reference } : {}),
          ...(matchedShipment ? { shipment: matchedShipment } : {}),
        });
      }
      continue;
    }

    if (!matchedShipment || matchedShipment.length < 8) {
      unreadableTrackingCount += 1;
      continue;
    }

    if (seenShipments.has(matchedShipment)) continue;
    seenShipments.add(matchedShipment);

    const expectedPackages = extractPackagesCount(current.text, matchedShipment);
    entries.push({
      id: `mf_${options.manifestNumber}_${matchedShipment}`,
      manifestNumber: options.manifestNumber,
      manifestDate: options.manifestDate,
      rowNumber: entries.length + 1,
      recipient: recipientLabel,
      commune: communeTarget,
      ...(reference ? { reference } : {}),
      shipment: matchedShipment,
      expectedPackages,
      source: options.source,
      ...(options.gmailMessageId ? { gmailMessageId: options.gmailMessageId } : {}),
      importedAt,
    });
  }

  // Si no se encontró ninguna fila de texto con ANTOFAGASTA pero SÍ hay 1+ códigos de barras
  // y el asunto/texto confirma el manifiesto, guardar aviso útil sin inventar filas.
  return {
    entries,
    matchedLines,
    hasTargetCommune,
    communeOnlyMatches,
    unreadableTrackingCount,
  };
}

function decodeBarcodesInLuminance(
  lum: Uint8ClampedArray,
  width: number,
  height: number,
): DecodedBarcodeBox[] {
  const hints = new Map();
  hints.set(DecodeHintType.TRY_HARDER, true);
  const code128 = new Code128Reader();
  const oneD = new MultiFormatOneDReader(hints);
  const found = new Map<string, DecodedBarcodeBox>();

  const bandHeight = Math.max(90, Math.floor(height / 9));
  const step = Math.max(45, Math.floor(bandHeight * 0.6));

  for (let y = 0; y < height; y += step) {
    const h = Math.min(bandHeight, height - y);
    if (h < 45) break;
    const slice = lum.subarray(y * width, (y + h) * width);
    const source = new RGBLuminanceSource(slice, width, h);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    let decoded = '';
    try {
      decoded = code128.decode(bitmap, hints).getText().replace(/\D+/g, '');
    } catch {
      try {
        decoded = oneD.decode(bitmap, hints).getText().replace(/\D+/g, '');
      } catch {
        decoded = '';
      }
    }
    if (decoded.length >= 8 && decoded.length <= 28 && !found.has(decoded)) {
      found.set(decoded, { code: decoded, yCenter: y + h / 2 });
    }
  }

  return [...found.values()];
}

function enhanceGrayscaleCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): Uint8ClampedArray {
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const lum = new Uint8ClampedArray(width * height);

  let minL = 255;
  let maxL = 0;
  for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
    const v = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    lum[i] = v;
    if (i % 16 === 0) {
      if (v < minL) minL = v;
      if (v > maxL) maxL = v;
    }
  }

  // Estirar contraste para que fotos oscuras o con papel gris se lean mucho mejor
  const range = Math.max(40, maxL - minL);
  const inv = 255 / range;
  for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
    const stretched = Math.max(0, Math.min(255, Math.round((lum[i] - minL) * inv)));
    lum[i] = stretched;
    data[p] = stretched;
    data[p + 1] = stretched;
    data[p + 2] = stretched;
    data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return lum;
}

/**
 * Ejecuta OCR 100 % local en el navegador (Tesseract.js en español) combinado con
 * lectura local de códigos de barras Code-128 (@zxing/library).
 * No requiere servidor, API keys ni permisos externos.
 */
export async function readScannedManifestLocally(
  bytes: Uint8Array,
  options: {
    filename: string;
    subject?: string;
    emailDateMs?: number;
    source: ManifestShipment['source'];
    gmailMessageId?: string;
    recipientFilter?: string;
    communeFilter?: string;
    communeOnly?: boolean;
    ignoreTargetFilter?: boolean;
    maxPages?: number;
    onProgress?: (status: string) => void;
  },
): Promise<LocalOcrResult> {
  if (typeof document === 'undefined') {
    throw new Error('El OCR local solo se ejecuta en el navegador.');
  }

  const subjectInfo = extractSubjectManifestInfo(options.subject, options.emailDateMs);
  const fallbackNumber =
    subjectInfo.manifestNumber ||
    options.filename.replace(/\.pdf$/i, '').trim() ||
    `ESC-${Date.now()}`;
  const manifestDate = subjectInfo.manifestDate;

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });

  const allEntries: ManifestShipment[] = [];
  const allMatchedLines: string[] = [];
  const allBarcodes = new Set<string>();
  const allCommuneOnly: LocalOcrResult['communeOnlyMatches'] = [];
  let hasTargetCommune = false;
  let unreadableTrackingCount = 0;
  let ocrTextSample = '';
  let pagesScanned = 0;

  try {
    const doc = await loadingTask.promise;
    const pageLimit = Math.min(doc.numPages, Math.max(1, options.maxPages ?? 3));
    const worker = await getOcrWorker(options.onProgress);

    for (let pageIndex = 1; pageIndex <= pageLimit; pageIndex += 1) {
      options.onProgress?.(`Analizando escaneo (página ${pageIndex}/${pageLimit})…`);
      const page = await doc.getPage(pageIndex);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(2.4, Math.max(1.4, 1750 / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const lum = enhanceGrayscaleCanvas(ctx, canvas.width, canvas.height);
      const barcodes = decodeBarcodesInLuminance(lum, canvas.width, canvas.height);
      for (const bc of barcodes) allBarcodes.add(bc.code);

      const recognizeRes = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const pageText = (recognizeRes.data.text ?? '').replace(/\s+/g, ' ').trim();
      if (!ocrTextSample && pageText) {
        ocrTextSample = pageText.slice(0, 260);
      }

      // Extraer líneas con su coordenada Y si Tesseract devolvió bloques
      const ocrLines: OcrLineInput[] = [];
      const blocks = (recognizeRes.data as { blocks?: Array<{ paragraphs?: Array<{ lines?: Array<{ text?: string; bbox?: { y0: number; y1: number } }> }> }> }).blocks ?? [];
      for (const block of blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            const t = (line.text ?? '').trim();
            if (!t) continue;
            const yCenter = line.bbox ? (line.bbox.y0 + line.bbox.y1) / 2 : undefined;
            ocrLines.push({ text: t, yCenter });
          }
        }
      }
      if (ocrLines.length === 0 && recognizeRes.data.text) {
        for (const rawLine of recognizeRes.data.text.split('\n')) {
          const t = rawLine.trim();
          if (t) ocrLines.push({ text: t });
        }
      }

      const parsed = parseOcrLinesToShipments(ocrLines, barcodes, {
        pageHeight: canvas.height,
        manifestNumber: fallbackNumber,
        manifestDate,
        filename: options.filename,
        source: options.source,
        gmailMessageId: options.gmailMessageId,
        recipientFilter: options.recipientFilter,
        communeFilter: options.communeFilter,
        communeOnly: options.communeOnly,
        ignoreTargetFilter: options.ignoreTargetFilter,
      });

      if (parsed.hasTargetCommune || looksLikeCommune(pageText, options.communeFilter || 'ANTOFAGASTA')) {
        hasTargetCommune = true;
      }
      for (const ln of parsed.matchedLines) {
        if (allMatchedLines.length < 6 && !allMatchedLines.includes(ln)) {
          allMatchedLines.push(ln);
        }
      }
      for (const entry of parsed.entries) {
        if (!allEntries.some((existing) => existing.shipment === entry.shipment)) {
          allEntries.push(entry);
        }
      }
      allCommuneOnly.push(...parsed.communeOnlyMatches);
      unreadableTrackingCount += parsed.unreadableTrackingCount;
      pagesScanned += 1;

      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    progressListener = null;
    await loadingTask.destroy?.();
  }

  return {
    manifestNumber: fallbackNumber,
    manifestDate,
    hasTargetCommune,
    ocrTextSample,
    matchedLines: allMatchedLines,
    decodedBarcodes: [...allBarcodes],
    entries: allEntries,
    communeOnlyMatches: allCommuneOnly.slice(0, 10),
    unreadableTrackingCount,
    pagesScanned,
  };
}
