import type { CountSession, ManifestShipment, PackageScan } from '../types';
import { normalizeCode } from './barcode';
import { extractOrderNumberFromDispatch } from './knopDispatchShared';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildManifestByShipmentMap,
  extractReferenceSearchTokens,
  findDispatchForPackage,
  parsePackageBarcode,
  resolvePackageParts,
} from './packages';

export interface StockTransferLine {
  line?: string;
  code: string;
  description: string;
  quantity: number;
  origin?: string;
  lot?: string;
  expiry?: string;
}

export interface StockTransferAggregatedItem {
  code: string;
  description: string;
  quantity: number;
  lots: Array<{ lot: string; expiry: string; quantity: number }>;
}

export interface ParsedStockTransfer {
  guideNumber: string;
  baseDocument: string;
  transferDate: string;
  originWarehouse: string;
  destinationStore: string;
  operator: string;
  status: string;
  subject: string;
  messageId?: string;
  dateMs?: number;
  matchedTokens?: string[];
  preloadedAt?: number;
  lines: StockTransferLine[];
  items: StockTransferAggregatedItem[];
  totalUnits: number;
}

export interface TransferEmailCandidate {
  messageId?: string;
  subject: string;
  from: string;
  dateMs: number;
  bodyHtml: string;
  bodyText: string;
  tableRows?: string[][];
}

export interface ShipmentTransferLookup {
  inputKind: 'carrier' | 'container' | 'order' | 'shipment' | 'reference' | 'empty';
  rawInput: string;
  shipment?: string;
  packageNumber?: string;
  routing?: string;
  manifest?: ManifestShipment;
  recipient?: string;
  commune?: string;
  referenceRaw?: string;
  dispatchOrders: string[];
  dispatchInvoices: string[];
  searchTokens: string[];
  hasCrossReference: boolean;
  matchingSessions: CountSession[];
}

const HTML_NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  uuml: 'ü',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Uuml: 'Ü',
  Ntilde: 'Ñ',
  ordm: 'º',
  deg: '°',
};

function decodeHtmlEntities(text: string): string {
  return String(text ?? '')
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&([a-z]+);/gi, (match, name) => HTML_NAMED_ENTITIES[name] ?? match);
}

function cleanCell(raw: string): string {
  return decodeHtmlEntities(
    String(raw ?? '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[\u00a0\s]+/g, ' ')
    .trim();
}

function stripHtmlToText(html: string): string {
  if (!html) return '';
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|h[1-6]|tr|li|section|header|article|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withBreaks)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripFold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Extrae filas de tablas HTML sin depender del DOM del navegador (funciona también en Node tests). */
export function parseHtmlTableRowsClient(html: string): string[][] {
  if (!html || !/<tr[\s>]/i.test(html)) return [];
  const cleanHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const rows: string[][] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(cleanHtml)) !== null) {
    const inner = trMatch[1];
    // Ignorar filas contenedoras que anidan otra tabla adentro
    if (/<table\b/i.test(inner)) continue;
    const cells: string[] = [];
    const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(inner)) !== null) {
      cells.push(cleanCell(cellMatch[1]));
    }
    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}

function parseTransferQuantity(raw: string): number {
  const cleaned = String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!cleaned) return Number.NaN;
  // Formato miles chileno (1.250) sin decimales
  if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
    return Number.parseInt(cleaned.replace(/\./g, ''), 10);
  }
  const normalized = cleaned.replace(/\s+/g, '').replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return Number.NaN;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : Number.NaN;
}

function looksLikeTransferCode(raw: string): boolean {
  const clean = normalizeCode(raw).replace(/\s+/g, '');
  if (!clean || clean.length < 4 || clean.length > 32) return false;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(clean)) return false;
  return /^[A-Z0-9-]+$/i.test(clean) && /\d/.test(clean);
}

function looksLikeDateValue(raw: string): boolean {
  return /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(raw.trim());
}

