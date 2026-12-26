import { matchesManifestTarget, normalizeManifestMatchText } from './manifestPdf';
import type { ManifestShipment } from '../types';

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

  // Tolerar recorte leve en OCR para ANTOFAGASTA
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
  return (
    new RegExp(`\\b${storeNum}\\b`).test(normText) &&
    /knop|local|farmac/i.test(ocrFuzzyNormalize(text))
  );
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
  // Secuencias con un espacio en medio por error de OCR (ej. "7700 0390 1851")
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
 * Analiza las líneas devueltas por el OCR de Google Drive (o texto estructurado)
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
      if (matchedLines.length < 8 && !matchedLines.includes(current.text)) {
        matchedLines.push(current.text);
      }
    }

    if (!options.ignoreTargetFilter && !isCommuneHere) {
      continue;
    }

    if (
      options.ignoreTargetFilter &&
      !looksLikeCommune(current.text, communeTarget) &&
      extractTrackingCandidates(current.text).length === 0
    ) {
      continue;
    }

    const recipientMatches =
      options.ignoreTargetFilter ||
      options.communeOnly ||
      !options.recipientFilter ||
      looksLikeRecipientNumber(windowText, options.recipientFilter);

    // Buscar código de barras cercano verticalmente si se entregó alguno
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

    // Leer el número de seguimiento impreso en la misma fila/ventana OCR
    if (!matchedShipment) {
      const textNums = extractTrackingCandidates(current.text);
      const windowNums = textNums.length > 0 ? textNums : extractTrackingCandidates(windowText);
      const pick = windowNums.find((num) => !seenShipments.has(num));
      if (pick) matchedShipment = pick;
    }

    const reference = extractReference(current.text) || extractReference(windowText);
    const recipientLabel = /knop|local|farmac/i.test(ocrFuzzyNormalize(windowText))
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

  return {
    entries,
    matchedLines,
    hasTargetCommune,
    communeOnlyMatches,
    unreadableTrackingCount,
  };
}

/**
 * Procesa las líneas devueltas por el OCR integrado de Google Drive (GmailBridge.gs v1.1.0).
 */
export function parseDriveOcrResponse(
  ocrLines: string[],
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
  },
): LocalOcrResult {
  const subjectInfo = extractSubjectManifestInfo(options.subject, options.emailDateMs);
  const fullText = ocrLines.join(' ');
  const headerMatch =
    fullText.match(/\b(\d{2}-\d{2}-\d{4}_\d+_\d+)\b/) ||
    fullText.match(/MANIFIESTO\s*(?:N[°ºo.]*\s*)?([A-Z0-9_-]{5,28})/i);
  const manifestNumber =
    subjectInfo.manifestNumber ||
    (headerMatch ? headerMatch[1].trim() : '') ||
    options.filename.replace(/\.pdf$/i, '').trim() ||
    `DRV-${Date.now()}`;
  const manifestDate = subjectInfo.manifestDate;

  const parsed = parseOcrLinesToShipments(
    ocrLines.map((text) => ({ text })),
    [],
    {
      pageHeight: 1600,
      manifestNumber,
      manifestDate,
      filename: options.filename,
      source: options.source,
      gmailMessageId: options.gmailMessageId,
      recipientFilter: options.recipientFilter,
      communeFilter: options.communeFilter,
      communeOnly: options.communeOnly,
      ignoreTargetFilter: options.ignoreTargetFilter,
    },
  );

  const hasTargetCommune =
    parsed.hasTargetCommune || looksLikeCommune(fullText, options.communeFilter || 'ANTOFAGASTA');

  return {
    manifestNumber,
    manifestDate,
    hasTargetCommune,
    ocrTextSample: fullText.replace(/\s+/g, ' ').trim().slice(0, 280),
    matchedLines: parsed.matchedLines,
    decodedBarcodes: [],
    entries: parsed.entries,
    communeOnlyMatches: parsed.communeOnlyMatches,
    unreadableTrackingCount: parsed.unreadableTrackingCount,
    pagesScanned: 1,
  };
}
