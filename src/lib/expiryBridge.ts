import type {
  AppConfig,
  CatalogProduct,
  CountSession,
  SessionSkuExpiry,
} from '../types';
import { normalizeCode } from './barcode';
import { detectThermalDocType, type SessionTransferSnapshot } from './thermalCountTicket';

export const DEFAULT_EXPIRY_BRIDGE_URL =
  'https://script.google.com/macros/s/AKfycbwg4ajjgx-fU2pjqY9HPqGMKI08LGtlZRabSfe0ONT1EX64yirG44FM4Oi6NTUTkeAD/exec';

export const DEFAULT_EXPIRY_SPREADSHEET_ID =
  '1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o';

export const EXPIRY_QUICK_YEARS = ['2027', '2028'] as const;

export interface TheoreticalExpiryOption {
  mm: string;
  yyyy: string;
  raw: string;
  guideNumber?: string;
}

export interface CatalogSheetEntry {
  code: string;
  description: string;
  rutProvider: string;
  providerName: string;
  family: string;
  mundo: string;
  pm: string;
}

export interface PolicySheetRule {
  sku: string;
  rut: string;
  provider: string;
  family: string;
  policy: string;
  days: number | '';
}

export interface ExpiryRemoteContext {
  fetchedAt: number;
  url: string;
  spreadsheetId: string;
  existingCuVc: Set<string>;
  catalogByCode: Map<string, CatalogSheetEntry>;
  policies: PolicySheetRule[];
  counts: {
    vencimientos: number;
    catalogo: number;
    politicas: number;
  };
}

export interface ExpirySyncBatchResult {
  syncedIds: Array<{ sessionId: string; sku: string; cuVc: string; skippedDuplicate: boolean }>;
  failedIds: Array<{ sessionId: string; sku: string; error: string }>;
  uploadedCount: number;
  duplicateCount: number;
}

export function cleanExpiryCode(raw: string | undefined | null): string {
  return String(raw ?? '').trim().replace(/\s+/g, '');
}

export function isValidExpiryMonth(mm: number | string): boolean {
  const num = Number.parseInt(String(mm ?? '').trim(), 10);
  return Number.isInteger(num) && num >= 1 && num <= 12;
}

export function isValidExpiryYear(yyyy: number | string): boolean {
  const raw = String(yyyy ?? '').trim();
  if (!/^\d{4}$/.test(raw)) return false;
  const num = Number.parseInt(raw, 10);
  return num >= 2000 && num <= 2100;
}

export function padExpiryMonth(mm: number | string): string {
  const num = Number.parseInt(String(mm ?? '').trim(), 10);
  if (!Number.isInteger(num) || num < 1 || num > 12) return '';
  return String(num).padStart(2, '0');
}

export function buildCuVc(
  sku: string,
  yyyy: number | string,
  mm: number | string,
): string {
  const cleanSku = cleanExpiryCode(sku);
  const cleanY = String(yyyy ?? '').trim();
  const cleanM = padExpiryMonth(mm);
  if (!cleanSku || !isValidExpiryYear(cleanY) || !cleanM) return '';
  return `${cleanSku}${cleanY}${cleanM}`;
}

export function getEndOfMonthFormatted(yyyy: number, mm: number): string {
  const d = new Date(yyyy, mm, 0);
  const dd = String(d.getDate()).padStart(2, '0');
  const monthStr = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${monthStr}/${d.getFullYear()}`;
}

export function formatExpiryTimestamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mi}:${ss}`;
}

export function resolveExpiryProductBarcode(
  product: Pick<CatalogProduct, 'sku' | 'barcodes'>,
  scannedBarcode?: string,
): string {
  const cleanScanned = cleanExpiryCode(scannedBarcode);
  if (cleanScanned && !/^NC-/i.test(cleanScanned)) return cleanScanned;
  const firstBarcode = cleanExpiryCode(product.barcodes?.[0]);
  if (firstBarcode) return firstBarcode;
  return cleanExpiryCode(product.sku).replace(/^NC-/i, '');
}

/**
 * Extrae mes (2 dígitos) y año (4 dígitos) desde formatos comunes de guía
 * (DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, MM/YYYY, MM-YY, etc.).
 */
