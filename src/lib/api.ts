import type {
  CatalogProduct,
  CatalogSyncInfo,
  CountEvent,
  CountSession,
  ManifestShipment,
  PackageScan,
  StockMovement,
} from '../types';
import { formatPackageDateParts, parsePackageBarcode } from './packages';
import { parseSessionTransferSnapshot } from './thermalCountTicket';

export interface ApiConnection {
  url: string;
  token: string;
}

export class ApiError extends Error {
  readonly detail?: string;

  constructor(message: string, detail?: string) {
    super(message);
    this.name = 'ApiError';
    this.detail = detail;
  }
}

interface RawRecord {
  [key: string]: unknown;
}

export interface PullResult {
  rev: number;
  sessions: CountSession[];
  events: CountEvent[];
  movements: StockMovement[];
  packages: PackageScan[];
  manifests: ManifestShipment[];
  manifestSenders?: string[];
}

export interface PushPayload {
  sessions: CountSession[];
  counts: CountEvent[];
  movements: StockMovement[];
  packages?: PackageScan[];
  manifests?: ManifestShipment[];
  manifestSenders?: string[];
}

export interface CatalogMeta {
  sheet: string;
  total: number;
  version: number;
  publishedAt?: number;
}

export interface CatalogHistoryEntry {
  version: number;
  publishedAt: number;
  sheet: string;
  historySheet: string;
  total: number;
}

export interface PushResult {
  rev: number;
  acked: {
    sessions: string[];
    counts: string[];
    movements: string[];
    packages: string[];
    manifests: string[];
  };
  hasPackagesAck: boolean;
  hasManifestsAck: boolean;
  hasManifestSendersAck: boolean;
}

export interface GmailManifestAttachment {
  messageId: string;
  threadId: string;
  subject: string;
  from: string;
  dateMs: number;
  filename: string;
  attachmentIndex?: number;
  size: number;
  base64: string;
}

export interface GmailManifestEmailItem {
  messageId: string;
  threadId: string;
  subject: string;
  from: string;
  dateMs: number;
  filename: string;
  attachmentIndex: number;
  size: number;
}

export interface GmailManifestListResult {
  query: string;
  version?: string;
  items: GmailManifestEmailItem[];
  hasMore: boolean;
}

export interface GmailManifestBatchResult {
  query: string;
  attachments: GmailManifestAttachment[];
  skippedProcessed: number;
  hasMore: boolean;
}

export interface ArchivePayload {
  session: CountSession;
  rows: Array<Record<string, string | number>>;
}

const TIMEOUT_MS = 30_000;

function cleanBaseUrl(url: string): string {
  return url.trim();
}

function isAppsScriptUrl(url: string): boolean {
  return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/i.test(url.trim());
}

