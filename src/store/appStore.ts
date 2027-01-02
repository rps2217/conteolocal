import { useRef, useSyncExternalStore } from 'react';
import type {
  AppConfig,
  AppState,
  BackupFile,
  CatalogProduct,
  CatalogSyncInfo,
  CountEvent,
  CountSession,
  ManifestShipment,
  OutboxItem,
  PackageScan,
  SessionSkuExpiry,
  StockMovement,
} from '../types';
import {
  dbCount,
  dbPut,
  dbPutMany,
  metaGet,
  metaSet,
  readSnapshot,
} from '../lib/db';
import type { GmailManifestEmailItem } from '../lib/api';
import type { ParsedStockTransfer } from '../lib/stockTransferEmail';
import type { SessionTransferSnapshot } from '../lib/thermalCountTicket';
import { buildDemoDataset } from '../lib/demo';
import { DEFAULT_CONFIG, loadConfig, saveConfig } from '../lib/storage';
import { toast } from '../lib/toast';
import {
  applyInitialSetup,
  associateBarcodeToProduct,
  importLocalCatalogProducts,
  leaveDemoMode,
  loadDemoData,
  readLearnedBarcodes,
  saveProductBoxSize,
  saveShipmentExpectedPackages,
  seedDemoData,
  syncCatalogFromRemote,
} from './catalogSlice';
import { createGmailManifestController } from './gmailManifests';
import { createGmailPipelineController } from './gmailPipeline';
import {
  attachCarrierBarcodeToPackage,
  importManifestShipments,
  linkContainerToPackage,
  linkOrderToPackage,
  recordPackageScan,
  saveAndSyncManifestSenders,
  softDeleteManifestBatch,
  softDeletePackageBatch,
  softDeletePackageScan,
  unlinkContainerFromPackage,
  unlinkOrderFromPackage,
} from './packagesSlice';
import {
  archiveSessionToSheet,
  createNewSession,
  createRecountFromSession,
  createTransferCountSession,
  hydrateSessionTransferMetaFromGmail,
  joinSessionByCode,
  linkHallazgoToCatalogSku,
  linkSessionToShipment,
  mergeTransferMetaEntries,
  recordCountEvent,
  recordStockMovement,
  reverseSessionEvent,
  setSessionSkuQuantity,
  softDeleteSession,
  undoSessionLastEvent,
  updateSessionDetails,
  updateSkuReviewState,
} from './sessionsSlice';
import {
  recordSessionSkuExpiry,
  setSessionExpiryCaptureEnabled,
  skipSessionSkuExpiry,
  syncPendingExpiriesQueue,
  type ExpirySyncOutcome,
} from './expirySlice';
import { createSyncController } from './syncEngine';
import {
  emptyState,
  getErrorMessage,
  idleAutoPipelineStatus,
  sortByCreated,
  type AttachmentAnalysisResult,
  type CountInput,
  type CreateSessionInput,
  type CreateTransferSessionInput,
  type GmailCandidateListResult,
  type ManifestSyncResult,
  type MovementInput,
  type OrderDispatchSyncResult,
  type StoreHost,
} from './types';

export type {
  CreateSessionInput,
  CreateTransferSessionInput,
  CountInput,
  MovementInput,
} from './types';

class AppStore {
  private state: AppState = emptyState({ ...DEFAULT_CONFIG });
  private listeners = new Set<() => void>();
  private syncing = false;
  private autoTimer: number | null = null;
  private packageSyncTimer: number | null = null;
  private initPromise: Promise<void> | null = null;
  private themeMedia: MediaQueryList | null = null;
  private started = false;

  private readonly host: StoreHost;
  private readonly gmailManifests: ReturnType<typeof createGmailManifestController>;
  private readonly gmailPipeline: ReturnType<typeof createGmailPipelineController>;
  private readonly syncEngine: ReturnType<typeof createSyncController>;

