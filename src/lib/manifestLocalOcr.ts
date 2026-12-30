import { matchesManifestTarget, normalizeManifestMatchText } from './manifestText';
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
  candidateTrackingNumbers: string[];
  candidateReferences: string[];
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
  tableRowCount: number;
  tableSource: 'html' | 'doc' | 'none';
  matchedRowCells: string[][];
}

const KNOWN_CHILE_COMMUNES = new Set([
  'santiago',
  'providencia',
  'las condes',
  'vitacura',
  'nunoa',
  'maipu',
  'puente alto',
  'la florida',
  'san bernardo',
  'antofagasta',
  'calama',
  'tocopilla',
  'mejillones',
  'arica',
  'iquique',
  'alto hospicio',
  'copiapo',
  'vallenar',
  'la serena',
  'coquimbo',
  'ovalle',
  'valparaiso',
  'vina del mar',
  'quilpue',
  'villa alemana',
  'quillota',
  'san antonio',
  'los andes',
  'san felipe',
  'rancagua',
  'san fernando',
  'talca',
  'curico',
  'linares',
  'chillan',
  'concepcion',
  'talcahuano',
  'coronel',
  'los angeles',
  'temuco',
  'villarrica',
  'valdivia',
  'osorno',
  'puerto montt',
  'puerto varas',
  'castro',
  'coyhaique',
  'punta arenas',
  'melipilla',
  'penaflor',
  'talagante',
  'colina',
  'lampa',
  'buin',
]);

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
    s.match(/MANIFIESTO\s*(?:N[°ºo.]*\s*)?((?=[A-Z0-9_-]*\d)[A-Z0-9_-]{5,28})/i) ||
    s.match(/N[uú]mero\s*:?\s*(\d{5,15})/i) ||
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

function isHeaderLine(text: string): boolean {
  const norm = normalizeManifestMatchText(text);
  return (
    norm.includes('destinatario') ||
    norm.includes('seguimiento') ||
    norm.includes('fecha creacion') ||
    norm.includes('manifiesto resumen')
  );
}

function isKnownCommuneOnlyLine(text: string): boolean {
  const norm = normalizeManifestMatchText(text);
  return KNOWN_CHILE_COMMUNES.has(norm);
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
    new RegExp(`(?:\\b|local|loc|l[-\\s]?)${storeNum}\\b`, 'i').test(normText) &&
    /knop|fknop|local|farmac/i.test(ocrFuzzyNormalize(text))
  );
}

function fixOcrDigitsInToken(token: string): string {
  const cleaned = token
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
  return /^\d+$/.test(cleaned) ? cleaned : '';
}

function extractTrackingCandidates(text: string): string[] {
  const candidates = new Set<string>();
  const withoutRefs = text
    .replace(/\b\d{4,10}\s*-\s*\d{4,10}(?:\s*\/\s*\d{1,6})?\b/g, ' ')
    .replace(/\b[A-Z]{1,3}\s?\d{2,7}\s?[/-]\s?\d{1,10}\b/gi, ' ')
    .replace(/\b\d{3,10}\s?\/\s?\d{1,10}\b/g, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{3}\.\d{3}[-][0-9kK]\b/g, ' ')
    .replace(/\b\d{7,8}[-][0-9kK]\b/g, ' ');

  // Secuencias continuas de 10 a 16 dígitos (CorreosChile suele usar 12 dígitos)
  for (const m of withoutRefs.matchAll(/\b(\d{10,16})\b/g)) {
    candidates.add(m[1]);
  }

  // Tokens casi numéricos con 1-2 letras confundidas por OCR (ej. "77O003901851")
  for (const m of withoutRefs.matchAll(/\b([0-9OoIl|SsBb]{10,16})\b/g)) {
    const raw = m[1];
    const digitCount = (raw.match(/\d/g) ?? []).length;
    if (digitCount >= raw.length - 2) {
      const fixed = fixOcrDigitsInToken(raw);
      if (fixed.length >= 10 && fixed.length <= 16) {
        candidates.add(fixed);
      }
    }
  }

  // Secuencias con un espacio en medio por error de OCR (ej. "7700 0390 1851")
  const collapsed = withoutRefs.replace(/(\d)\s+(?=\d)/g, '$1');
  for (const m of collapsed.matchAll(/\b(\d{10,16})\b/g)) {
    candidates.add(m[1]);
  }

  // Priorizar números que empiezan con prefijos típicos de CorreosChile (77/78/88/99/60/62)
  return [...candidates].sort((a, b) => {
    const score = (v: string) =>
      (v.length === 12 ? 4 : v.length >= 11 && v.length <= 14 ? 2 : 1) +
      (/^(77|78|88|99|60|62)/.test(v) ? 3 : 0);
    return score(b) - score(a);
  });
}