export function parseTheoreticalExpiry(
  raw: string | undefined | null,
): { mm: string; yyyy: string } | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;

  // YYYY-MM-DD o YYYY/MM/DD
  let m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const yyyy = m[1];
    const mm = padExpiryMonth(m[2]);
    return mm && isValidExpiryYear(yyyy) ? { mm, yyyy } : null;
  }

  // DD-MM-YYYY o DD/MM/YYYY o DD-MM-YY
  m = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mm = padExpiryMonth(m[2]);
    return mm && isValidExpiryYear(yyyy) ? { mm, yyyy } : null;
  }

  // MM/YYYY o MM-YYYY o MM/YY
  m = text.match(/^(\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    const yyyy = m[2].length === 2 ? `20${m[2]}` : m[2];
    const mm = padExpiryMonth(m[1]);
    return mm && isValidExpiryYear(yyyy) ? { mm, yyyy } : null;
  }

  // YYYY/MM o YYYY-MM
  m = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) {
    const yyyy = m[1];
    const mm = padExpiryMonth(m[2]);
    return mm && isValidExpiryYear(yyyy) ? { mm, yyyy } : null;
  }

  return null;
}

function sameCodeCandidate(a: string, b: string): boolean {
  const normA = normalizeCode(a).replace(/\s+/g, '');
  const normB = normalizeCode(b).replace(/\s+/g, '');
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (/^\d+$/.test(normA) && /^\d+$/.test(normB)) {
    return normA.replace(/^0+/, '') === normB.replace(/^0+/, '');
  }
  return false;
}

/**
 * Busca las fechas de vencimiento teóricas informadas en la(s) guía(s) de la sesión
 * para un SKU / código de barras concreto.
 */
export function extractGuideTheoreticalExpiries(options: {
  sku: string;
  barcode?: string;
  transferSnapshot?: SessionTransferSnapshot | null;
}): TheoreticalExpiryOption[] {
  const snap = options.transferSnapshot;
  if (!snap) return [];

  const candidates = [options.sku, options.barcode].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  if (candidates.length === 0) return [];

  const out: TheoreticalExpiryOption[] = [];
  const seenYm = new Set<string>();

  const inspectLines = (
    lines: SessionTransferSnapshot['lines'] | undefined,
    guideNumber?: string,
  ) => {
    if (!lines) return;
    for (const line of lines) {
      if (!line.expiry) continue;
      const matchesProduct = candidates.some((cand) => sameCodeCandidate(line.code, cand));
      if (!matchesProduct) continue;
      const parsed = parseTheoreticalExpiry(line.expiry);
      if (!parsed) continue;
      const key = `${parsed.yyyy}-${parsed.mm}`;
      if (seenYm.has(key)) continue;
      seenYm.add(key);
      out.push({
        mm: parsed.mm,
        yyyy: parsed.yyyy,
        raw: line.expiry,
        guideNumber,
      });
    }
  };

  if (snap.guides && snap.guides.length > 0) {
    for (const guide of snap.guides) {
      inspectLines(guide.lines, guide.guideNumber || guide.baseDocument || undefined);
    }
  }
  inspectLines(snap.lines, snap.guideNumber || snap.baseDocument || undefined);

  return out;
}

/**
 * Determina si la captura de vencimientos está activa para una sesión.
 * - Si existe un ajuste explícito por sesión en `overrides[session.id]`, ese valor manda siempre.
 * - Por defecto: activado para guías de transferencia y facturas; desactivado para conteos generales/a ciegas.
 */
export function isSessionExpiryCaptureEnabled(options: {
  session: CountSession;
  transferMeta?: SessionTransferSnapshot | null;
  overrides?: Record<string, boolean>;
  bridgeEnabled?: boolean;
}): boolean {
  if (options.bridgeEnabled === false) return false;
  const { session, transferMeta, overrides } = options;
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, session.id)) {
    return Boolean(overrides[session.id]);
  }
  const docType = detectThermalDocType(session, transferMeta ?? null);
  if (docType === 'guia' || docType === 'factura') return true;
  const haystack = `${session.name} ${session.scopeLabel ?? ''}`;
  if (/\b(?:gu[ií]a|transferencia)\b/i.test(haystack)) return true;
  return false;
}

export interface ExternalExpiryRowInput {
  sku: string;
  mm: number | string;
  yyyy: number | string;
  producto?: string;
  rutProveedor?: string;
  politica?: string;
  diasRetiro?: number | string;
  mundo?: string;
  pm?: string;
  now?: Date;
}