function extractTransferMetadata(
  rows: string[][],
  bodyText: string,
  subject = '',
): {
  guideNumber: string;
  baseDocument: string;
  transferDate: string;
  originWarehouse: string;
  destinationStore: string;
  operator: string;
  status: string;
} {
  const rowText = rows.map((row) => row.join(' ')).join('\n');
  const combined = [subject, bodyText, rowText].filter(Boolean).join('\n');

  const pick = (regex: RegExp): string => {
    const match = combined.match(regex);
    return match?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  };

  let guideNumber =
    pick(/n[uú]mero\s+de\s+gu[ií]a\s*:?\s*([A-Z0-9-]{3,20})/i) ||
    pick(/n[°º.]?\s*gu[ií]a\s*:?\s*([A-Z0-9-]{3,20})/i);
  let baseDocument = pick(/documento\s+base\s*:?\s*([A-Z0-9-]{3,20})/i);
  let transferDate = pick(
    /fecha(?:\s+emisi[oó]n)?\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(?:\s+\d{1,2}:\d{2})?)/i,
  );
  let originWarehouse = pick(/bodega\s+origen\s*:?\s*([A-Z0-9_-]{1,20})/i);
  let destinationStore = pick(/local\s+destino\s*:?\s*([A-Z0-9_-]{1,20})/i);
  let operator = pick(
    /operador(?:\s+bodega)?\s*:?\s*([A-Z0-9._ -]{2,40}?)(?=\s+(?:Estado|Local\s+Destino|Bodega|Fecha|L[ií]nea\b)|[\r\n]|$)/i,
  );
  let status = pick(
    /estado\s*:?\s*([A-Za-zÁÉÍÓÚáéíóúÑñ _-]{3,35}?)(?=\s+(?:Operador|Bodega|Local|Fecha|L[ií]nea\b)|[\r\n]|$)/i,
  );

  // Respaldo si las celdas vienen separadas label | valor
  for (const row of rows) {
    for (let i = 0; i < row.length - 1; i += 1) {
      const label = stripFold(row[i]).replace(/[:\s]+/g, ' ').trim();
      const val = row[i + 1]?.trim() ?? '';
      if (!val) continue;
      if (!guideNumber && (label === 'numero de guia' || label === 'n guia')) guideNumber = val;
      else if (!baseDocument && label === 'documento base') baseDocument = val;
      else if (!transferDate && label === 'fecha') transferDate = val;
      else if (!originWarehouse && label === 'bodega origen') originWarehouse = val;
      else if (!destinationStore && label === 'local destino') destinationStore = val;
      else if (!operator && (label === 'operador bodega' || label === 'operador')) operator = val;
      else if (!status && label === 'estado') status = val;
    }
  }

  return {
    guideNumber,
    baseDocument,
    transferDate,
    originWarehouse,
    destinationStore,
    operator,
    status,
  };
}

interface ColumnMap {
  headerIndex: number;
  line: number;
  code: number;
  description: number;
  quantity: number;
  origin: number;
  lot: number;
  expiry: number;
}

function detectHeaderColumns(rows: string[][]): ColumnMap | null {
  for (let i = 0; i < rows.length; i += 1) {
    const folded = rows[i].map(stripFold);
    const code = folded.findIndex(
      (c) => c === 'codigo' || c === 'sku' || c === 'codigo barras' || c.includes('codigo'),
    );
    const quantity = folded.findIndex(
      (c) => c === 'cantidad' || c === 'cant' || c === 'cant.' || c.includes('cantidad'),
    );
    if (code === -1 || quantity === -1) continue;
    const description = folded.findIndex(
      (c) => c.includes('descripcion') || c.includes('producto') || c.includes('detalle'),
    );
    const line = folded.findIndex((c) => c === 'linea' || c === 'lin' || c === '#');
    const origin = folded.findIndex((c) => c === 'origen' || c === 'bodega');
    const lot = folded.findIndex((c) => c === 'lote');
    const expiry = folded.findIndex((c) => c.includes('vencimiento') || c.includes('vence'));
    return {
      headerIndex: i,
      line,
      code,
      description,
      quantity,
      origin,
      lot,
      expiry,
    };
  }
  return null;
}

