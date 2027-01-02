import type { ParsedStockTransfer } from './lib/stockTransferEmail';
import type { SessionTransferSnapshot } from './lib/thermalCountTicket';

export type SessionMode = 'guided' | 'blind';
export type SessionStatus = 'open' | 'closed';
export type EventKind = 'scan' | 'manual' | 'adjust';
export type MovementKind = 'venta' | 'ingreso' | 'ajuste';
export type ThemeMode = 'light' | 'dark' | 'system';
export type UserRole = 'admin' | 'supervisor' | 'operator';

export interface CatalogProduct {
  sku: string;
  name: string;
  barcodes: string[];
  expectedQty: number;
  hasStock: boolean;
  unit?: string;
  provider?: string;
  category?: string;
  location?: string;
}

export interface CountSession {
  id: string;
  code: string;
  name: string;
  mode: SessionMode;
  status: SessionStatus;
  location: string;
  notes: string;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  closedAt?: number;
  deletedAt?: number;
  /** Stock teórico congelado al iniciar la sesión (SKU → unidades). */
  expected: Record<string, number>;
  expectedTotal: number;
  /** false cuando la hoja de catálogo no trae una columna de stock teórico. */
  hasTheoretical: boolean;
  scopeLabel?: string;
  /** Metadatos compactos de guía/multi-guía usados solo al sincronizar con otro dispositivo. */
  transferMeta?: SessionTransferSnapshot;
  rev?: number;
}

export interface CountEvent {
  id: string;
  sessionId: string;
  sku: string;
  skuName: string;
  barcode: string;
  /** Delta firmado: + suma, − resta. Los eventos son inmutables. */
  delta: number;
  kind: EventKind;
  userId: string;
  userName: string;
  deviceId: string;
  createdAt: number;
  note?: string;
  rev?: number;
}

export interface StockMovement {
  id: string;
  sessionId: string;
  sku: string;
  skuName: string;
  /** Ajuste al stock teórico: venta = −1, ingreso = +1. */
  delta: number;
  kind: MovementKind;
  note?: string;
  userId: string;
  userName: string;
  createdAt: number;
  rev?: number;
}

export interface PackageScan {
  id: string;
  barcode: string;
  routing?: string;
  shipment?: string;
  packageNumber?: string;
  containerCode?: string;
  orderNumber?: string;
  createdAt: number;
  dateLabel: string;
  dayLabel: string;
  timeLabel: string;
  deletedAt?: number;
  rev?: number;
}

export interface ManifestShipment {
  id: string;
  manifestNumber: string;
  manifestDate: string;
  account?: string;
  communeOrigin?: string;
  rowNumber?: number;
  product?: string;
  recipient: string;
  commune?: string;
  reference?: string;
  shipment: string;
  expectedPackages: number;
  source: 'gmail' | 'pdf' | 'manual';
  gmailMessageId?: string;
  importedAt: number;
  deletedAt?: number;
  rev?: number;
}

export interface SkuReview {
  verified?: boolean;
  note?: string;
  updatedAt: number;
}

export type ExpirySyncStatus = 'pending' | 'synced' | 'error' | 'skipped';

export interface SessionSkuExpiry {
  sku: string;
  /** Código de barras impreso en caja (SKU_VC enviado a VENCIMIENTOS). */
  barcode: string;
  productName?: string;
  /** Mes "01".."12" cuando fue capturado; undefined si el producto fue omitido por vencer lejos. */
  mm?: string;
  /** Año de 4 dígitos (ej. "2027"). */
  yyyy?: string;
  /** true cuando el usuario eligió omitir por vencimiento lejano; nunca se envía a VENCIMIENTOS. */
  skipped?: boolean;
  cuVc?: string;
  syncStatus: ExpirySyncStatus;
  capturedAt: number;
  syncedAt?: number;
  lastError?: string;
}

export interface AppConfig {
  apiUrl: string;
  token: string;
  userName: string;
  role: UserRole;
  deviceName: string;
  theme: ThemeMode;
  sound: boolean;
  vibrate: boolean;
  continuousScan: boolean;
  simpleMode: boolean;
  askQuantityOnScan: boolean;
  autoSync: boolean;
  cameraFacing: 'environment' | 'user';
  catalogSheet: string;
  demo: boolean;
  onboarded: boolean;
  adminPin?: string;
  operatorPin?: string;
  boxSizeBySku?: Record<string, number>;
  blockDuplicatePackages?: boolean;
  packageExpectedByShipment?: Record<string, number>;
  /** Interruptor maestro en este equipo para habilitar la lectura opcional de PDFs desde Gmail. */
  gmailManifestsEnabled?: boolean;
  /** URL /exec del script independiente GmailBridge.gs (opcional, separado de Code.gs). */
  gmailBridgeUrl?: string;
  /** Token del script GmailBridge.gs (opcional). */
  gmailBridgeToken?: string;
  /** Solo en el equipo de oficina: al sincronizar busca nuevos PDFs de manifiestos en Gmail. */
  autoImportGmailManifests?: boolean;
  /** Al pistolear bultos, descarga y cruza automáticamente manifiestos, facturas y guías en segundo plano. */
  autoPipelineOnScan?: boolean;
  gmailManifestQuery?: string;
  /** Lista estructurada de correos remitentes de manifiestos (ej. bodegamaquilas@farmaciasknop.cl). */
  manifestEmailSenders?: string[];
  /** Si es true, exige la palabra "manifiesto" en Gmail además del correo remitente y PDF adjunto. */
  manifestRequireWord?: boolean;
  /** Filtro opcional de Destinatario al leer manifiestos (por defecto FARMACIAS KNOP LOCAL 121). */
  manifestFilterRecipient?: string;
  /** Filtro opcional de Comuna al leer manifiestos (por defecto ANTOFAGASTA). */
  manifestFilterCommune?: string;
  /** Habilita la captura y envío de vencimientos hacia Gestor de Vencimientos (Google Sheets). */
  expiryBridgeEnabled?: boolean;
  /** URL /exec del Apps Script del Gestor de Vencimientos. */
  expiryBridgeUrl?: string;
  /** Spreadsheet ID del libro donde vive la hoja VENCIMIENTOS. */
  expiryBridgeSpreadsheetId?: string;
  /** Token de seguridad opcional del Apps Script de Vencimientos. */
  expiryBridgeToken?: string;
}