export function toVencimientosRow14(
  item: ExternalExpiryRowInput,
): (string | number)[] {
  const cleanSku = cleanExpiryCode(item.sku);
  const mNum = Number.parseInt(String(item.mm ?? '').trim(), 10);
  const yNum = Number.parseInt(String(item.yyyy ?? '').trim(), 10);

  if (
    !cleanSku ||
    !Number.isInteger(mNum) ||
    mNum < 1 ||
    mNum > 12 ||
    !Number.isInteger(yNum) ||
    yNum < 2000 ||
    yNum > 2100
  ) {
    throw new Error(`Registro de vencimiento inválido: ${JSON.stringify(item)}`);
  }

  const mmStr = String(mNum).padStart(2, '0');
  const yyyyStr = String(yNum);
  const cuVc = buildCuVc(cleanSku, yyyyStr, mmStr);
  const fechaVc = getEndOfMonthFormatted(yNum, mNum);
  const idVc = `VC-${Math.floor(100000 + Math.random() * 900000)}`;

  return [
    idVc, // A: ID_VC
    cleanSku, // B: SKU_VC
    item.producto ?? '', // C: PRODUCTO_VC
    mmStr, // D: MM
    yyyyStr, // E: YYYY
    fechaVc, // F: FECHA_VC
    item.rutProveedor ?? '', // G: RUT_PROVEEDOR_VC
    item.politica ?? '', // H: POLITICA
    item.diasRetiro ?? '', // I: DIAS RETIRO_VC
    item.mundo ?? '', // J: MUNDO
    item.pm ?? '', // K: PM
    formatExpiryTimestamp(item.now), // L: timestamp
    cuVc, // M: CU_VC
    'VENCIMIENTO', // N: TIPO_EVENTO
  ];
}

function foldHeader(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const idx = headers.indexOf(cand);
    if (idx >= 0) return idx;
  }
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h.includes(cand));
    if (idx >= 0) return idx;
  }
  return -1;
}

export function extractExistingCuVcSet(rows: unknown[][]): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(rows) || rows.length === 0) return set;

  const headers = (Array.isArray(rows[0]) ? rows[0] : []).map(foldHeader);
  const cuIdx = findColumnIndex(headers, ['CU VC']);
  const skuIdx = findColumnIndex(headers, ['SKU VC', 'SKU']);
  const mmIdx = findColumnIndex(headers, ['MM']);
  const yyyyIdx = findColumnIndex(headers, ['YYYY']);

  const startRow = cuIdx >= 0 || skuIdx >= 0 ? 1 : 0;
  const resolvedCuIdx = cuIdx >= 0 ? cuIdx : 12;
  const resolvedSkuIdx = skuIdx >= 0 ? skuIdx : 1;
  const resolvedMmIdx = mmIdx >= 0 ? mmIdx : 3;
  const resolvedYyyyIdx = yyyyIdx >= 0 ? yyyyIdx : 4;

  for (let i = startRow; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const direct = cleanExpiryCode(String(row[resolvedCuIdx] ?? ''));
    if (direct) {
      set.add(direct.toUpperCase());
      continue;
    }
    const sku = cleanExpiryCode(String(row[resolvedSkuIdx] ?? ''));
    const mm = padExpiryMonth(String(row[resolvedMmIdx] ?? ''));
    const yyyy = String(row[resolvedYyyyIdx] ?? '').trim();
    if (sku && mm && isValidExpiryYear(yyyy)) {
      set.add(`${sku}${yyyy}${mm}`.toUpperCase());
    }
  }
  return set;
}