  constructor() {
    this.host = {
      getState: () => this.state,
      set: (patch) => this.set(patch),
      getSyncing: () => this.syncing,
      setSyncing: (value) => {
        this.syncing = value;
      },
      updateConfig: (patch) => this.updateConfig(patch),
      applyTheme: () => this.applyTheme(),
      scheduleAutoSync: () => this.scheduleAutoSync(),
      clearQuickPackageSync: () => this.clearQuickPackageSync(),
      scheduleQuickPackageSync: () => this.scheduleQuickPackageSync(),
      persistSession: (session, enqueue = true) => this.persistSession(session, enqueue),
      enqueueOutbox: (kind, refId, payload) => this.enqueueOutbox(kind, refId, payload),
      mergeAndPersistSessionTransferMeta: (updates) =>
        mergeTransferMetaEntries(this.host, updates),
      linkSessionToShipment: (sessionId, input) =>
        linkSessionToShipment(this.host, sessionId, input),
      setSessionExpiryEnabled: (sessionId, enabled) =>
        setSessionExpiryCaptureEnabled(this.host, sessionId, enabled),
      syncPendingExpiries: (options) => syncPendingExpiriesQueue(this.host, options),
      addCount: (input) => this.addCount(input),
      associateBarcode: (sku, barcode) => this.associateBarcode(sku, barcode),
      syncCatalog: (sheetOverride) => this.syncCatalog(sheetOverride),
      loadDemo: (userName) => this.loadDemo(userName),
      importManifestEntries: (entries) => this.importManifestEntries(entries),
      savePreloadedTransfers: (incoming, matchedTokens) =>
        this.savePreloadedTransfers(incoming, matchedTokens),
      flushOutbox: (force) => this.syncEngine.flushOutbox(force),
      pullRemote: (forceFull) => this.syncEngine.pullRemote(forceFull),
      syncNow: (trigger) => this.syncNow(trigger),
      syncManifestsFromGmail: (options) => this.syncManifestsFromGmail(options),
      syncOrderDispatchesFromGmail: (options) => this.syncOrderDispatchesFromGmail(options),
      schedulePackageAutoPipeline: (reason, keys) =>
        this.schedulePackageAutoPipeline(reason, keys),
      runPackageAutoPipeline: (options) => this.runPackageAutoPipeline(options),
      isAutoPipelineRunning: () => this.gmailPipeline.isAutoPipelineRunning(),
      isManifestSyncInFlight: () => this.gmailManifests.isManifestSyncInFlight(),
    };

    this.gmailManifests = createGmailManifestController(this.host);
    this.gmailPipeline = createGmailPipelineController(this.host);
    this.syncEngine = createSyncController(this.host);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): AppState => this.state;

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const config = loadConfig();
    if (!config.deviceName) {
      const suffix = Math.random().toString(36).slice(2, 4).toUpperCase();
      config.deviceName = `Terminal ${suffix}`;
      saveConfig(config);
    }
    try {
      let snapshot = await readSnapshot();
      const demoCatalogMissing =
        config.demo &&
        snapshot.products.length === 0 &&
        (!snapshot.catalogInfo || snapshot.catalogInfo.sheet === 'Demo');
      if (demoCatalogMissing) {
        await seedDemoData(config.userName || 'Operador Demo');
        snapshot = await readSnapshot();
      } else if (config.demo && snapshot.packages.length === 0) {
        const seededPackages = await metaGet<boolean>('demoPackagesSeeded', false);
        if (!seededPackages) {
          const demoPackages = buildDemoDataset().packages;
          await dbPutMany('packages', demoPackages);
          await metaSet('demoPackagesSeeded', true);
          snapshot = { ...snapshot, packages: demoPackages };
        }
      }
      const preloadedTransfers = await metaGet<Record<string, ParsedStockTransfer>>(
        'preloadedStockTransfers',
        {},
      );
      const sessionTransferMeta = await metaGet<Record<string, SessionTransferSnapshot>>(
        'sessionTransferMeta',
        {},
      );
      this.state = {
        ...this.state,
        ready: true,
        config,
        products: snapshot.products,
        sessions: snapshot.sessions,
        events: snapshot.events,
        movements: snapshot.movements,
        packages: sortByCreated(snapshot.packages ?? []),
        manifests: snapshot.manifests ?? [],
        outboxCount: snapshot.outbox.length,
        remoteRev: snapshot.remoteRev,
        lastSyncAt: snapshot.lastSyncAt,
        catalogAt: snapshot.catalogAt,
        catalogInfo: snapshot.catalogInfo,
        skuReviews: snapshot.skuReviews ?? {},
        preloadedTransfers: preloadedTransfers ?? {},
        autoPipelineStatus: idleAutoPipelineStatus(),
        pendingTransferCode: null,
        sessionTransferMeta: sessionTransferMeta ?? {},
        sessionExpiries: snapshot.sessionExpiries ?? {},
        sessionExpiryEnabled: snapshot.sessionExpiryEnabled ?? {},
        online: navigator.onLine,
        phase: config.demo ? 'demo' : 'idle',
      };
      this.emit();
    } catch (error) {
      this.state = { ...this.state, ready: true, config, syncError: getErrorMessage(error) };
      this.emit();
      toast.error('No se pudo abrir el almacenamiento local', getErrorMessage(error));
    }