function urlWithParams(base: string, params: Record<string, string | number>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function readJson(response: Response): Promise<RawRecord> {
  const text = await response.text();
  if (!text) throw new ApiError('El servidor respondió vacío.');
  try {
    return JSON.parse(text) as RawRecord;
  } catch {
    if (/<html|<!doctype/i.test(text)) {
      throw new ApiError(
        'La URL respondió HTML en vez de JSON. Revisa que sea la implementación /exec y que el acceso sea «Cualquier persona».',
        text.slice(0, 180),
      );
    }
    throw new ApiError('La respuesta del servidor no es JSON válido.', text.slice(0, 180));
  }
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs = TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function request(
  connection: ApiConnection,
  method: 'GET' | 'POST',
  action: string,
  params: Record<string, string | number> = {},
  body: Record<string, unknown> = {},
  timeoutMs = TIMEOUT_MS,
): Promise<RawRecord> {
  const base = cleanBaseUrl(connection.url);
  if (!base) throw new ApiError('Configura la URL de Apps Script en Ajustes.');
  if (method === 'GET' && !isAppsScriptUrl(base)) {
    // No bloquea un proxy propio, sólo avisa de los errores de tipeo más comunes.
    if (!/^https?:\/\//i.test(base)) throw new ApiError('La URL debe comenzar con https://');
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response =
        method === 'GET'
          ? await fetchWithTimeout(
              urlWithParams(base, {
                action,
                token: connection.token,
                ...params,
                _ts: Date.now(),
              }),
              { method: 'GET', redirect: 'follow', cache: 'no-store' },
              timeoutMs,
            )
          : await fetchWithTimeout(
              base,
              {
                method: 'POST',
                redirect: 'follow',
                cache: 'no-store',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                  action,
                  token: connection.token,
                  ...params,
                  ...body,
                }),
              },
              timeoutMs,
            );

      if (!response.ok) {
        throw new ApiError(`El servidor respondió HTTP ${response.status}.`);
      }
      const json = await readJson(response);
      if (json.ok === false) {
        throw new ApiError(
          String(json.error ?? 'El servidor rechazó la solicitud.'),
          typeof json.detail === 'string' ? json.detail : undefined,
        );
      }
      return json;
    } catch (error) {
      lastError = error;
      if (error instanceof ApiError && !/HTTP 5\d\d/.test(error.message)) {
        if (!/red|fetch|network|abort|timeout/i.test(error.message)) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  if (lastError instanceof ApiError) throw lastError;
  if (lastError instanceof DOMException && lastError.name === 'AbortError') {
    throw new ApiError('La conexión tardó demasiado. Revisa tu red e inténtalo de nuevo.');
  }
  throw new ApiError(
    'No se pudo conectar con Google Apps Script. Revisa la URL, el token y la conexión.',
    lastError instanceof Error ? lastError.message : String(lastError),
  );
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value == null ? fallback : String(value);
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value ?? '').toLowerCase().trim();
  if (text === '') return fallback;
  if (['true', '1', 'si', 'sí', 'yes'].includes(text)) return true;
  if (['false', '0', 'no'].includes(text)) return false;
  return fallback;
}

function normalizeProduct(raw: RawRecord): CatalogProduct | null {
  const sku = asString(raw.sku).trim();
  if (!sku) return null;
  const barcodes = Array.isArray(raw.barcodes)
    ? raw.barcodes.map((code) => asString(code).trim()).filter(Boolean)
    : [];
  return {
    sku,
    name: asString(raw.name, sku).trim() || sku,
    barcodes,
    expectedQty: asNumber(raw.expectedQty, 0),
    hasStock: asBoolean(raw.hasStock, false),
    unit: asString(raw.unit).trim() || undefined,
    provider: asString(raw.provider).trim() || undefined,
    category: asString(raw.category).trim() || undefined,
    location: asString(raw.location).trim() || undefined,
  };
}

export function normalizeSession(raw: RawRecord): CountSession | null {
  const id = asString(raw.id).trim();
  if (!id) return null;
  const expectedRaw = raw.expected;
  let expected: Record<string, number> = {};
  if (expectedRaw && typeof expectedRaw === 'object' && !Array.isArray(expectedRaw)) {
    for (const [key, value] of Object.entries(expectedRaw as Record<string, unknown>)) {
      expected[key] = asNumber(value, 0);
    }
  } else if (typeof expectedRaw === 'string' && expectedRaw.trim()) {
    try {
      const parsed = JSON.parse(expectedRaw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) expected[key] = asNumber(value, 0);
    } catch {
      expected = {};
    }
  }
  const expectedTotal = asNumber(
    raw.expectedTotal,
    Object.values(expected).reduce((sum, value) => sum + value, 0),
  );
  return {
    id,
    code: asString(raw.code).trim().toUpperCase(),
    name: asString(raw.name, 'Conteo').trim() || 'Conteo',
    mode: raw.mode === 'blind' ? 'blind' : 'guided',
    status: raw.status === 'closed' ? 'closed' : 'open',
    location: asString(raw.location).trim(),
    notes: asString(raw.notes).trim(),
    createdAt: asNumber(raw.createdAt, Date.now()),
    createdBy: asString(raw.createdBy, 'Operador'),
    updatedAt: asNumber(raw.updatedAt, asNumber(raw.createdAt, Date.now())),
    closedAt: raw.closedAt ? asNumber(raw.closedAt) : undefined,
    deletedAt: raw.deletedAt ? asNumber(raw.deletedAt) : undefined,
    expected,
    expectedTotal,
    hasTheoretical: asBoolean(raw.hasTheoretical, expectedTotal !== 0),
    scopeLabel: asString(raw.scopeLabel).trim() || undefined,
    ...(parseSessionTransferSnapshot(raw.transferMeta)
      ? { transferMeta: parseSessionTransferSnapshot(raw.transferMeta)! }
      : {}),
    rev: raw.rev == null ? undefined : asNumber(raw.rev),
  };
}

export function normalizeEvent(raw: RawRecord): CountEvent | null {
  const id = asString(raw.id).trim();
  const sessionId = asString(raw.sessionId).trim();
  const sku = asString(raw.sku).trim();
  if (!id || !sessionId || !sku) return null;
  return {
    id,
    sessionId,
    sku,
    skuName: asString(raw.skuName, sku).trim() || sku,
    barcode: asString(raw.barcode).trim(),
    delta: asNumber(raw.delta, 0),
    kind: raw.kind === 'manual' || raw.kind === 'adjust' ? raw.kind : 'scan',
    userId: asString(raw.userId).trim(),
    userName: asString(raw.userName, 'Operador').trim() || 'Operador',
    deviceId: asString(raw.deviceId).trim(),
    createdAt: asNumber(raw.createdAt, Date.now()),
    note: asString(raw.note).trim() || undefined,
    rev: raw.rev == null ? undefined : asNumber(raw.rev),
  };
}

export function normalizeMovement(raw: RawRecord): StockMovement | null {
  const id = asString(raw.id).trim();
  const sessionId = asString(raw.sessionId).trim();
  const sku = asString(raw.sku).trim();
  if (!id || !sessionId || !sku) return null;
  const kind = raw.kind === 'venta' || raw.kind === 'ingreso' ? raw.kind : 'ajuste';
  return {
    id,
    sessionId,
    sku,
    skuName: asString(raw.skuName, sku).trim() || sku,
    delta: asNumber(raw.delta, 0),
    kind,
    note: asString(raw.note).trim() || undefined,
    userId: asString(raw.userId).trim(),
    userName: asString(raw.userName, 'Operador').trim() || 'Operador',
    createdAt: asNumber(raw.createdAt, Date.now()),
    rev: raw.rev == null ? undefined : asNumber(raw.rev),
  };
}

export function normalizePackageScan(raw: RawRecord): PackageScan | null {
  const id = asString(raw.id).trim();
  const rawBarcode = asString(raw.barcode ?? raw.codigo).trim();
  const rawContainer = asString(raw.containerCode ?? raw.contenedor).trim();
  const rawOrder = asString(raw.orderNumber ?? raw.orden).trim();
  if (!id || (!rawBarcode && !rawContainer && !rawOrder)) return null;
  const parsed = parsePackageBarcode(rawBarcode || rawContainer || rawOrder);
  const parsedContainer = rawContainer ? parsePackageBarcode(rawContainer) : null;
  const routing = asString(raw.routing ?? raw.encaminamiento).trim() || parsed.routing;
  const shipment = asString(raw.shipment ?? raw.envio).trim() || parsed.shipment;
  const packageNumber = asString(raw.packageNumber ?? raw.bulto).trim() || parsed.packageNumber;
  const containerCode =
    parsedContainer?.containerCode ||
    (rawContainer ? rawContainer.replace(/[\s()-]+/g, '') : undefined) ||
    parsed.containerCode;
  const orderNumber =
    rawOrder ||
    parsed.orderNumber ||
    undefined;
  const barcode =
    parsed.formatted ||
    (routing && shipment && packageNumber
      ? `${routing} + ${shipment} + ${packageNumber}`
      : rawBarcode || rawContainer || rawOrder);
  const rawTs = raw.createdAt ?? raw.timestamp;
  let createdAt = 0;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    createdAt = rawTs;
  } else if (rawTs !== null && rawTs !== undefined && String(rawTs).trim() !== '') {
    const parsedIso = Date.parse(String(rawTs).trim());
    createdAt = Number.isFinite(parsedIso) ? parsedIso : asNumber(rawTs, 0);
  }
  if (!createdAt) createdAt = Date.now();
  const parts = formatPackageDateParts(createdAt);
  return {
    id,
    barcode,
    ...(routing ? { routing } : {}),
    ...(shipment ? { shipment } : {}),
    ...(packageNumber ? { packageNumber } : {}),
    ...(containerCode ? { containerCode } : {}),
    ...(orderNumber ? { orderNumber } : {}),
    createdAt,
    dateLabel: asString(raw.dateLabel ?? raw.fecha).trim() || parts.dateLabel,
    dayLabel: asString(raw.dayLabel ?? raw.dia).trim() || parts.dayLabel,
    timeLabel: asString(raw.timeLabel ?? raw.hora).trim() || parts.timeLabel,
    deletedAt: raw.deletedAt ? asNumber(raw.deletedAt) : undefined,
    rev: raw.rev == null ? undefined : asNumber(raw.rev),
  };
}

export function normalizeManifestShipment(raw: RawRecord): ManifestShipment | null {
  const shipment = asString(raw.shipment ?? raw.envio ?? raw.seguimiento).replace(/\D+/g, '').trim();
  const manifestNumber = asString(
    raw.manifestNumber ?? raw.manifiesto ?? raw.numero_manifiesto,
  ).trim();
  const id = asString(raw.id).trim() || (manifestNumber && shipment ? `mf_${manifestNumber}_${shipment}` : '');
  if (!id || !shipment) return null;
  const recipient = asString(raw.recipient ?? raw.destinatario, `Envío ${shipment}`).trim() || `Envío ${shipment}`;
  const srcRaw = asString(raw.source ?? raw.fuente).trim();
  const source: ManifestShipment['source'] =
    srcRaw === 'gmail' || srcRaw === 'manual' ? srcRaw : 'pdf';
  return {
    id,
    manifestNumber: manifestNumber || 'Sin número',
    manifestDate: asString(raw.manifestDate ?? raw.fecha ?? raw.fecha_manifiesto).trim(),
    account: asString(raw.account ?? raw.cuenta).trim() || undefined,
    communeOrigin: asString(raw.communeOrigin ?? raw.comunaOrigen).trim() || undefined,
    rowNumber: raw.rowNumber ? asNumber(raw.rowNumber) : undefined,
    product: asString(raw.product ?? raw.producto).trim() || undefined,
    recipient,
    commune: asString(raw.commune ?? raw.comuna).trim() || undefined,
    reference: asString(raw.reference ?? raw.referencia).trim() || undefined,
    shipment,
    expectedPackages: Math.max(1, asNumber(raw.expectedPackages ?? raw.bultos, 1) || 1),
    source,
    gmailMessageId: asString(raw.gmailMessageId).trim() || undefined,
    importedAt: asNumber(raw.importedAt, Date.now()) || Date.now(),
    deletedAt: raw.deletedAt ? asNumber(raw.deletedAt) : undefined,
    rev: raw.rev == null ? undefined : asNumber(raw.rev),
  };
}

export async function ping(connection: ApiConnection): Promise<{
  name: string;
  version: string;
  spreadsheet: string;
  serverTime: number;
  tokenRequired: boolean;
  supportsCatalogUpload: boolean;
  supportsPackages: boolean;
  supportsManifests: boolean;
  supportsGmailManifests: boolean;
  supportsGmailList: boolean;
  supportsDriveOcr: boolean;
}> {
  const json = await request(connection, 'GET', 'ping');
  return {
    name: asString(json.name, 'ConteoPro'),
    version: asString(json.version, '?'),
    spreadsheet: asString(json.spreadsheet),
    serverTime: asNumber(json.serverTime, Date.now()),
    tokenRequired: asBoolean(json.tokenRequired, false),
    supportsCatalogUpload: asBoolean(json.supportsCatalogUpload, false),
    supportsPackages: asBoolean(json.supportsPackages, false),
    supportsManifests: asBoolean(json.supportsManifests, false),
    supportsGmailManifests: asBoolean(json.supportsGmailManifests, false),
    supportsGmailList: asBoolean(json.supportsGmailList, false),
    supportsDriveOcr: asBoolean(json.supportsDriveOcr, false),
  };
}

export async function listSheets(
  connection: ApiConnection,
): Promise<Array<{ name: string; rows: number }>> {
  const json = await request(connection, 'GET', 'sheets');
  const sheets = Array.isArray(json.sheets) ? json.sheets : [];
  return sheets.map((item) => {
    const record = item as RawRecord;
    return { name: asString(record.name), rows: asNumber(record.rows) };
  });
}

export async function fetchCatalog(
  connection: ApiConnection,
  sheet: string,
): Promise<{ products: CatalogProduct[]; info: CatalogSyncInfo }> {
  const json = await request(connection, 'GET', 'catalog', sheet ? { sheet } : {});
  const products = (Array.isArray(json.products) ? json.products : [])
    .map((item) => normalizeProduct(item as RawRecord))
    .filter((item): item is CatalogProduct => item !== null);
  const mapping = (json.mapping && typeof json.mapping === 'object'
    ? json.mapping
    : {}) as Record<string, string | null>;
  const info: CatalogSyncInfo = {
    sheet: asString(json.sheet, sheet),
    headers: Array.isArray(json.headers) ? json.headers.map((header) => asString(header)) : [],
    mapping,
    total: asNumber(json.total, products.length),
    fetchedAt: asNumber(json.fetchedAt, Date.now()),
    version: json.version == null ? undefined : asNumber(json.version),
    publishedAt: json.publishedAt == null ? undefined : asNumber(json.publishedAt),
    source: asString(json.source, 'sheets'),
  };
  return { products, info };
}

export async function uploadCatalog(
  connection: ApiConnection,
  products: CatalogProduct[],
  sheet = 'CONTEOPRO_CATALOGO',
): Promise<CatalogSyncInfo> {
  const json = await request(connection, 'POST', 'catalog_upload', {}, {
    sheet,
    products: products.map(({ sku, name, provider, expectedQty, barcodes }) => ({
      sku,
      name,
      provider,
      expectedQty,
      barcodes: [...new Set(barcodes)].filter(Boolean),
    })),
  });
  return {
    sheet: asString(json.sheet, sheet),
    headers: Array.isArray(json.headers) ? json.headers.map((header) => asString(header)) : [],
    mapping: (json.mapping && typeof json.mapping === 'object'
      ? json.mapping
      : {}) as Record<string, string | null>,
    total: asNumber(json.total, products.length),
    fetchedAt: asNumber(json.fetchedAt, Date.now()),
    version: asNumber(json.version, Date.now()),
    publishedAt: asNumber(json.publishedAt, Date.now()),
    source: 'excel-cloud',
  };
}

export async function fetchCatalogMeta(
  connection: ApiConnection,
  sheet = '',
): Promise<CatalogMeta> {
  const json = await request(connection, 'GET', 'catalog_meta', sheet ? { sheet } : {});
  return {
    sheet: asString(json.sheet, sheet),
    total: asNumber(json.total),
    version: asNumber(json.version),
    publishedAt: json.publishedAt == null ? undefined : asNumber(json.publishedAt),
  };
}

export async function verifyCatalogPublication(
  connection: ApiConnection,
  expectedTotal: number,
  sheet = 'CONTEOPRO_CATALOGO',
): Promise<CatalogMeta> {
  const remote = await fetchCatalogMeta(connection, sheet);
  if (remote.total !== expectedTotal) {
    throw new ApiError(
      `Publicación incompleta: Apps Script informa ${remote.total} productos y se esperaban ${expectedTotal}.`,
    );
  }
  if (!remote.version) {
    throw new ApiError(
      'El catálogo se escribió, pero el backend no devolvió una versión verificable. Actualiza Code.gs.',
    );
  }
  return remote;
}

export async function fetchCatalogHistory(
  connection: ApiConnection,
  sheet = 'CONTEOPRO_CATALOGO',
): Promise<CatalogHistoryEntry[]> {
  const json = await request(connection, 'GET', 'catalog_history', { sheet });
  return (Array.isArray(json.history) ? json.history : []).map((item) => {
    const record = item as RawRecord;
    return {
      version: asNumber(record.version),
      publishedAt: asNumber(record.publishedAt),
      sheet: asString(record.sheet, sheet),
      historySheet: asString(record.historySheet),
      total: asNumber(record.total),
    };
  });
}

export async function restoreCatalog(
  connection: ApiConnection,
  historySheet: string,
  sheet = 'CONTEOPRO_CATALOGO',
): Promise<CatalogMeta> {
  const json = await request(connection, 'POST', 'catalog_restore', {}, {
    sheet,
    historySheet,
  });
  return {
    sheet: asString(json.sheet, sheet),
    total: asNumber(json.total),
    version: asNumber(json.version),
    publishedAt: json.publishedAt == null ? undefined : asNumber(json.publishedAt),
  };
}

export async function publishCatalogAliases(
  connection: ApiConnection,
  aliases: Array<{ sku: string; barcodes: string[] }>,
  sheet = 'CONTEOPRO_CATALOGO',
): Promise<CatalogMeta & { updated: number }> {
  const json = await request(connection, 'POST', 'catalog_aliases', {}, {
    sheet,
    aliases,
  });
  return {
    sheet: asString(json.sheet, sheet),
    total: asNumber(json.total),
    version: asNumber(json.version),
    publishedAt: json.publishedAt == null ? undefined : asNumber(json.publishedAt),
    updated: asNumber(json.updated),
  };
}

export async function pullChanges(
  connection: ApiConnection,
  sinceRev: number,
): Promise<PullResult> {
  const json = await request(connection, 'GET', 'pull', { sinceRev });
  const manifestSenders = Array.isArray(json.manifestSenders)
    ? json.manifestSenders.map((item) => asString(item).trim().toLowerCase()).filter(Boolean)
    : undefined;
  return {
    rev: asNumber(json.rev, sinceRev),
    sessions: (Array.isArray(json.sessions) ? json.sessions : [])
      .map((item) => normalizeSession(item as RawRecord))
      .filter((item): item is CountSession => item !== null),
    events: (Array.isArray(json.events) ? json.events : [])
      .map((item) => normalizeEvent(item as RawRecord))
      .filter((item): item is CountEvent => item !== null),
    movements: (Array.isArray(json.movements) ? json.movements : [])
      .map((item) => normalizeMovement(item as RawRecord))
      .filter((item): item is StockMovement => item !== null),
    packages: (Array.isArray(json.packages) ? json.packages : [])
      .map((item) => normalizePackageScan(item as RawRecord))
      .filter((item): item is PackageScan => item !== null),
    manifests: (Array.isArray(json.manifests) ? json.manifests : [])
      .map((item) => normalizeManifestShipment(item as RawRecord))
      .filter((item): item is ManifestShipment => item !== null),
    ...(manifestSenders?.length ? { manifestSenders } : {}),
  };
}

export async function pushChanges(
  connection: ApiConnection,
  payload: PushPayload,
): Promise<PushResult> {
  const json = await request(connection, 'POST', 'push', {}, payload as unknown as Record<string, unknown>);
  const ackedRaw = (json.acked && typeof json.acked === 'object' ? json.acked : {}) as RawRecord;
  const readIds = (value: unknown): string[] =>
    Array.isArray(value) ? value.map((id) => asString(id)).filter(Boolean) : [];
  return {
    rev: asNumber(json.rev, 0),
    acked: {
      sessions: readIds(ackedRaw.sessions),
      counts: readIds(ackedRaw.counts),
      movements: readIds(ackedRaw.movements),
      packages: readIds(ackedRaw.packages),
      manifests: readIds(ackedRaw.manifests),
    },
    hasPackagesAck: Array.isArray(ackedRaw.packages),
    hasManifestsAck: Array.isArray(ackedRaw.manifests),
    hasManifestSendersAck: Boolean(ackedRaw.manifestSenders),
  };
}

export async function fetchGmailManifests(
  connection: ApiConnection,
  options: {
    q?: string;
    days?: number;
    limit?: number;
    includeProcessed?: boolean;
    excludeMessageIds?: string[];
  } = {},
): Promise<GmailManifestBatchResult> {
  const body: Record<string, unknown> = {
    days: options.days ?? 60,
    limit: options.limit ?? 5,
    includeProcessed: options.includeProcessed ? 1 : 0,
  };
  if (options.q?.trim()) body.q = options.q.trim();
  if (options.excludeMessageIds?.length) {
    body.excludeMessageIds = options.excludeMessageIds.slice(0, 500);
  }
  const json = await request(connection, 'POST', 'gmail_manifests', {}, body, 60_000);
  const rawList = Array.isArray(json.attachments) ? json.attachments : [];
  const attachments: GmailManifestAttachment[] = rawList
    .map((item) => {
      const rec = item as RawRecord;
      const base64 = asString(rec.base64).trim();
      const messageId = asString(rec.messageId).trim();
      if (!base64 || !messageId) return null;
      return {
        messageId,
        threadId: asString(rec.threadId).trim(),
        subject: asString(rec.subject).trim(),
        from: asString(rec.from).trim(),
        dateMs: asNumber(rec.dateMs, Date.now()),
        filename: asString(rec.filename, 'manifiesto.pdf').trim(),
        size: asNumber(rec.size, 0),
        base64,
      };
    })
    .filter((item): item is GmailManifestAttachment => item !== null);
  return {
    query: asString(json.query),
    attachments,
    skippedProcessed: asNumber(json.skippedProcessed, 0),
    hasMore: asBoolean(json.hasMore, false),
  };
}

export async function listGmailManifestEmails(
  connection: ApiConnection,
  options: {
    q?: string;
    days?: number;
    limit?: number;
  } = {},
): Promise<GmailManifestListResult> {
  const body: Record<string, unknown> = {
    days: options.days ?? 60,
    limit: options.limit ?? 60,
  };
  if (options.q?.trim()) body.q = options.q.trim();
  const json = await request(connection, 'POST', 'gmail_list', {}, body, 45_000);
  const rawList = Array.isArray(json.items) ? json.items : [];
  const items: GmailManifestEmailItem[] = rawList
    .map((item) => {
      const rec = item as RawRecord;
      const messageId = asString(rec.messageId).trim();
      if (!messageId) return null;
      return {
        messageId,
        threadId: asString(rec.threadId).trim(),
        subject: asString(rec.subject).trim(),
        from: asString(rec.from).trim(),
        dateMs: asNumber(rec.dateMs, Date.now()),
        filename: asString(rec.filename, 'manifiesto.pdf').trim(),
        attachmentIndex: asNumber(rec.attachmentIndex, 0),
        size: asNumber(rec.size, 0),
      };
    })
    .filter((item): item is GmailManifestEmailItem => item !== null)
    .sort((a, b) => b.dateMs - a.dateMs);
  return {
    query: asString(json.query),
    version: asString(json.version) || undefined,
    items,
    hasMore: asBoolean(json.hasMore, false),
  };
}

export async function fetchGmailAttachment(
  connection: ApiConnection,
  target: {
    messageId: string;
    attachmentIndex?: number;
    filename?: string;
  },
): Promise<GmailManifestAttachment> {
  const body: Record<string, unknown> = {
    messageId: target.messageId,
    attachmentIndex: target.attachmentIndex ?? 0,
    filename: target.filename ?? '',
  };
  const json = await request(connection, 'POST', 'gmail_attachment', {}, body, 60_000);
  const rec = (json.attachment && typeof json.attachment === 'object' ? json.attachment : {}) as RawRecord;
  const base64 = asString(rec.base64).trim();
  const messageId = asString(rec.messageId, target.messageId).trim();
  if (!base64 || !messageId) {
    throw new Error('No se recibió el archivo PDF desde Gmail.');
  }
  return {
    messageId,
    threadId: asString(rec.threadId).trim(),
    subject: asString(rec.subject).trim(),
    from: asString(rec.from).trim(),
    dateMs: asNumber(rec.dateMs, Date.now()),
    filename: asString(rec.filename, target.filename || 'manifiesto.pdf').trim(),
    attachmentIndex: asNumber(rec.attachmentIndex, target.attachmentIndex ?? 0),
    size: asNumber(rec.size, 0),
    base64,
  };
}

export interface GmailDriveOcrResult {
  ocrText: string;
  ocrLines: string[];
  ocrTableRows: string[][];
  ocrTableSource: 'html' | 'doc' | 'none';
  driveVersion?: string;
  filename: string;
  subject: string;
  dateMs: number;
  messageId: string;
  attachmentIndex: number;
}

export async function runGmailDriveOcr(
  connection: ApiConnection,
  target: {
    messageId: string;
    attachmentIndex?: number;
    filename?: string;
  },
): Promise<GmailDriveOcrResult> {
  const body: Record<string, unknown> = {
    messageId: target.messageId,
    attachmentIndex: target.attachmentIndex ?? 0,
    filename: target.filename ?? '',
  };
  const json = await request(connection, 'POST', 'gmail_ocr', {}, body, 90_000);
  const rec = (json.attachment && typeof json.attachment === 'object'
    ? json.attachment
    : {}) as RawRecord;
  const rawLines = Array.isArray(json.ocrLines) ? json.ocrLines : [];
  const ocrLines = rawLines
    .map((line) => asString(line).trim())
    .filter((line) => line.length > 0);
  const rawTableRows = Array.isArray(json.ocrTableRows) ? json.ocrTableRows : [];
  const ocrTableRows: string[][] = rawTableRows
    .map((row) => (Array.isArray(row) ? row.map((cell) => asString(cell).trim()) : []))
    .filter((row) => row.some((cell) => cell.length > 0));
  const rawSource = asString(json.ocrTableSource).trim();
  const ocrTableSource: GmailDriveOcrResult['ocrTableSource'] =
    rawSource === 'html' || rawSource === 'doc' ? rawSource : ocrTableRows.length > 0 ? 'html' : 'none';
  const ocrText = asString(json.ocrText).trim() || ocrLines.join('\n');
  return {
    ocrText,
    ocrLines: ocrLines.length > 0 ? ocrLines : ocrText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
    ocrTableRows,
    ocrTableSource,
    driveVersion: asString(json.driveVersion) || undefined,
    filename: asString(rec.filename, target.filename || 'manifiesto.pdf').trim(),
    subject: asString(rec.subject).trim(),
    dateMs: asNumber(rec.dateMs, Date.now()),
    messageId: asString(rec.messageId, target.messageId).trim(),
    attachmentIndex: asNumber(rec.attachmentIndex, target.attachmentIndex ?? 0),
  };
}

export interface GmailMessageItem {
  messageId: string;
  threadId: string;
  subject: string;
  from: string;
  dateMs: number;
  bodyHtml: string;
  bodyText: string;
  tableRows: string[][];
}

export interface GmailMessageSearchResult {
  query: string;
  version?: string;
  items: GmailMessageItem[];
}

export async function searchGmailMessages(
  connection: ApiConnection,
  options: {
    q: string;
    days?: number;
    limit?: number;
  },
): Promise<GmailMessageSearchResult> {
  const q = options.q.trim();
  if (!q) {
    return { query: '', items: [] };
  }
  const json = await request(
    connection,
    'POST',
    'gmail_messages',
    {},
    {
      q,
      days: options.days ?? 90,
      limit: options.limit ?? 8,
    },
    45_000,
  );
  const rawList = Array.isArray(json.items) ? json.items : [];
  const items: GmailMessageItem[] = rawList
    .map((item) => {
      const rec = (item && typeof item === 'object' ? item : {}) as RawRecord;
      const messageId = asString(rec.messageId).trim();
      if (!messageId) return null;
      const rawTableRows = Array.isArray(rec.tableRows) ? rec.tableRows : [];
      const tableRows: string[][] = rawTableRows
        .map((row) => (Array.isArray(row) ? row.map((cell) => asString(cell).trim()) : []))
        .filter((row) => row.some((cell) => cell.length > 0));
      return {
        messageId,
        threadId: asString(rec.threadId).trim(),
        subject: asString(rec.subject).trim(),
        from: asString(rec.from).trim(),
        dateMs: asNumber(rec.dateMs, Date.now()),
        bodyHtml: asString(rec.bodyHtml),
        bodyText: asString(rec.bodyText),
        tableRows,
      };
    })
    .filter((item): item is GmailMessageItem => item !== null)
    .sort((a, b) => b.dateMs - a.dateMs);

  return {
    query: asString(json.query, q),
    version: asString(json.version) || undefined,
    items,
  };
}

export async function fetchSessionByCode(
  connection: ApiConnection,
  code: string,
): Promise<CountSession | null> {
  const json = await request(connection, 'GET', 'session', { code });
  if (!json.session) return null;
  return normalizeSession(json.session as RawRecord);
}

export async function archiveSession(
  connection: ApiConnection,
  payload: ArchivePayload,
): Promise<{ rows: number; sheet: string }> {
  const json = await request(connection, 'POST', 'archive', {}, payload as unknown as Record<string, unknown>);
  return { rows: asNumber(json.rows), sheet: asString(json.sheet, 'CONTEO_RESULTADOS') };
}

export { isAppsScriptUrl };