export function parseCatalogSheetLookup(
  rows: unknown[][],
): Map<string, CatalogSheetEntry> {
  const map = new Map<string, CatalogSheetEntry>();
  if (!Array.isArray(rows) || rows.length < 2) return map;

  const headers = (Array.isArray(rows[0]) ? rows[0] : []).map(foldHeader);
  const codeIdx = findColumnIndex(headers, ['COD PRODUCTO', 'CODIGO PRODUCTO', 'SKU', 'CODIGO', 'EAN']);
  if (codeIdx < 0) return map;

  const descIdx = findColumnIndex(headers, ['DESCRIPCION', 'PRODUCTO', 'NOMBRE']);
  const rutIdx = findColumnIndex(headers, ['RUT PROVEEDOR', 'RUT']);
  const providerIdx = findColumnIndex(headers, ['PROVEEDOR', 'NOMBRE PROVEEDOR', 'LABORATORIO']);
  const familyIdx = findColumnIndex(headers, ['FAMILIA', 'CATEGORIA']);
  const mundoIdx = findColumnIndex(headers, ['MUNDO']);
  const pmIdx = findColumnIndex(headers, ['PM', 'PRODUCT MANAGER']);

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const code = cleanExpiryCode(String(row[codeIdx] ?? ''));
    if (!code) continue;

    const entry: CatalogSheetEntry = {
      code,
      description: descIdx >= 0 ? String(row[descIdx] ?? '').trim() : '',
      rutProvider: rutIdx >= 0 ? String(row[rutIdx] ?? '').trim() : '',
      providerName: providerIdx >= 0 ? String(row[providerIdx] ?? '').trim() : '',
      family: familyIdx >= 0 ? String(row[familyIdx] ?? '').trim() : '',
      mundo: mundoIdx >= 0 ? String(row[mundoIdx] ?? '').trim() : '',
      pm: pmIdx >= 0 ? String(row[pmIdx] ?? '').trim() : '',
    };

    const key = code.toUpperCase();
    if (!map.has(key)) map.set(key, entry);
    if (/^\d+$/.test(key)) {
      const noZero = key.replace(/^0+/, '');
      if (noZero && !map.has(noZero)) map.set(noZero, entry);
    }
  }

  return map;
}

function parseNumericDays(raw: unknown): number | '' {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const m = text.match(/-?\d+/);
  if (!m) return '';
  const num = Number.parseInt(m[0], 10);
  return Number.isFinite(num) ? num : '';
}

export function parsePoliciesSheetLookup(rows: unknown[][]): PolicySheetRule[] {
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const headers = (Array.isArray(rows[0]) ? rows[0] : []).map(foldHeader);

  const skuIdx = findColumnIndex(headers, ['COD PRODUCTO', 'SKU', 'CODIGO']);
  const rutIdx = findColumnIndex(headers, ['RUT PROVEEDOR', 'RUT']);
  const providerIdx = findColumnIndex(headers, ['PROVEEDOR', 'NOMBRE PROVEEDOR', 'LABORATORIO']);
  const familyIdx = findColumnIndex(headers, ['FAMILIA', 'CATEGORIA']);
  const policyIdx = findColumnIndex(headers, ['POLITICA', 'REGLA']);
  const daysIdx = findColumnIndex(headers, ['DIAS RETIRO VC', 'DIAS RETIRO', 'DIAS']);

  if (policyIdx < 0 && daysIdx < 0) return [];

  const rules: PolicySheetRule[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const rule: PolicySheetRule = {
      sku: skuIdx >= 0 ? cleanExpiryCode(String(row[skuIdx] ?? '')) : '',
      rut: rutIdx >= 0 ? foldHeader(row[rutIdx] ?? '') : '',
      provider: providerIdx >= 0 ? foldHeader(row[providerIdx] ?? '') : '',
      family: familyIdx >= 0 ? foldHeader(row[familyIdx] ?? '') : '',
      policy: policyIdx >= 0 ? String(row[policyIdx] ?? '').trim() : '',
      days: daysIdx >= 0 ? parseNumericDays(row[daysIdx]) : '',
    };
    if (!rule.policy && rule.days === '') continue;
    if (!rule.sku && !rule.rut && !rule.provider && !rule.family) continue;
    rules.push(rule);
  }
  return rules;
}

export function resolvePolicyForCatalogItem(options: {
  skuCandidates: string[];
  catalogItem?: CatalogSheetEntry | null;
  policies: PolicySheetRule[];
}): { policy: string; daysRetiro: number | '' } {
  const { skuCandidates, catalogItem, policies } = options;
  if (!policies.length) return { policy: '', daysRetiro: '' };

  const normSkus = new Set(
    skuCandidates.map((s) => cleanExpiryCode(s).toUpperCase()).filter(Boolean),
  );
  const rut = foldHeader(catalogItem?.rutProvider ?? '');
  const provider = foldHeader(catalogItem?.providerName ?? '');
  const family = foldHeader(catalogItem?.family ?? '');

  // Cascada jerárquica: Override SKU -> RUT + Familia -> RUT -> Proveedor + Familia -> Proveedor -> Familia
  const checks: Array<(r: PolicySheetRule) => boolean> = [
    (r) => Boolean(r.sku) && normSkus.has(r.sku.toUpperCase()),
    (r) => Boolean(rut && family && r.rut === rut && r.family === family && !r.sku),
    (r) => Boolean(rut && r.rut === rut && !r.family && !r.sku),
    (r) => Boolean(provider && family && r.provider === provider && r.family === family && !r.sku),
    (r) => Boolean(provider && r.provider === provider && !r.family && !r.sku),
    (r) => Boolean(family && r.family === family && !r.rut && !r.provider && !r.sku),
  ];

  for (const predicate of checks) {
    const match = policies.find(predicate);
    if (match) {
      return {
        policy: match.policy,
        daysRetiro: match.days,
      };
    }
  }

  return { policy: '', daysRetiro: '' };
}