function parseLinesFromRows(rows: string[][]): StockTransferLine[] {
  const cols = detectHeaderColumns(rows);
  if (!cols) return [];
  const lines: StockTransferLine[] = [];
  for (let i = cols.headerIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.length === 0) continue;
    const rawCode = normalizeCode(row[cols.code] ?? '').replace(/\s+/g, '');
    const qty = parseTransferQuantity(row[cols.quantity] ?? '');
    if (!looksLikeTransferCode(rawCode) || !Number.isFinite(qty) || qty <= 0) continue;

    const description =
      (cols.description >= 0 ? row[cols.description] : row[cols.code + 1])?.trim() ||
      `Producto ${rawCode}`;
    const line = cols.line >= 0 ? row[cols.line]?.trim() : undefined;
    const origin = cols.origin >= 0 ? row[cols.origin]?.trim() : undefined;
    const lot = cols.lot >= 0 ? row[cols.lot]?.trim() : undefined;
    const expiry = cols.expiry >= 0 ? row[cols.expiry]?.trim() : undefined;

    lines.push({
      ...(line ? { line } : {}),
      code: rawCode,
      description,
      quantity: qty,
      ...(origin ? { origin } : {}),
      ...(lot ? { lot } : {}),
      ...(expiry ? { expiry } : {}),
    });
  }
  return lines;
}

function parseLinesFromPlainText(text: string): StockTransferLine[] {
  if (!text) return [];
  const rawLines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);

  // 1) Intentar primero líneas tabuladas o separadas por >=2 espacios (ej. pegado desde Excel / Gmail)
  const splitRows = rawLines
    .map((line) =>
      line.includes('\t')
        ? line.split('\t').map((c) => c.trim())
        : line.split(/\s{2,}/).map((c) => c.trim()),
    )
    .filter((cells) => cells.length >= 3);

  const fromCols = parseLinesFromRows(splitRows);
  if (fromCols.length > 0) return fromCols;

  // Sin encabezado explícito pero con columnas tabuladas: [línea?] | código | descripción | cantidad | ...
  const tabResults: StockTransferLine[] = [];
  for (const cells of splitRows) {
    let idx = 0;
    let lineNum: string | undefined;
    if (/^\d{1,3}$/.test(cells[0]) && cells[1] && looksLikeTransferCode(cells[1])) {
      lineNum = cells[0];
      idx = 1;
    }
    const rawCode = normalizeCode(cells[idx] ?? '').replace(/\s+/g, '');
    if (!looksLikeTransferCode(rawCode)) continue;
    const description = (cells[idx + 1] ?? '').trim();
    const qty = parseTransferQuantity(cells[idx + 2] ?? '');
    if (!description || !Number.isFinite(qty) || qty <= 0) continue;

    const rest = cells.slice(idx + 3);
    const origin = rest[0] && /^[A-Z0-9]{2,6}$/i.test(rest[0]) ? rest[0] : undefined;
    const expiry = rest.find((c) => looksLikeDateValue(c));
    const lot = rest.find((c, pos) => pos > (origin ? 0 : -1) && c && c !== expiry && c !== origin);

    tabResults.push({
      ...(lineNum ? { line: lineNum } : {}),
      code: rawCode,
      description,
      quantity: qty,
      ...(origin ? { origin } : {}),
      ...(lot ? { lot } : {}),
      ...(expiry ? { expiry } : {}),
    });
  }
  if (tabResults.length > 0) return tabResults;

  // 2) Respaldo línea a línea cuando se pegó como texto corrido
  // Formato: [0 ] 2690000005525 GUATERO DE SEMILLA... 7 [080] [22122026] [30-12-2031]
  const regexResults: StockTransferLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const m = line.match(
      /^(?:(\d{1,3})\s+)?([A-Z0-9]{6,18})\s+(.+?)\s+(\d+(?:[.,]\d+)?)(?:\s+([A-Z0-9]{2,6}))?(?:\s+([A-Z0-9-]{2,20}))?(?:\s+(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}))?\s*$/i,
    );
    if (m) {
      const qty = parseTransferQuantity(m[4]);
      const code = normalizeCode(m[2]).replace(/\s+/g, '');
      const desc = m[3].trim();
      if (looksLikeTransferCode(code) && Number.isFinite(qty) && qty > 0 && !/^(fecha|guia|documento|codigo)$/i.test(desc)) {
        regexResults.push({
          ...(m[1] ? { line: m[1] } : {}),
          code,
          description: desc,
          quantity: qty,
          ...(m[5] ? { origin: m[5] } : {}),
          ...(m[6] ? { lot: m[6] } : {}),
          ...(m[7] ? { expiry: m[7] } : {}),
        });
        continue;
      }
    }
  }
  return regexResults;
}