export interface CatalogSyncInfo {
  sheet: string;
  headers: string[];
  mapping: Record<string, string | null>;
  total: number;
  fetchedAt: number;
  version?: number;
  publishedAt?: number;
  source?: string;
  duplicateSkus?: string[];
}

export interface OutboxItem {
  id: string;
  kind: 'session' | 'count' | 'movement' | 'package' | 'manifest';
  refId: string;
  payload: unknown;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
}

export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'offline' | 'demo';

export type AutoPipelinePhase =
  | 'idle'
  | 'waiting'
  | 'manifests'
  | 'dispatches'
  | 'guides'
  | 'done'
  | 'error';

export interface AutoPipelineStatus {
  phase: AutoPipelinePhase;
  message: string;
  manifestsAdded: number;
  dispatchesAdded: number;
  guidesPreloaded: number;
  needsBridgeUpgrade?: boolean;
  updatedAt: number;
}

export interface AppState {
  ready: boolean;
  config: AppConfig;
  products: CatalogProduct[];
  sessions: CountSession[];
  events: CountEvent[];
  movements: StockMovement[];
  packages: PackageScan[];
  manifests: ManifestShipment[];
  outboxCount: number;
  online: boolean;
  phase: SyncPhase;
  syncError: string | null;
  lastSyncAt: number | null;
  remoteRev: number;
  catalogAt: number | null;
  catalogInfo: CatalogSyncInfo | null;
  skuReviews: Record<string, Record<string, SkuReview>>;
  /** Guías de Transferencia de Stock precargadas localmente para apertura instantánea en Conteos. */
  preloadedTransfers: Record<string, ParsedStockTransfer>;
  /** Estado transitorio del flujo automático en segundo plano disparado al pistolear bultos. */
  autoPipelineStatus: AutoPipelineStatus;
  /** Código temporal para abrir Conteos → Desde bulto / guía pre-rellenado desde Bultos cerrados. */
  pendingTransferCode: string | null;
  /** Encabezados y líneas (L:, Lote:, Venc.) de guías asociadas a sesiones para ticket POS 80mm. */
  sessionTransferMeta: Record<string, SessionTransferSnapshot>;
  /** Vencimientos reales capturados u omitidos por sesión y SKU. */
  sessionExpiries: Record<string, Record<string, SessionSkuExpiry>>;
  /** Anulación manual por sesión para activar o desactivar la toma de vencimientos en cualquier ámbito. */
  sessionExpiryEnabled: Record<string, boolean>;
}

export type ReconStatus =
  | 'ok'
  | 'faltante'
  | 'sobrante'
  | 'pendiente'
  | 'hallazgo';

export interface ReconciliationRow {
  sku: string;
  name: string;
  barcode: string;
  provider?: string;
  category?: string;
  location?: string;
  expected: number;
  movements: number;
  effectiveExpected: number;
  counted: number;
  diff: number;
  status: ReconStatus;
  inSnapshot: boolean;
  events: number;
  contributors: string[];
  lastAt: number;
}

export interface ReconciliationSummary {
  expectedUnits: number;
  countedUnits: number;
  diffUnits: number;
  skuCount: number;
  countedSkus: number;
  ok: number;
  faltante: number;
  sobrante: number;
  pendiente: number;
  hallazgo: number;
  coverage: number;
  expectedSkus: number;
}

export interface ReconciliationResult {
  rows: ReconciliationRow[];
  summary: ReconciliationSummary;
}

export interface BackupFile {
  app: 'ConteoPro';
  version: 1;
  exportedAt: number;
  config?: Partial<AppConfig>;
  products: CatalogProduct[];
  sessions: CountSession[];
  events: CountEvent[];
  movements: StockMovement[];
  packages?: PackageScan[];
  manifests?: ManifestShipment[];
  skuReviews?: Record<string, Record<string, SkuReview>>;
  sessionTransferMeta?: Record<string, SessionTransferSnapshot>;
  sessionExpiries?: Record<string, Record<string, SessionSkuExpiry>>;
  sessionExpiryEnabled?: Record<string, boolean>;
  meta?: { remoteRev?: number; catalogAt?: number | null };
}