function findCatalogEntry(
  catalogByCode: Map<string, CatalogSheetEntry>,
  candidates: string[],
): CatalogSheetEntry | null {
  for (const cand of candidates) {
    const clean = cleanExpiryCode(cand).toUpperCase();
    if (!clean) continue;
    const direct = catalogByCode.get(clean);
    if (direct) return direct;
    if (/^\d+$/.test(clean)) {
      const noZero = clean.replace(/^0+/, '');
      const match = catalogByCode.get(noZero);
      if (match) return match;
    }
  }
  return null;
}

export function resolveExpiryBridgeSettings(
  config: Pick<
    AppConfig,
    | 'expiryBridgeEnabled'
    | 'expiryBridgeUrl'
    | 'expiryBridgeSpreadsheetId'
    | 'expiryBridgeToken'
  >,
): {
  enabled: boolean;
  url: string;
  spreadsheetId: string;
  token: string;
} {
  return {
    enabled: config.expiryBridgeEnabled !== false,
    url: (config.expiryBridgeUrl ?? '').trim() || DEFAULT_EXPIRY_BRIDGE_URL,
    spreadsheetId:
      (config.expiryBridgeSpreadsheetId ?? '').trim() || DEFAULT_EXPIRY_SPREADSHEET_ID,
    token: (config.expiryBridgeToken ?? '').trim(),
  };
}

export async function postExpiryBridgeAction<T = Record<string, unknown>>(
  connection: { url: string; token?: string },
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const url = connection.url.trim();
  if (!url) {
    throw new Error('Configura la URL Web App del Gestor de Vencimientos.');
  }
  const token = (connection.token ?? '').trim();
  const payload = token ? { ...body, securityToken: token } : body;

  const response = await fetcher(url, {
    method: 'POST',
    // Crítico para Apps Script en SPA/PWA: text/plain evita preflight OPTIONS CORS.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} al conectar con Gestor de Vencimientos.`);
  }
  const text = await response.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('Respuesta no válida desde el script de Gestor de Vencimientos.');
  }
  if (parsed.success === false) {
    throw new Error(
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : 'El script de Vencimientos rechazó la solicitud.',
    );
  }
  return parsed as T;
}

const CONTEXT_CACHE_TTL_MS = 3 * 60 * 1000;
let cachedRemoteContext: ExpiryRemoteContext | null = null;

export function invalidateExpiryRemoteContextCache(): void {
  cachedRemoteContext = null;
}

export async function fetchExpiryRemoteContext(
  connection: { url: string; spreadsheetId: string; token?: string },
  options: { forceRefresh?: boolean; fetcher?: typeof fetch } = {},
): Promise<ExpiryRemoteContext> {
  const now = Date.now();
  if (
    !options.forceRefresh &&
    cachedRemoteContext &&
    cachedRemoteContext.url === connection.url &&
    cachedRemoteContext.spreadsheetId === connection.spreadsheetId &&
    now - cachedRemoteContext.fetchedAt < CONTEXT_CACHE_TTL_MS
  ) {
    return cachedRemoteContext;
  }

  const res = await postExpiryBridgeAction<{
    success: boolean;
    data?: Record<string, unknown[][]>;
  }>(
    connection,
    {
      action: 'getAllSheetsData',
      spreadsheetId: connection.spreadsheetId,
      sheetNames: ['VENCIMIENTOS', 'CATALOGO', 'POLITICAS'],
    },
    options.fetcher,
  );

  const data = res.data ?? {};
  const vencRows = Array.isArray(data.VENCIMIENTOS) ? data.VENCIMIENTOS : [];
  const catRows = Array.isArray(data.CATALOGO) ? data.CATALOGO : [];
  const polRows = Array.isArray(data.POLITICAS) ? data.POLITICAS : [];

  const context: ExpiryRemoteContext = {
    fetchedAt: now,
    url: connection.url,
    spreadsheetId: connection.spreadsheetId,
    existingCuVc: extractExistingCuVcSet(vencRows),
    catalogByCode: parseCatalogSheetLookup(catRows),
    policies: parsePoliciesSheetLookup(polRows),
    counts: {
      vencimientos: Math.max(0, vencRows.length - 1),
      catalogo: Math.max(0, catRows.length - 1),
      politicas: Math.max(0, polRows.length - 1),
    },
  };

  cachedRemoteContext = context;
  return context;
}