function extractAllTrackingNumbers(lines: Array<{ text: string }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (isHeaderLine(line.text)) continue;
    for (const num of extractTrackingCandidates(line.text)) {
      if (!seen.has(num)) {
        seen.add(num);
        out.push(num);
      }
    }
  }
  return out;
}

function normalizeRefToken(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

function stripDatesRutsAndTracking(text: string): string {
  return text
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{3}\.\d{3}[-][0-9kK]\b/g, ' ')
    .replace(/\b\d{7,8}[-][0-9kK]\b/g, ' ')
    .replace(/\b\d{10,16}\b/g, ' ');
}

function extractReference(text: string): string {
  // Evitar fechas (21/12/2026), RUTs (79781370-2) y números de seguimiento (777003947317)
  const clean = stripDatesRutsAndTracking(text);
  const m =
    clean.match(/\b(\d{4,10}\s?-\s?\d{4,10}(?:\s?\/\s?\d{1,4})?)\b/) ||
    clean.match(/\b([A-Z]{1,3}\s?\d{2,7}\s?\/\s?\d{1,10})\b/i) ||
    clean.match(/\b(\d{4,10}\s?\/\s?\d{1,10})\b/) ||
    clean.match(/\b([A-Z]\d{3,6}\s?-\s?\d{2,10})\b/i) ||
    clean.match(/\b(?:GU[IÍ]A|REF(?:ERENCIA)?|FACT(?:URA)?)\s*[:.#-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})\b/i);
  if (!m) return '';
  const cleaned = normalizeRefToken(m[1]);
  // No devolver encabezados ni palabras sueltas sin dígitos
  if (!/\d/.test(cleaned)) return '';
  return cleaned;
}

function extractPlainRowReference(
  text: string,
  excludeValues: Set<string>,
  isStandaloneCell: boolean,
): string {
  const clean = stripDatesRutsAndTracking(text).trim();
  if (!clean) return '';
  if (isStandaloneCell) {
    const compact = clean.replace(/\s+/g, '').toUpperCase();
    if (/^\d{4,9}(?:[-,/]\d{1,9})*$/.test(compact) && !excludeValues.has(compact)) {
      return compact;
    }
  }
  const inlineMatch = clean.match(/\b(\d{5,9})\b/);
  if (inlineMatch && !excludeValues.has(inlineMatch[1])) {
    return inlineMatch[1];
  }
  return '';
}

function extractAllReferences(lines: Array<{ text: string }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (isHeaderLine(line.text)) continue;
    const clean = stripDatesRutsAndTracking(line.text);
    const pattern =
      /\b(\d{4,10}\s?-\s?\d{4,10}(?:\s?\/\s?\d{1,4})?|[A-Z]{1,3}\s?\d{2,7}\s?\/\s?\d{1,10}|\d{4,10}\s?\/\s?\d{1,10}|[A-Z]\d{3,6}\s?-\s?\d{2,10})\b/gi;
    let found = false;
    for (const match of clean.matchAll(pattern)) {
      const ref = normalizeRefToken(match[1]);
      if (/\d/.test(ref) && !seen.has(ref)) {
        seen.add(ref);
        out.push(ref);
        found = true;
      }
    }
    if (!found) {
      const single = extractReference(line.text);
      if (single && !seen.has(single)) {
        seen.add(single);
        out.push(single);
      }
    }
  }
  return out;
}

function extractPackagesCount(text: string, shipment: string, reference = ''): number {
  let cleaned = text;
  if (shipment) cleaned = cleaned.replace(shipment, ' ');
  if (reference) cleaned = cleaned.replace(reference, ' ');
  // Quitar referencias tipo 597871-599980/2 o F2316/1299528 para no leer "/2" como 2 bultos
  cleaned = cleaned
    .replace(/\b\d{4,10}\s*-\s*\d{4,10}(?:\s*\/\s*\d{1,4})?\b/g, ' ')
    .replace(/\b[A-Z]{1,3}\s?\d{2,7}\s?[/-]\s?\d{1,10}\b/gi, ' ')
    .replace(/\b\d{3,10}\s?\/\s?\d{1,10}\b/g, ' ');

  const bultosMatch = cleaned.match(/(?:bultos?|piezas?|cant\.?)\s*[:.]?\s*(\d{1,3})\b/i);
  if (bultosMatch) {
    const n = Number.parseInt(bultosMatch[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return n;
  }
  const standalone = cleaned.trim().match(/^([1-9]\d{0,2})$/);
  if (standalone) {
    const n = Number.parseInt(standalone[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return n;
  }
  const trailing = cleaned.trim().match(/\s([1-9]\d?)$/);
  if (trailing) {
    const n = Number.parseInt(trailing[1], 10);
    if (Number.isFinite(n) && n >= 1 && n <= 30) return n;
  }
  return 1;
}

function extractRowPackagesFromContext(
  currentText: string,
  forwardLines: Array<{ text: string }>,
  shipment: string,
  reference: string,
): number {
  // 1. Priorizar celda numérica aislada (1..200) en las líneas posteriores a la comuna
  // (en CorreosChile la columna BULTOS viene entre REFERENCIA y SEGUIMIENTO, o justo después).
  for (const line of forwardLines) {
    const raw = line.text.trim();
    if (/^[1-9]\d{0,2}$/.test(raw)) {
      const n = Number.parseInt(raw, 10);
      if (Number.isFinite(n) && n >= 1 && n <= 200) return n;
    }
  }
  // 2. Buscar "bultos: N" o entero suelto dentro de la misma línea (quitando ref y tracking)
  const fromCurrent = extractPackagesCount(currentText, shipment, reference);
  if (fromCurrent > 1) return fromCurrent;
  for (const line of forwardLines) {
    const n = extractPackagesCount(line.text, shipment, reference);
    if (n > 1) return n;
  }
  return 1;
}

/**
 * Busca la ventana vertical de celdas que pertenecen a la misma fila cuando
 * Google Drive OCR separa cada columna de la tabla en su propio párrafo/línea.
 */
function buildRowContext(
  lines: Array<{ text: string; yCenter?: number }>,
  centerIdx: number,
  communeTarget: string,
  manifestNumber = '',
): {
  backward: Array<{ text: string }>;
  forward: Array<{ text: string }>;
  recipientText: string;
  reference: string;
  trackingFromLines: string[];
  displaySnippet: string;
} {
  const backward: Array<{ text: string }> = [];
  for (let k = centerIdx - 1; k >= Math.max(0, centerIdx - 4); k -= 1) {
    const t = lines[k].text;
    if (isHeaderLine(t)) break;
    if (looksLikeCommune(t, communeTarget)) break;
    if (isKnownCommuneOnlyLine(t)) break;
    // Si ya pasamos una línea de destinatario y encontramos otro número de seguimiento, es la fila anterior
    if (backward.length >= 1 && extractTrackingCandidates(t).length > 0) break;
    backward.unshift(lines[k]);
  }

  const forward: Array<{ text: string }> = [];
  let sawTracking = false;
  for (let k = centerIdx + 1; k <= Math.min(lines.length - 1, centerIdx + 6); k += 1) {
    const t = lines[k].text;
    if (isHeaderLine(t)) break;
    if (looksLikeCommune(t, communeTarget)) break;
    if (isKnownCommuneOnlyLine(t)) break;
    if (sawTracking && /distribucion|paquete|farmac|knop/i.test(ocrFuzzyNormalize(t))) break;
    const nums = extractTrackingCandidates(t);
    if (nums.length > 0) sawTracking = true;
    forward.push(lines[k]);
    if (sawTracking && forward.length >= 3) break;
  }

  const currentText = lines[centerIdx].text;
  const recipientText = [...backward.map((l) => l.text), currentText].join(' ');
  const fullWindow = [
    ...backward.map((l) => l.text),
    currentText,
    ...forward.map((l) => l.text),
  ];

  // Buscar tracking primero en cada línea individual (misma línea, luego hacia adelante, luego hacia atrás)
  // para evitar concatenar un número de seguimiento con la cantidad de bultos de la línea siguiente.
  const trackingOrdered: string[] = [];
  const addNums = (text: string) => {
    for (const num of extractTrackingCandidates(text)) {
      if (!trackingOrdered.includes(num)) trackingOrdered.push(num);
    }
  };
  addNums(currentText);
  for (const item of forward) addNums(item.text);
  for (const item of backward) addNums(item.text);

  let reference = extractReference(currentText);
  if (!reference) {
    for (const item of [...forward, ...backward]) {
      reference = extractReference(item.text);
      if (reference) break;
    }
  }
  // Respaldo dentro de la misma fila para referencias numéricas simples (ej. "600083")
  // ubicadas entre COMUNA y BULTOS/SEGUIMIENTO.
  if (!reference) {
    const exclude = new Set<string>(trackingOrdered);
    if (manifestNumber) exclude.add(manifestNumber.replace(/\s+/g, '').toUpperCase());
    for (const item of forward) {
      reference = extractPlainRowReference(item.text, exclude, true);
      if (reference) break;
    }
    if (!reference) {
      reference = extractPlainRowReference(currentText, exclude, false);
    }
  }

  // Si la línea con ANTOFAGASTA es muy corta (solo la celda de comuna), mostrar contexto útil
  const displaySnippet =
    currentText.length <= 24 && fullWindow.length > 1
      ? fullWindow.join(' · ').slice(0, 140)
      : currentText.slice(0, 140);

  return {
    backward,
    forward,
    recipientText,
    reference,
    trackingFromLines: trackingOrdered,
    displaySnippet,
  };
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
  candidateTrackingNumbers: string[];
  candidateReferences: string[];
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
    .filter((line) => line.text.length >= 1);

  const candidateTrackingNumbers = extractAllTrackingNumbers(cleanLines);
  const candidateReferences = extractAllReferences(cleanLines);

  // Detectar si Google Drive OCR devolvió la tabla en bloques por columna
  // (ej. lista de N comunas seguidas de N referencias y/o N números de seguimiento).
  const columnPairedByLineIdx = new Map<number, string>();
  const columnRefByLineIdx = new Map<number, string>();
  const communeBlockIndices: number[] = [];
  for (let i = 0; i < cleanLines.length; i += 1) {
    if (isKnownCommuneOnlyLine(cleanLines[i].text)) {
      communeBlockIndices.push(i);
    }
  }
  if (communeBlockIndices.length >= 2) {
    const first = communeBlockIndices[0];
    const last = communeBlockIndices[communeBlockIndices.length - 1];
    const isColumnCluster = last - first <= communeBlockIndices.length * 2;
    if (isColumnCluster) {
      if (candidateTrackingNumbers.length === communeBlockIndices.length) {
        for (let idx = 0; idx < communeBlockIndices.length; idx += 1) {
          columnPairedByLineIdx.set(communeBlockIndices[idx], candidateTrackingNumbers[idx]);
        }
      }
      if (candidateReferences.length === communeBlockIndices.length) {
        for (let idx = 0; idx < communeBlockIndices.length; idx += 1) {
          columnRefByLineIdx.set(communeBlockIndices[idx], candidateReferences[idx]);
        }
      }
    }
  }

  for (let i = 0; i < cleanLines.length; i += 1) {
    const current = cleanLines[i];
    if (isHeaderLine(current.text)) continue;

    const isCommuneHere = looksLikeCommune(current.text, communeTarget);
    const rowCtx = isCommuneHere
      ? buildRowContext(cleanLines, i, communeTarget, options.manifestNumber)
      : null;

    if (isCommuneHere && rowCtx) {
      hasTargetCommune = true;
      if (matchedLines.length < 8 && !matchedLines.includes(rowCtx.displaySnippet)) {
        matchedLines.push(rowCtx.displaySnippet);
      }
    }

    if (!options.ignoreTargetFilter && !isCommuneHere) {
      continue;
    }

    if (
      options.ignoreTargetFilter &&
      !isCommuneHere &&
      extractTrackingCandidates(current.text).length === 0
    ) {
      continue;
    }

    const windowForRecipient = rowCtx
      ? rowCtx.recipientText
      : [cleanLines[i - 1]?.text ?? '', current.text, cleanLines[i + 1]?.text ?? '']
          .filter(Boolean)
          .join(' ');

    const recipientMatches =
      options.ignoreTargetFilter ||
      options.communeOnly ||
      !options.recipientFilter ||
      looksLikeRecipientNumber(windowForRecipient, options.recipientFilter);

    // 1. Buscar código de barras cercano verticalmente si se entregó alguno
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

    // 2. Emparejar desde la misma fila/celdas vecinas (soporta tablas con 1 celda por línea)
    if (!matchedShipment) {
      const candidates = rowCtx
        ? rowCtx.trackingFromLines
        : extractTrackingCandidates(current.text);
      const pick = candidates.find((num) => !seenShipments.has(num));
      if (pick) matchedShipment = pick;
    }

    // 3. Respaldo seguro por índice de columna si el bloque de comunas y seguimientos coincide 1:1
    if (!matchedShipment && columnPairedByLineIdx.has(i)) {
      const colPick = columnPairedByLineIdx.get(i)!;
      if (!seenShipments.has(colPick)) matchedShipment = colPick;
    }

    const reference =
      (rowCtx
        ? rowCtx.reference
        : extractReference(current.text) || extractReference(windowForRecipient)) ||
      columnRefByLineIdx.get(i) ||
      '';
    const recipientLabel = /knop|local|farmac/i.test(ocrFuzzyNormalize(windowForRecipient))
      ? options.recipientFilter || 'FARMACIAS KNOP LOCAL 121'
      : (rowCtx?.backward.map((l) => l.text).join(' ') || current.text).slice(0, 70);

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

    const expectedPackages = rowCtx
      ? extractRowPackagesFromContext(current.text, rowCtx.forward, matchedShipment, reference)
      : extractPackagesCount(current.text, matchedShipment, reference);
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
    candidateTrackingNumbers,
    candidateReferences,
    hasTargetCommune,
    communeOnlyMatches,
    unreadableTrackingCount,
  };
}

/**
 * Analiza filas estructuradas de una tabla HTML (<tr>/<td>) o de Google Docs
 * devuelta por GmailBridge.gs v1.2.0 para mantener cada fila bloqueada
 * (Destinatario, Comuna, Referencia, Seguimiento y Bultos sin cruzar filas).
 */
export function parseTableRowsToShipments(
  tableRows: string[][],
  options: {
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
  matchedRowCells: string[][];
  candidateTrackingNumbers: string[];
  candidateReferences: string[];
  hasTargetCommune: boolean;
  communeOnlyMatches: LocalOcrResult['communeOnlyMatches'];
  unreadableTrackingCount: number;
  dataRowCount: number;
} {
  const communeTarget = options.communeFilter || 'ANTOFAGASTA';
  const importedAt = Date.now();
  const entries: ManifestShipment[] = [];
  const seenShipments = new Set<string>();
  const matchedLines: string[] = [];
  const matchedRowCells: string[][] = [];
  const communeOnlyMatches: LocalOcrResult['communeOnlyMatches'] = [];
  let hasTargetCommune = false;
  let unreadableTrackingCount = 0;
  let dataRowCount = 0;

  const cleanRows = tableRows
    .map((row) =>
      Array.isArray(row)
        ? row.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim())
        : [],
    )
    .filter((row) => row.some((c) => c.length > 0));

  let recipientCol = -1;
  let communeCol = -1;
  let referenceCol = -1;
  let trackingCol = -1;
  let packagesCol = -1;

  const isTableHeaderRow = (cells: string[]): boolean => {
    const norm = normalizeManifestMatchText(cells.join(' '));
    let hits = 0;
    if (norm.includes('destinatario')) hits += 1;
    if (norm.includes('comuna')) hits += 1;
    if (norm.includes('referencia')) hits += 1;
    if (norm.includes('seguimiento')) hits += 1;
    if (norm.includes('bulto') || norm.includes('pieza')) hits += 1;
    if (norm.includes('producto')) hits += 1;
    if (norm.includes('envio')) hits += 1;
    if (norm.includes('guia')) hits += 1;
    return hits >= 2;
  };

  const assignHeaderCols = (cells: string[]): void => {
    cells.forEach((cell, idx) => {
      const norm = normalizeManifestMatchText(cell);
      if (!norm) return;
      if (recipientCol === -1 && (norm.includes('destinatario') || norm.includes('cliente'))) {
        recipientCol = idx;
      } else if (communeCol === -1 && (norm.includes('comuna') || norm.includes('destino') || norm.includes('ciudad'))) {
        communeCol = idx;
      } else if (
        referenceCol === -1 &&
        (norm.includes('referencia') || norm.includes('guia') || norm.includes('factura'))
      ) {
        referenceCol = idx;
      } else if (
        norm.includes('seguimiento') ||
        norm.includes('tracking') ||
        (trackingCol === -1 && (norm.includes('codigo') || norm.includes('n envio')))
      ) {
        trackingCol = idx;
      } else if (
        packagesCol === -1 &&
        (norm.includes('bulto') || norm.includes('pieza') || norm.includes('cant'))
      ) {
        packagesCol = idx;
      }
    });
  };

  const rowLines = cleanRows.map((cells) => ({ text: cells.join(' ') }));
  const candidateTrackingNumbers = extractAllTrackingNumbers(rowLines);
  const candidateReferences = extractAllReferences(rowLines);

  for (let rowIdx = 0; rowIdx < cleanRows.length; rowIdx += 1) {
    const cells = cleanRows[rowIdx];
    const nonEmptyCells = cells.filter(Boolean);
    if (nonEmptyCells.length === 0) continue;

    if (isTableHeaderRow(cells)) {
      assignHeaderCols(cells);
      continue;
    }

    dataRowCount += 1;
    const rowText = nonEmptyCells.join(' ');
    const communeCellText = communeCol >= 0 && communeCol < cells.length ? cells[communeCol] : '';
    const isCommuneHere =
      (communeCellText ? looksLikeCommune(communeCellText, communeTarget) : false) ||
      cells.some((cell) => looksLikeCommune(cell, communeTarget));

    if (isCommuneHere) {
      hasTargetCommune = true;
      const snippet = nonEmptyCells.join(' | ').slice(0, 180);
      if (matchedLines.length < 8 && !matchedLines.includes(snippet)) {
        matchedLines.push(snippet);
      }
      if (matchedRowCells.length < 8) {
        matchedRowCells.push(nonEmptyCells.slice(0, 10));
      }
    }

    if (!options.ignoreTargetFilter && !isCommuneHere) {
      continue;
    }

    if (
      options.ignoreTargetFilter &&
      !isCommuneHere &&
      extractTrackingCandidates(rowText).length === 0
    ) {
      continue;
    }

    const recipientCellText =
      recipientCol >= 0 && recipientCol < cells.length ? cells[recipientCol] : '';
    const recipientMatches =
      options.ignoreTargetFilter ||
      options.communeOnly ||
      !options.recipientFilter ||
      (recipientCellText ? looksLikeRecipientNumber(recipientCellText, options.recipientFilter) : false) ||
      looksLikeRecipientNumber(rowText, options.recipientFilter);

    // 1. Buscar seguimiento únicamente en ESTA misma fila (columna SEGUIMIENTO primero)
    let matchedShipment = '';
    if (trackingCol >= 0 && trackingCol < cells.length && cells[trackingCol]) {
      const colCandidates = extractTrackingCandidates(cells[trackingCol]);
      const pick = colCandidates.find((num) => !seenShipments.has(num));
      if (pick) matchedShipment = pick;
    }
    if (!matchedShipment) {
      for (const cell of nonEmptyCells) {
        const cellCandidates = extractTrackingCandidates(cell);
        const pick = cellCandidates.find((num) => !seenShipments.has(num));
        if (pick) {
          matchedShipment = pick;
          break;
        }
      }
    }

    // 2. Buscar referencia únicamente en ESTA misma fila (columna REFERENCIA primero)
    let reference = '';
    if (referenceCol >= 0 && referenceCol < cells.length && cells[referenceCol]) {
      const refCell = cells[referenceCol];
      reference = extractReference(refCell);
      if (!reference) {
        const normCell = normalizeRefToken(refCell);
        const isDate = /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(normCell);
        if (
          normCell.length >= 4 &&
          normCell.length <= 24 &&
          /\d/.test(normCell) &&
          !isDate &&
          normCell !== matchedShipment
        ) {
          reference = normCell;
        }
      }
    }
    if (!reference) {
      for (const cell of nonEmptyCells) {
        if (matchedShipment && cell.replace(/\D+/g, '') === matchedShipment) continue;
        reference = extractReference(cell);
        if (reference) break;
      }
    }
    if (!reference) {
      const exclude = new Set<string>();
      if (matchedShipment) exclude.add(matchedShipment);
      if (options.manifestNumber) exclude.add(options.manifestNumber.replace(/\s+/g, '').toUpperCase());
      for (let cIdx = 1; cIdx < nonEmptyCells.length; cIdx += 1) {
        const cell = nonEmptyCells[cIdx];
        reference = extractPlainRowReference(cell, exclude, true);
        if (reference) break;
      }
    }

    // 3. Bultos en ESTA misma fila
    let expectedPackages = 1;
    if (packagesCol >= 0 && packagesCol < cells.length && cells[packagesCol]) {
      const pkgText = cells[packagesCol].trim();
      if (/^\d{1,3}$/.test(pkgText)) {
        const n = Number.parseInt(pkgText, 10);
        if (Number.isFinite(n) && n >= 1 && n <= 200) expectedPackages = n;
      } else {
        expectedPackages = extractPackagesCount(pkgText, matchedShipment, reference);
      }
    } else {
      const standaloneCell = nonEmptyCells.find(
        (c) =>
          c !== matchedShipment &&
          c !== reference &&
          /^[1-9]\d{0,2}$/.test(c.trim()) &&
          // Evitar confundir el número de fila (primera celda) con los bultos
          c !== nonEmptyCells[0],
      );
      if (standaloneCell) {
        expectedPackages = Number.parseInt(standaloneCell.trim(), 10);
      } else {
        expectedPackages = extractPackagesCount(rowText, matchedShipment, reference);
      }
    }

    const recipientLabel =
      recipientCellText ||
      (/knop|local|farmac/i.test(ocrFuzzyNormalize(rowText))
        ? options.recipientFilter || 'FARMACIAS KNOP LOCAL 121'
        : nonEmptyCells.find((c) => /[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,}/.test(c) && !looksLikeCommune(c, communeTarget)) ||
          rowText.slice(0, 70));

    if (!recipientMatches) {
      if (communeOnlyMatches.length < 10) {
        communeOnlyMatches.push({
          rowNumber: dataRowCount,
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

    entries.push({
      id: `mf_${options.manifestNumber}_${matchedShipment}`,
      manifestNumber: options.manifestNumber,
      manifestDate: options.manifestDate,
      rowNumber: dataRowCount,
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
    matchedRowCells,
    candidateTrackingNumbers,
    candidateReferences,
    hasTargetCommune,
    communeOnlyMatches,
    unreadableTrackingCount,
    dataRowCount,
  };
}

/**
 * Procesa el resultado devuelto por Google Drive OCR (GmailBridge.gs v1.2.0).
 * Prioriza las filas de tabla HTML/Docs (<tr>/<td>) cuando están presentes para
 * mantener unidos Destinatario, Comuna, Referencia y Seguimiento en la misma fila.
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
    tableRows?: string[][];
    tableSource?: 'html' | 'doc' | 'none';
  },
): LocalOcrResult {
  const subjectInfo = extractSubjectManifestInfo(options.subject, options.emailDateMs);
  const cleanTableRows = Array.isArray(options.tableRows)
    ? options.tableRows.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim().length > 0))
    : [];
  const tableSource: 'html' | 'doc' | 'none' =
    cleanTableRows.length > 0
      ? options.tableSource === 'html' || options.tableSource === 'doc'
        ? options.tableSource
        : 'html'
      : 'none';

  const fullText = [
    ...ocrLines,
    ...cleanTableRows.map((row) => row.join(' ')),
  ].join(' ');

  const headerMatch =
    fullText.match(/\b(\d{2}-\d{2}-\d{4}_\d+_\d+)\b/) ||
    fullText.match(/N[uú]mero\s*:?\s*(\d{5,15})/i) ||
    fullText.match(/MANIFIESTO\s*(?:N[°ºo.]*\s*)?((?=[A-Z0-9_-]*\d)[A-Z0-9_-]{5,28})/i);
  const manifestNumber =
    (headerMatch ? headerMatch[1].trim() : '') ||
    subjectInfo.manifestNumber ||
    options.filename.replace(/\.pdf$/i, '').trim() ||
    `DRV-${Date.now()}`;
  const headerDateMatch = fullText.match(/Fecha\s*Creaci[oó]n\s*:?\s*(\d{1,2})[/-](\d{1,2})[/-](20\d{2})/i);
  const manifestDate =
    subjectInfo.manifestDate ||
    (headerDateMatch
      ? `${headerDateMatch[1].padStart(2, '0')}-${headerDateMatch[2].padStart(2, '0')}-${headerDateMatch[3]}`
      : '');

  const tableParsed =
    cleanTableRows.length > 0
      ? parseTableRowsToShipments(cleanTableRows, {
          manifestNumber,
          manifestDate,
          filename: options.filename,
          source: options.source,
          gmailMessageId: options.gmailMessageId,
          recipientFilter: options.recipientFilter,
          communeFilter: options.communeFilter,
          communeOnly: options.communeOnly,
          ignoreTargetFilter: options.ignoreTargetFilter,
        })
      : null;

  if (tableParsed && (tableParsed.hasTargetCommune || tableParsed.entries.length > 0)) {
    const lineCandidates =
      tableParsed.entries.length === 0
        ? parseOcrLinesToShipments(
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
          )
        : null;

    const candidateTrackingNumbers = [
      ...new Set([
        ...tableParsed.candidateTrackingNumbers,
        ...(lineCandidates?.candidateTrackingNumbers ?? []),
      ]),
    ];
    const candidateReferences = [
      ...new Set([
        ...tableParsed.candidateReferences,
        ...(lineCandidates?.candidateReferences ?? []),
      ]),
    ];

    return {
      manifestNumber,
      manifestDate,
      hasTargetCommune: true,
      ocrTextSample: fullText.replace(/\s+/g, ' ').trim().slice(0, 280),
      matchedLines: tableParsed.matchedLines,
      candidateTrackingNumbers,
      candidateReferences,
      decodedBarcodes: [],
      entries: tableParsed.entries,
      communeOnlyMatches: tableParsed.communeOnlyMatches,
      unreadableTrackingCount: tableParsed.unreadableTrackingCount,
      pagesScanned: 1,
      tableRowCount: cleanTableRows.length,
      tableSource,
      matchedRowCells: tableParsed.matchedRowCells,
    };
  }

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
    candidateTrackingNumbers: parsed.candidateTrackingNumbers,
    candidateReferences: parsed.candidateReferences,
    decodedBarcodes: [],
    entries: parsed.entries,
    communeOnlyMatches: parsed.communeOnlyMatches,
    unreadableTrackingCount: parsed.unreadableTrackingCount,
    pagesScanned: 1,
    tableRowCount: cleanTableRows.length,
    tableSource,
    matchedRowCells: [],
  };
}