function aggregateTransferLines(lines: StockTransferLine[]): StockTransferAggregatedItem[] {
  const byCode = new Map<string, StockTransferAggregatedItem>();
  for (const line of lines) {
    const code = normalizeCode(line.code).replace(/\s+/g, '');
    if (!code || !Number.isFinite(line.quantity) || line.quantity <= 0) continue;
    const lotEntry =
      line.lot || line.expiry
        ? {
            lot: line.lot || 'Sin lote',
            expiry: line.expiry || '',
            quantity: line.quantity,
          }
        : null;
    const existing = byCode.get(code);
    if (existing) {
      existing.quantity += line.quantity;
      if (
        (!existing.description || existing.description.startsWith('Producto ')) &&
        line.description
      ) {
        existing.description = line.description;
      }
      if (lotEntry) existing.lots.push(lotEntry);
    } else {
      byCode.set(code, {
        code,
        description: line.description || `Producto ${code}`,
        quantity: line.quantity,
        lots: lotEntry ? [lotEntry] : [],
      });
    }
  }
  return [...byCode.values()];
}

export function parseStockTransferFromTableRows(
  rows: string[][],
  bodyText: string,
  meta?: { subject?: string; messageId?: string; dateMs?: number },
): ParsedStockTransfer | null {
  let lines = parseLinesFromRows(rows);
  if (lines.length === 0) {
    lines = parseLinesFromPlainText(bodyText);
  }
  if (lines.length === 0) return null;

  const items = aggregateTransferLines(lines);
  if (items.length === 0) return null;

  const info = extractTransferMetadata(rows, bodyText, meta?.subject);
  const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    ...info,
    subject: meta?.subject?.trim() || '',
    ...(meta?.messageId ? { messageId: meta.messageId } : {}),
    ...(meta?.dateMs ? { dateMs: meta.dateMs } : {}),
    lines,
    items,
    totalUnits,
  };
}

export function parseStockTransferMessage(msg: TransferEmailCandidate): ParsedStockTransfer | null {
  const htmlRows = msg.bodyHtml ? parseHtmlTableRowsClient(msg.bodyHtml) : [];
  const rows =
    msg.tableRows && msg.tableRows.length > 0
      ? msg.tableRows
      : htmlRows;
  const htmlText = msg.bodyHtml ? stripHtmlToText(msg.bodyHtml) : '';
  const fallbackText =
    [msg.bodyText?.trim(), htmlText].filter(Boolean).join('\n') ||
    htmlRows.map((row) => row.join('\t')).join('\n');
  return parseStockTransferFromTableRows(rows, fallbackText, {
    subject: msg.subject,
    messageId: msg.messageId,
    dateMs: msg.dateMs,
  });
}

export function parsePastedStockTransfer(textOrHtml: string): ParsedStockTransfer | null {
  const raw = String(textOrHtml ?? '').trim();
  if (!raw) return null;
  const hasHtml = /<(?:tr|td|th|table|p|div|br)\b/i.test(raw);
  const htmlRows = /<tr[\s>]/i.test(raw) ? parseHtmlTableRowsClient(raw) : [];
  const plainText = hasHtml ? stripHtmlToText(raw) : raw;
  return parseStockTransferFromTableRows(htmlRows, plainText);
}

/**
 * Dado un código de bulto (CorreosChile 26 dígitos, envío de 12 dígitos, contenedor SSCC,
 * orden Knop o referencia directa), resuelve los datos cruzados en Bultos cerrados / Manifiestos
 * y busca sesiones de conteo existentes que coincidan con esa guía o referencia.
 */