    this.applyTheme();
    this.attachListeners();
    this.scheduleAutoSync();
    if (config.onboarded && config.apiUrl && !config.demo) {
      window.setTimeout(() => void this.syncNow('init'), 150);
    }
  }

  private attachListeners(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);

    if (typeof window.matchMedia === 'function') {
      this.themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
      this.themeMedia.addEventListener('change', this.applyTheme);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const { config, lastSyncAt } = this.state;
      if (!config.autoSync || !config.apiUrl || config.demo) return;
      if (!lastSyncAt || Date.now() - lastSyncAt > 30_000) void this.syncNow('visibility');
    });
  }

  private handleOnline = (): void => {
    this.set({ online: true, phase: this.state.config.demo ? 'demo' : 'idle' });
    if (this.state.config.autoSync && this.state.config.apiUrl && !this.state.config.demo) {
      void this.syncNow('online');
    } else if (!this.state.config.demo) {
      void this.syncPendingExpiries();
    }
  };

  private handleOffline = (): void => {
    this.set({ online: false, phase: 'offline' });
  };

  private scheduleAutoSync(): void {
    if (this.autoTimer) window.clearInterval(this.autoTimer);
    this.autoTimer = null;
    const { config } = this.state;
    if (!config.autoSync || !config.apiUrl || config.demo) return;
    this.autoTimer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void this.syncNow('auto');
    }, 25_000);
  }

  private clearQuickPackageSync(): void {
    if (this.packageSyncTimer) {
      window.clearTimeout(this.packageSyncTimer);
      this.packageSyncTimer = null;
    }
  }

  private scheduleQuickPackageSync(): void {
    this.clearQuickPackageSync();
    const { config, online } = this.state;
    if (
      typeof window === 'undefined' ||
      config.demo ||
      !config.autoSync ||
      !config.apiUrl ||
      !online
    ) {
      return;
    }
    this.packageSyncTimer = window.setTimeout(() => {
      this.packageSyncTimer = null;
      void this.syncNow('auto');
    }, 3_500);
  }

  private async persistSession(session: CountSession, enqueue = true): Promise<void> {
    await dbPut('sessions', session);
    if (enqueue) {
      await this.enqueueOutbox('session', session.id, session);
    }
    const exists = this.state.sessions.some((item) => item.id === session.id);
    this.set({
      sessions: exists
        ? this.state.sessions.map((item) => (item.id === session.id ? session : item))
        : [...this.state.sessions, session],
    });
  }

  private async enqueueOutbox(
    kind: OutboxItem['kind'],
    refId: string,
    payload: unknown,
  ): Promise<void> {
    // En modo demo no se encola nada: los datos de ejemplo nunca deben
    // terminar en la planilla real al salir del demo.
    if (this.state.config.demo) return;
    const item: OutboxItem = {
      id: `${kind}:${refId}`,
      kind,
      refId,
      payload,
      createdAt: Date.now(),
      attempts: 0,
      nextAttemptAt: 0,
    };
    await dbPut('outbox', item);
    const count = await dbCount('outbox');
    this.set({ outboxCount: count });
  }

  applyTheme = (): void => {
    if (typeof document === 'undefined') return;
    const mode = this.state.config.theme;
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = mode === 'dark' || (mode === 'system' && prefersDark);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#050506' : '#f5f7fb');
  };

  updateConfig(patch: Partial<AppConfig>): AppConfig {
    const config = { ...this.state.config, ...patch };
    saveConfig(config);
    this.set({ config });
    this.applyTheme();
    this.scheduleAutoSync();
    if (config.demo) this.set({ phase: 'demo' });
    return config;
  }

  // ---- Catálogo y modo demo ----

  loadDemo(userName?: string): Promise<void> {
    return loadDemoData(this.host, userName);
  }

  leaveDemo(): Promise<void> {
    return leaveDemoMode(this.host);
  }

  applySetup(
    patch: Partial<AppConfig>,
    catalog: { products: CatalogProduct[]; info: CatalogSyncInfo },
  ): Promise<void> {
    return applyInitialSetup(this.host, patch, catalog);
  }

  syncCatalog(sheetOverride?: string): Promise<CatalogSyncInfo> {
    return syncCatalogFromRemote(this.host, sheetOverride);
  }

  importLocalCatalog(
    products: CatalogProduct[],
    info: CatalogSyncInfo,
  ): Promise<CatalogSyncInfo> {
    return importLocalCatalogProducts(this.host, products, info);
  }

  associateBarcode(sku: string, barcode: string): Promise<CatalogProduct | null> {
    return associateBarcodeToProduct(this.host, sku, barcode);
  }

  getLearnedBarcodes(): Promise<Array<{ sku: string; barcodes: string[] }>> {
    return readLearnedBarcodes();
  }

  saveBoxSize(sku: string, perBox: number): void {
    saveProductBoxSize(this.host, sku, perBox);
  }

  savePackageShipmentExpected(shipment: string, total: number | null): void {
    saveShipmentExpectedPackages(this.host, shipment, total);
  }

  // ---- Sesiones y conteos ----

  createSession(input: CreateSessionInput): Promise<CountSession> {
    return createNewSession(this.host, input);
  }

  createRecountSession(sourceSessionId: string): Promise<CountSession> {
    return createRecountFromSession(this.host, sourceSessionId);
  }

  createTransferSession(input: CreateTransferSessionInput): Promise<CountSession> {
    return createTransferCountSession(this.host, input);
  }

  hydrateSessionTransferFromGmail(
    session: CountSession,
  ): Promise<{ ok: boolean; found: number; message?: string }> {
    return hydrateSessionTransferMetaFromGmail(this.host, session);
  }

  linkSessionToShipment(
    sessionId: string,
    input: { shipment: string; reference?: string; manifestNumber?: string },
  ): Promise<CountSession | null> {
    return linkSessionToShipment(this.host, sessionId, input);
  }

  setSkuReview(
    sessionId: string,
    sku: string,
    patch: { verified?: boolean; note?: string },
  ): Promise<void> {
    return updateSkuReviewState(this.host, sessionId, sku, patch);
  }

  setSessionExpiryEnabled(sessionId: string, enabled: boolean): Promise<void> {
    return setSessionExpiryCaptureEnabled(this.host, sessionId, enabled);
  }

  recordSkuExpiry(input: {
    sessionId: string;
    sku: string;
    barcode: string;
    productName?: string;
    mm: string | number;
    yyyy: string | number;
  }): Promise<SessionSkuExpiry> {
    return recordSessionSkuExpiry(this.host, input);
  }

  skipSkuExpiry(input: {
    sessionId: string;
    sku: string;
    barcode: string;
    productName?: string;
  }): Promise<SessionSkuExpiry> {
    return skipSessionSkuExpiry(this.host, input);
  }

  syncPendingExpiries(options?: {
    forceRefreshContext?: boolean;
    sessionId?: string;
  }): Promise<ExpirySyncOutcome> {
    return syncPendingExpiriesQueue(this.host, options);
  }

  resolveHallazgoToSku(
    sessionId: string,
    hallazgoSku: string,
    targetProduct: CatalogProduct,
  ): Promise<{ movedUnits: number; learnedCode: string | null }> {
    return linkHallazgoToCatalogSku(this.host, sessionId, hallazgoSku, targetProduct);
  }

  addCount(input: CountInput): Promise<CountEvent | null> {
    return recordCountEvent(this.host, input);
  }

  setCountedQuantity(
    sessionId: string,
    meta: { sku: string; skuName: string; barcode: string },
    target: number,
    note?: string,
  ): Promise<CountEvent | null> {
    return setSessionSkuQuantity(this.host, sessionId, meta, target, note);
  }

  undoLastEvent(sessionId: string): Promise<CountEvent | null> {
    return undoSessionLastEvent(this.host, sessionId);
  }

  reverseEvent(sessionId: string, eventId: string): Promise<CountEvent | null> {
    return reverseSessionEvent(this.host, sessionId, eventId);
  }

  addMovement(input: MovementInput): Promise<StockMovement | null> {
    return recordStockMovement(this.host, input);
  }

  updateSession(
    sessionId: string,
    patch: Partial<Pick<CountSession, 'name' | 'location' | 'notes' | 'mode' | 'status'>>,
  ): Promise<CountSession | null> {
    return updateSessionDetails(this.host, sessionId, patch);
  }

  deleteSession(sessionId: string): Promise<void> {
    return softDeleteSession(this.host, sessionId);
  }

  joinByCode(rawCode: string): Promise<CountSession | null> {
    return joinSessionByCode(this.host, rawCode);
  }

  archiveSession(sessionId: string): Promise<{ rows: number; sheet: string }> {
    return archiveSessionToSheet(this.host, sessionId);
  }

  // ---- Bultos y manifiestos ----

  addPackageScan(rawBarcode: string): Promise<PackageScan | null> {
    return recordPackageScan(this.host, rawBarcode);
  }

  linkPackageContainer(packageId: string, rawContainer: string): Promise<PackageScan | null> {
    return linkContainerToPackage(this.host, packageId, rawContainer);
  }

  attachCarrierToPackage(packageId: string, rawCarrier: string): Promise<PackageScan | null> {
    return attachCarrierBarcodeToPackage(this.host, packageId, rawCarrier);
  }

  linkPackageOrder(packageId: string, rawOrder: string): Promise<PackageScan | null> {
    return linkOrderToPackage(this.host, packageId, rawOrder);
  }

  unlinkPackageContainer(packageId: string): Promise<PackageScan | null> {
    return unlinkContainerFromPackage(this.host, packageId);
  }

  unlinkPackageOrder(packageId: string): Promise<PackageScan | null> {
    return unlinkOrderFromPackage(this.host, packageId);
  }

  deletePackageScan(packageId: string): Promise<void> {
    return softDeletePackageScan(this.host, packageId);
  }

  deletePackageScans(packageIds: string[]): Promise<number> {
    return softDeletePackageBatch(this.host, packageIds);
  }

  importManifestEntries(entries: ManifestShipment[]): Promise<number> {
    return importManifestShipments(this.host, entries);
  }

  deleteManifestBatch(manifestNumber: string): Promise<number> {
    return softDeleteManifestBatch(this.host, manifestNumber);
  }

  saveManifestSenders(
    raw: string | string[],
    requireWord?: boolean,
  ): Promise<{ senders: string[]; query: string; updated: boolean; syncedRemote: boolean }> {
    return saveAndSyncManifestSenders(this.host, raw, requireWord);
  }

  // ---- Manifiestos y pipeline de Gmail ----

  syncManifestsFromGmail(options?: {
    q?: string;
    days?: number;
    maxBatches?: number;
    includeProcessed?: boolean;
    ignoreTargetFilter?: boolean;
    communeOnly?: boolean;
    silent?: boolean;
    onProgress?: (status: string) => void;
  }): Promise<ManifestSyncResult> {
    return this.gmailManifests.syncManifestsFromGmail(options);
  }

  listGmailCandidateEmails(options?: {
    q?: string;
    days?: number;
    limit?: number;
  }): Promise<GmailCandidateListResult> {
    return this.gmailManifests.listGmailCandidateEmails(options);
  }

  analyzeSingleGmailAttachment(
    item: GmailManifestEmailItem,
    options?: {
      cachedBase64?: string;
      ignoreTargetFilter?: boolean;
      communeOnly?: boolean;
      autoDriveOcr?: boolean;
      onProgress?: (status: string) => void;
    },
  ): Promise<AttachmentAnalysisResult> {
    return this.gmailManifests.analyzeSingleGmailAttachment(item, options);
  }

  syncManifestsNow(): Promise<{
    ok: boolean;
    syncedToSheets: boolean;
    missingManifestsBackend: boolean;
    pendingManifests: number;
    message?: string;
  }> {
    return this.gmailManifests.syncManifestsNow();
  }

  syncOrderDispatchesFromGmail(options?: {
    days?: number;
    maxBatches?: number;
    useCooldown?: boolean;
    includeMatched?: boolean;
    targetOrders?: string[];
    targetContainers?: string[];
    onProgress?: (status: string) => void;
  }): Promise<OrderDispatchSyncResult> {
    return this.gmailPipeline.syncOrderDispatchesFromGmail(options);
  }

  setPendingTransferCode(code: string | null): void {
    this.set({ pendingTransferCode: code });
  }

  savePreloadedTransfers(
    incoming: ParsedStockTransfer[],
    matchedTokens: string[] = [],
  ): Promise<number> {
    return this.gmailPipeline.savePreloadedTransfers(incoming, matchedTokens);
  }

  schedulePackageAutoPipeline(reason = 'scan', keys?: string[]): void {
    this.gmailPipeline.schedulePackageAutoPipeline(reason, keys);
  }

  runPackageAutoPipeline(options?: { force?: boolean }): Promise<void> {
    return this.gmailPipeline.runPackageAutoPipeline(options);
  }

  // ---- Sincronización y respaldos ----

  syncNow(
    trigger: 'manual' | 'auto' | 'init' | 'online' | 'visibility' | 'join' | 'setup' = 'auto',
  ): Promise<{ ok: boolean; message?: string }> {
    return this.syncEngine.syncNow(trigger);
  }

  exportBackup(): Promise<BackupFile> {
    return this.syncEngine.exportBackup();
  }

  importBackup(text: string): Promise<void> {
    return this.syncEngine.importBackup(text);
  }

  clearAllLocal(options?: { reseedDemo?: boolean }): Promise<void> {
    return this.syncEngine.clearAllLocal(options);
  }

  dismissSyncError(): void {
    this.set({ syncError: null, phase: this.state.config.demo ? 'demo' : 'idle' });
  }
}

