import type {
  AppConfig,
  AppState,
  AutoPipelineStatus,
  CatalogProduct,
  CatalogSyncInfo,
  CountEvent,
  CountSession,
  EventKind,
  ManifestShipment,
  MovementKind,
  OutboxItem,
  SessionMode,
} from '../types';
import type { GmailManifestEmailItem } from '../lib/api';
import type { ParsedStockTransfer } from '../lib/stockTransferEmail';
import type { SessionTransferSnapshot } from '../lib/thermalCountTicket';
import { DEFAULT_CONFIG } from '../lib/storage';

export interface CreateSessionInput {
  name: string;
  location: string;
  mode: SessionMode;
  scope: string;
  notes: string;
  trackExpiry?: boolean;
}

export interface CreateTransferSessionInput {
  transfer: ParsedStockTransfer;
  /** Cuando se envían 2+ guías, se combinan en una sola sesión multi-guía. */
  transfers?: ParsedStockTransfer[];
  mode: SessionMode;
  shipment?: string;
  reference?: string;
  manifestNumber?: string;
  location?: string;
  notes?: string;
  trackExpiry?: boolean;
}

export interface CountInput {
  sessionId: string;
  sku: string;
  skuName: string;
  barcode: string;
  delta: number;
  kind?: EventKind;
  note?: string;
}

export interface MovementInput {
  sessionId: string;
  sku: string;
  skuName: string;
  delta: number;
  kind: MovementKind;
  note?: string;
}

export interface ManifestSyncResult {
  ok: boolean;
  files: number;
  ocrFilesScanned: number;
  entries: number;
  skippedProcessed: number;
  hasMore: boolean;
  warnings: string[];
  totalRowsDetected: number;
  matchedRows: number;
  alreadyLoadedRows: number;
  filteredOutRows: number;
  unrecognizedFiles: string[];
  sampleUnmatched: string[];
  reviewedFiles: string[];
  syncedToSheets?: boolean;
  missingManifestsBackend?: boolean;
  pendingManifests?: number;
  message?: string;
}

export interface GmailCandidateListResult {
  ok: boolean;
  items: GmailManifestEmailItem[];
  cachedBase64ByKey: Record<string, string>;
  hasMore: boolean;
  usedFallback: boolean;
  message?: string;
}

export interface AttachmentAnalysisResult {
  ok: boolean;
  base64?: string;
  manifestNumber?: string;
  manifestDate?: string;
  entriesAdded: number;
  alreadyLoaded: number;
  rowsDetected: number;
  matchedRows: number;
  filteredOutRows: number;
  hasTargetCommuneInText: boolean;
  isLikelyScanned: boolean;
  pageTextSample: string;
  sampleUnmatched: Array<{ recipient: string; commune?: string }>;
  communeOnlyMatches: Array<{
    rowNumber?: number;
    recipient: string;
    commune: string;
    reference?: string;
    shipment?: string;
  }>;
  warnings: string[];
  syncedToSheets: boolean;
  missingManifestsBackend: boolean;
  usedDriveOcr?: boolean;
  needsDriveOcrSetup?: boolean;
  ocrMatchedLines?: string[];
  ocrTableRowCount?: number;
  ocrTableSource?: 'html' | 'doc' | 'none';
  ocrMatchedRowCells?: string[][];
  ocrCandidateTrackingNumbers?: string[];
  ocrCandidateReferences?: string[];
  importedShipments?: Array<{ shipment: string; reference?: string; expectedPackages?: number }>;
  decodedBarcodes?: string[];
  unreadableTrackingCount?: number;
  message?: string;
}

export interface OrderDispatchSyncResult {
  ok: boolean;
  ordersChecked: number;
  pendingOrders: number;
  emailsFound: number;
  matchedOrders: number;
  entriesAdded: number;
  invoices: Array<{ orderNumber: string; invoices: string[] }>;
  warnings: string[];
  syncedToSheets: boolean;
  missingManifestsBackend: boolean;
  message?: string;
}

/**
 * Contrato interno compartido entre la fachada `AppStore` y sus módulos de dominio.
 */