export function resolveShipmentTransferLookup(
  rawInput: string,
  manifests: ManifestShipment[],
  packages: PackageScan[],
  sessions: CountSession[],
): ShipmentTransferLookup {
  const clean = normalizeCode(rawInput);
  if (!clean) {
    return {
      inputKind: 'empty',
      rawInput: '',
      dispatchOrders: [],
      dispatchInvoices: [],
      searchTokens: [],
      hasCrossReference: false,
      matchingSessions: [],
    };
  }

  const parsed = parsePackageBarcode(clean);
  const manifestMap = buildManifestByShipmentMap(manifests);
  const dispatchByOrder = buildDispatchByOrderMap(manifests);
  const dispatchByContainer = buildDispatchByContainerMap(manifests);

  let inputKind: ShipmentTransferLookup['inputKind'] = 'reference';
  let shipment = parsed.shipment;
  let packageNumber = parsed.packageNumber;
  let routing = parsed.routing;

  if (parsed.kind === 'carrier') {
    inputKind = 'carrier';
  } else if (/^\d{12}$/.test(clean.replace(/\D+/g, '')) && clean.replace(/\D+/g, '').length === 12) {
    inputKind = 'shipment';
    shipment = clean.replace(/\D+/g, '');
  } else if (parsed.kind === 'container') {
    inputKind = 'container';
  } else if (parsed.kind === 'order' && parsed.orderNumber) {
    const knownOrder =
      dispatchByOrder.has(parsed.orderNumber) ||
      packages.some((pkg) => !pkg.deletedAt && resolvePackageParts(pkg).orderNumber === parsed.orderNumber);
    inputKind = knownOrder ? 'order' : 'reference';
  }

  // Si escanearon un contenedor SSCC o una orden Knop, buscar si ya está amarrada a un envío Correos
  if (!shipment && (parsed.containerCode || parsed.orderNumber)) {
    for (const pkg of packages) {
      if (pkg.deletedAt) continue;
      const parts = resolvePackageParts(pkg);
      if (
        (parsed.containerCode && parts.containerCode === parsed.containerCode) ||
        (parsed.orderNumber && parts.orderNumber === parsed.orderNumber)
      ) {
        if (parts.shipment) {
          shipment = parts.shipment;
          routing = routing || parts.routing;
          packageNumber = packageNumber || parts.packageNumber;
          break;
        }
      }
    }
  }

  const manifest = shipment ? manifestMap.get(shipment) : undefined;
  const orderSet = new Set<string>();
  const invoiceSet = new Set<string>();

  if (parsed.orderNumber) orderSet.add(parsed.orderNumber);

  if (shipment) {
    for (const pkg of packages) {
      if (pkg.deletedAt) continue;
      const parts = resolvePackageParts(pkg);
      if (parts.shipment !== shipment) continue;
      if (parts.orderNumber) orderSet.add(parts.orderNumber);
      const dispatch = findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer);
      if (dispatch) {
        const ord = extractOrderNumberFromDispatch(dispatch);
        if (ord) orderSet.add(ord);
        if (dispatch.reference) {
          for (const inv of dispatch.reference.split(',').map((s) => s.trim()).filter(Boolean)) {
            invoiceSet.add(inv);
          }
        }
      }
    }
  } else if (parsed.containerCode || parsed.orderNumber) {
    const dispatch = findDispatchForPackage(
      { containerCode: parsed.containerCode, orderNumber: parsed.orderNumber },
      dispatchByOrder,
      dispatchByContainer,
    );
    if (dispatch) {
      const ord = extractOrderNumberFromDispatch(dispatch);
      if (ord) orderSet.add(ord);
      if (dispatch.reference) {
        for (const inv of dispatch.reference.split(',').map((s) => s.trim()).filter(Boolean)) {
          invoiceSet.add(inv);
        }
      }
    }
  }

  const dispatchOrders = [...orderSet];
  const dispatchInvoices = [...invoiceSet];

  const tokenList: string[] = [];
  const seenTokens = new Set<string>();
  const pushToken = (val?: string) => {
    for (const t of extractReferenceSearchTokens(val)) {
      if (!seenTokens.has(t)) {
        seenTokens.add(t);
        tokenList.push(t);
      }
    }
  };

  pushToken(manifest?.reference);
  for (const inv of dispatchInvoices) pushToken(inv);

  // Si escribió una referencia o guía directamente (ej. "606467" o "RT2496/1299991"), conservar sus tokens
  if (inputKind === 'reference' || (inputKind === 'order' && tokenList.length === 0)) {
    pushToken(clean);
  } else if (tokenList.length === 0 && shipment) {
    tokenList.push(shipment);
  }

  const matchTokens = tokenList.filter((t) => t.length >= 4);
  const matchingSessions = sessions
    .filter((s) => {
      if (s.deletedAt) return false;
      const haystack = `${s.name} ${s.scopeLabel ?? ''} ${s.notes}`.toUpperCase();
      if (matchTokens.some((t) => haystack.includes(t))) return true;
      if (shipment && haystack.includes(shipment)) return true;
      return false;
    })
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });

  return {
    inputKind,
    rawInput: clean,
    ...(shipment ? { shipment } : {}),
    ...(packageNumber ? { packageNumber } : {}),
    ...(routing ? { routing } : {}),
    ...(manifest ? { manifest } : {}),
    recipient: manifest?.recipient,
    commune: manifest?.commune,
    referenceRaw: manifest?.reference || (inputKind === 'reference' ? clean : undefined),
    dispatchOrders,
    dispatchInvoices,
    searchTokens: tokenList,
    hasCrossReference: Boolean(manifest || dispatchInvoices.length > 0 || dispatchOrders.length > 0),
    matchingSessions,
  };
}