export async function syncPendingExpiriesBatch(options: {
  entries: Array<{ sessionId: string; entry: SessionSkuExpiry }>;
  connection: { url: string; spreadsheetId: string; token?: string };
  forceRefreshContext?: boolean;
  fetcher?: typeof fetch;
}): Promise<ExpirySyncBatchResult> {
  const pending = options.entries.filter(
    ({ entry }) =>
      !entry.skipped &&
      entry.syncStatus !== 'synced' &&
      Boolean(entry.mm && entry.yyyy),
  );

  if (pending.length === 0) {
    return {
      syncedIds: [],
      failedIds: [],
      uploadedCount: 0,
      duplicateCount: 0,
    };
  }

  const context = await fetchExpiryRemoteContext(options.connection, {
    forceRefresh: options.forceRefreshContext,
    fetcher: options.fetcher,
  });

  const rowsToAppend: (string | number)[][] = [];
  const newItems: Array<{ sessionId: string; sku: string; cuVc: string }> = [];
  const duplicateItems: Array<{ sessionId: string; sku: string; cuVc: string }> = [];
  const failedIds: Array<{ sessionId: string; sku: string; error: string }> = [];
  const batchSeenCuVc = new Set<string>();

  for (const { sessionId, entry } of pending) {
    const skuVc = cleanExpiryCode(entry.barcode || entry.sku);
    const cuVc = buildCuVc(skuVc, entry.yyyy ?? '', entry.mm ?? '');
    if (!skuVc || !cuVc) {
      failedIds.push({
        sessionId,
        sku: entry.sku,
        error: 'Código de barras o mes/año de vencimiento inválido.',
      });
      continue;
    }

    const cuKey = cuVc.toUpperCase();
    if (context.existingCuVc.has(cuKey) || batchSeenCuVc.has(cuKey)) {
      duplicateItems.push({ sessionId, sku: entry.sku, cuVc });
      continue;
    }
    batchSeenCuVc.add(cuKey);

    const skuCandidates = [skuVc, entry.sku];
    const catalogMatch = findCatalogEntry(context.catalogByCode, skuCandidates);
    const policyMatch = resolvePolicyForCatalogItem({
      skuCandidates,
      catalogItem: catalogMatch,
      policies: context.policies,
    });

    rowsToAppend.push(
      toVencimientosRow14({
        sku: skuVc,
        mm: entry.mm ?? '',
        yyyy: entry.yyyy ?? '',
        producto: catalogMatch?.description || entry.productName || '',
        rutProveedor: catalogMatch?.rutProvider || '',
        politica: policyMatch.policy,
        diasRetiro: policyMatch.daysRetiro,
        mundo: catalogMatch?.mundo || '',
        pm: catalogMatch?.pm || '',
      }),
    );
    newItems.push({ sessionId, sku: entry.sku, cuVc });
  }

  if (rowsToAppend.length > 0) {
    await postExpiryBridgeAction(
      options.connection,
      {
        action: 'appendRows',
        spreadsheetId: options.connection.spreadsheetId,
        sheetName: 'VENCIMIENTOS',
        rows: rowsToAppend,
      },
      options.fetcher,
    );
    for (const item of newItems) {
      context.existingCuVc.add(item.cuVc.toUpperCase());
    }
  }

  return {
    syncedIds: [
      ...newItems.map((item) => ({ ...item, skippedDuplicate: false })),
      ...duplicateItems.map((item) => ({ ...item, skippedDuplicate: true })),
    ],
    failedIds,
    uploadedCount: newItems.length,
    duplicateCount: duplicateItems.length,
  };
}