export interface StoreHost {
  getState: () => AppState;
  set: (patch: Partial<AppState>) => void;
  getSyncing: () => boolean;
  setSyncing: (value: boolean) => void;
  updateConfig: (patch: Partial<AppConfig>) => AppConfig;
  applyTheme: () => void;
  scheduleAutoSync: () => void;
  clearQuickPackageSync: () => void;
  scheduleQuickPackageSync: () => void;
  persistSession: (session: CountSession, enqueue?: boolean) => Promise<void>;
  enqueueOutbox: (kind: OutboxItem['kind'], refId: string, payload: unknown) => Promise<void>;
  mergeAndPersistSessionTransferMeta: (
    updates: Record<string, SessionTransferSnapshot>,
  ) => Promise<boolean>;
  linkSessionToShipment: (
    sessionId: string,
    input: { shipment: string; reference?: string; manifestNumber?: string },
  ) => Promise<CountSession | null>;
  setSessionExpiryEnabled: (sessionId: string, enabled: boolean) => Promise<void>;
  syncPendingExpiries: (options?: {
    forceRefreshContext?: boolean;
    sessionId?: string;
  }) => Promise<{
    ok: boolean;
    uploadedCount: number;
    duplicateCount: number;
    errorCount: number;
    message?: string;
  }>;
  addCount: (input: CountInput) => Promise<CountEvent | null>;
  associateBarcode: (sku: string, barcode: string) => Promise<CatalogProduct | null>;
  syncCatalog: (sheetOverride?: string) => Promise<CatalogSyncInfo>;
  loadDemo: (userName?: string) => Promise<void>;
  importManifestEntries: (entries: ManifestShipment[]) => Promise<number>;
  savePreloadedTransfers: (
    incoming: ParsedStockTransfer[],
    matchedTokens?: string[],
  ) => Promise<number>;
  flushOutbox: (
    force?: boolean,
  ) => Promise<{ missingManifestsBackend: boolean; pendingManifests: number }>;
  pullRemote: (forceFull?: boolean) => Promise<void>;
  syncNow: (
    trigger?: 'manual' | 'auto' | 'init' | 'online' | 'visibility' | 'join' | 'setup',
  ) => Promise<{ ok: boolean; message?: string }>;
  syncManifestsFromGmail: (options?: {
    q?: string;
    days?: number;
    maxBatches?: number;
    includeProcessed?: boolean;
    ignoreTargetFilter?: boolean;
    communeOnly?: boolean;
    silent?: boolean;
    onProgress?: (status: string) => void;
  }) => Promise<ManifestSyncResult>;
  syncOrderDispatchesFromGmail: (options?: {
    days?: number;
    maxBatches?: number;
    useCooldown?: boolean;
    includeMatched?: boolean;
    targetOrders?: string[];
    targetContainers?: string[];
    onProgress?: (status: string) => void;
  }) => Promise<OrderDispatchSyncResult>;
  schedulePackageAutoPipeline: (reason?: string, keys?: string[]) => void;
  runPackageAutoPipeline: (options?: { force?: boolean }) => Promise<void>;
  isAutoPipelineRunning: () => boolean;
  isManifestSyncInFlight: () => boolean;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? 'Error desconocido');
}

export function sortByCreated<T extends { createdAt: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.createdAt - b.createdAt);
}

export function idleAutoPipelineStatus(): AutoPipelineStatus {
  return {
    phase: 'idle',
    message: '',
    manifestsAdded: 0,
    dispatchesAdded: 0,
    guidesPreloaded: 0,
    updatedAt: 0,
  };
}

export function emptyState(config: AppConfig = { ...DEFAULT_CONFIG }): AppState {
  return {
    ready: false,
    config,
    products: [],
    sessions: [],
    events: [],
    movements: [],
    packages: [],
    manifests: [],
    outboxCount: 0,
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    phase: 'idle',
    syncError: null,
    lastSyncAt: null,
    remoteRev: 0,
    catalogAt: null,
    catalogInfo: null,
    skuReviews: {},
    preloadedTransfers: {},
    autoPipelineStatus: idleAutoPipelineStatus(),
    pendingTransferCode: null,
    sessionTransferMeta: {},
    sessionExpiries: {},
    sessionExpiryEnabled: {},
  };
}