export function buildTransferGmailQuery(tokens: string[]): string {
  const clean = [...new Set(tokens.map((t) => t.trim()).filter((t) => t.length >= 4))];
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  return `(${clean.join(' OR ')})`;
}

function normalizeToken(raw?: string): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function transferCacheKey(transfer: ParsedStockTransfer): string {
  if (transfer.messageId && transfer.messageId.trim()) {
    return `m:${transfer.messageId.trim()}`;
  }
  const guide = normalizeToken(transfer.guideNumber);
  const base = normalizeToken(transfer.baseDocument);
  if (guide || base) {
    return `g:${guide}|d:${base}`;
  }
  const firstCode = normalizeToken(transfer.items[0]?.code);
  return `s:${normalizeToken(transfer.subject).slice(0, 48)}|${firstCode}|${transfer.totalUnits}`;
}

export function mergePreloadedTransfers(
  existing: Record<string, ParsedStockTransfer>,
  incoming: ParsedStockTransfer[],
  options: { matchedTokens?: string[]; maxItems?: number; now?: number } = {},
): Record<string, ParsedStockTransfer> {
  const now = options.now ?? Date.now();
  const maxItems = options.maxItems ?? 120;
  const extraTokens = [
    ...new Set((options.matchedTokens ?? []).map(normalizeToken).filter((t) => t.length >= 4)),
  ];

  const next: Record<string, ParsedStockTransfer> = { ...existing };
  for (const item of incoming) {
    const key = transferCacheKey(item);
    const prev = next[key];
    const tokenSet = new Set<string>([
      ...(prev?.matchedTokens ?? []).map(normalizeToken),
      ...(item.matchedTokens ?? []).map(normalizeToken),
      ...extraTokens,
    ]);
    const g = normalizeToken(item.guideNumber);
    const b = normalizeToken(item.baseDocument);
    if (g.length >= 4) tokenSet.add(g);
    if (b.length >= 4) tokenSet.add(b);

    next[key] = {
      ...item,
      ...(tokenSet.size > 0 ? { matchedTokens: [...tokenSet] } : {}),
      preloadedAt: item.preloadedAt ?? now,
    };
  }

  const entries = Object.entries(next);
  if (entries.length <= maxItems) return next;

  entries.sort(([, a], [, b]) => {
    const tsA = a.preloadedAt ?? a.dateMs ?? 0;
    const tsB = b.preloadedAt ?? b.dateMs ?? 0;
    return tsB - tsA;
  });
  return Object.fromEntries(entries.slice(0, maxItems));
}

function transferMatchesToken(transfer: ParsedStockTransfer, token: string): boolean {
  const norm = normalizeToken(token);
  if (norm.length < 4) return false;
  const guide = normalizeToken(transfer.guideNumber);
  const base = normalizeToken(transfer.baseDocument);
  const subject = normalizeToken(transfer.subject);
  const stored = (transfer.matchedTokens ?? []).map(normalizeToken);
  return (
    guide === norm ||
    base === norm ||
    (guide.length >= 4 && guide.includes(norm)) ||
    (base.length >= 4 && base.includes(norm)) ||
    stored.includes(norm) ||
    (subject.length >= 4 && subject.includes(norm))
  );
}