export const store = new AppStore();

export function useApp(): AppState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export { shallowEqual } from '../lib/shallowEqual';

/**
 * Suscripción selectiva al store global para evitar re-renders cuando cambian
 * ramas no relacionadas del estado (ej. eventos de conteo mientras se pistolean bultos).
 */
export function useAppSelector<T>(
  selector: (state: AppState) => T,
  equalityFn: (a: T, b: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ hasValue: boolean; state: AppState | null; value: T }>({
    hasValue: false,
    state: null,
    value: undefined as T,
  });

  const getSelected = () => {
    const nextState = store.getSnapshot();
    const cache = cacheRef.current;
    if (cache.hasValue && cache.state === nextState) {
      return cache.value;
    }
    const nextValue = selector(nextState);
    if (cache.hasValue && equalityFn(cache.value, nextValue)) {
      cache.state = nextState;
      return cache.value;
    }
    cache.hasValue = true;
    cache.state = nextState;
    cache.value = nextValue;
    return nextValue;
  };

  return useSyncExternalStore(store.subscribe, getSelected, getSelected);
}

export function getSessionById(state: AppState, id: string | undefined): CountSession | undefined {
  if (!id) return undefined;
  return state.sessions.find((session) => session.id === id && !session.deletedAt);
}

export function sessionEvents(state: AppState, sessionId: string): CountEvent[] {
  return state.events.filter((event) => event.sessionId === sessionId);
}

export function sessionMovements(state: AppState, sessionId: string): StockMovement[] {
  return state.movements.filter((movement) => movement.sessionId === sessionId);
}

export function pendingSessionCount(state: AppState): number {
  return state.outboxCount;
}

export { metaGet };