/** Devuelve qué tokens de un lote (OR) corresponden realmente a esta guía. */
export function matchTransferToTokens(
  transfer: ParsedStockTransfer,
  tokens: string[],
): string[] {
  const cleanTokens = [
    ...new Set(tokens.map(normalizeToken).filter((t) => t.length >= 4)),
  ];
  return cleanTokens.filter((token) => transferMatchesToken(transfer, token));
}

/** Indica qué tokens solicitados aún no están cubiertos por las guías ya cargadas. */
export function findMissingTransferTokens(
  transfers: ParsedStockTransfer[],
  tokens: string[],
): string[] {
  const cleanTokens = [
    ...new Set(tokens.map(normalizeToken).filter((t) => t.length >= 4)),
  ];
  return cleanTokens.filter(
    (token) => !transfers.some((transfer) => transferMatchesToken(transfer, token)),
  );
}

/** Combina listas de guías evitando duplicados por llave de caché. */
export function dedupeTransfers(transfers: ParsedStockTransfer[]): ParsedStockTransfer[] {
  const byKey = new Map<string, ParsedStockTransfer>();
  for (const transfer of transfers) {
    const key = transferCacheKey(transfer);
    if (!byKey.has(key)) {
      byKey.set(key, transfer);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => (b.dateMs ?? b.preloadedAt ?? 0) - (a.dateMs ?? a.preloadedAt ?? 0),
  );
}

export function findPreloadedTransfersForTokens(
  transfers: Record<string, ParsedStockTransfer> | undefined,
  tokens: string[],
): ParsedStockTransfer[] {
  if (!transfers) return [];
  const cleanTokens = [
    ...new Set(tokens.map(normalizeToken).filter((t) => t.length >= 4)),
  ];
  if (cleanTokens.length === 0) return [];

  const matches: ParsedStockTransfer[] = [];
  for (const transfer of Object.values(transfers)) {
    if (cleanTokens.some((token) => transferMatchesToken(transfer, token))) {
      matches.push(transfer);
    }
  }

  matches.sort((a, b) => (b.dateMs ?? b.preloadedAt ?? 0) - (a.dateMs ?? a.preloadedAt ?? 0));
  return matches;
}

export function collectPendingTransferTokens(
  packages: PackageScan[],
  manifests: ManifestShipment[],
  preloadedTransfers: Record<string, ParsedStockTransfer>,
  checkedTokens: Record<string, number>,
  options: {
    now?: number;
    missingCooldownMs?: number;
    maxTokens?: number;
    force?: boolean;
    knownTokens?: string[];
  } = {},
): string[] {
  const now = options.now ?? Date.now();
  const missingCooldownMs = options.missingCooldownMs ?? 10 * 60_000;
  const maxTokens = options.maxTokens ?? 8;
  const knownSet = new Set(
    (options.knownTokens ?? []).map(normalizeToken).filter((t) => t.length >= 4),
  );

  const manifestMap = buildManifestByShipmentMap(manifests);
  const dispatchByOrder = buildDispatchByOrderMap(manifests);
  const dispatchByContainer = buildDispatchByContainerMap(manifests);

  const ordered = [...packages]
    .filter((pkg) => !pkg.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt);

  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string) => {
    for (const token of extractReferenceSearchTokens(raw)) {
      const norm = normalizeToken(token);
      if (norm.length < 4 || seen.has(norm)) continue;
      seen.add(norm);
      candidates.push(norm);
    }
  };

  for (const pkg of ordered) {
    const parts = resolvePackageParts(pkg);
    if (parts.shipment) {
      const manifest = manifestMap.get(parts.shipment);
      if (manifest?.reference) push(manifest.reference);
    }
    const dispatch = findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer);
    if (dispatch?.reference) {
      for (const piece of dispatch.reference.split(',')) {
        push(piece);
      }
    }
  }

  const pending: string[] = [];
  for (const token of candidates) {
    if (pending.length >= maxTokens) break;
    if (knownSet.has(token)) continue;
    if (findPreloadedTransfersForTokens(preloadedTransfers, [token]).length > 0) continue;
    if (!options.force) {
      const lastChecked = checkedTokens[token] ?? 0;
      if (lastChecked > 0 && now - lastChecked < missingCooldownMs) continue;
    }
    pending.push(token);
  }
  return pending;
}

