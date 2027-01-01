import { useRef, useSyncExternalStore } from 'react';
import type {
  AppConfig,
  AppState,
  AutoPipelineStatus,
  BackupFile,
  CatalogProduct,
  CatalogSyncInfo,
  CountEvent,
  CountSession,
  ManifestShipment,
  MovementKind,
  OutboxItem,
  PackageScan,
  SessionMode,
  StockMovement,
} from '../types';
import {
  dbClear,
  dbCount,
  dbDeleteMany,
  dbGetAll,
  dbPut,
  dbPutMany,
  metaGet,
  metaSet,
  readSnapshot,
  replaceAllData,
  clearLocalData,
} from '../lib/db';
import {
  archiveSession as archiveSessionApi,
  fetchCatalogMeta,
  fetchCatalog,
  fetchGmailAttachment,
  fetchGmailManifests,
  fetchSessionByCode,
  listGmailManifestEmails,
  pullChanges,
  pushChanges,
  runGmailDriveOcr,
  searchGmailMessages,
  type GmailManifestEmailItem,
  type PushPayload,
} from '../lib/api';
import { buildReconciliation } from '../lib/aggregation';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../lib/barcode';
import {
  buildTransferGmailQuery,
  collectPendingTransferTokens,
  mergePreloadedTransfers,
  parseStockTransferMessage,
  type ParsedStockTransfer,
} from '../lib/stockTransferEmail';
import {
  createSnapshotFromTransfers,
  type SessionTransferSnapshot,
} from '../lib/thermalCountTicket';
import { buildDemoDataset } from '../lib/demo';
import { deviceId, normalizeJoinCode, sessionCode, uid } from '../lib/ids';
import {
  decodeBase64ToBytes,
  normalizeManifestMatchText,
} from '../lib/manifestText';
import { parseDriveOcrResponse } from '../lib/manifestLocalOcr';
import { buildDispatchManifestEntry } from '../lib/knopDispatchShared';
import { loadAnalyzedAttachments } from '../lib/analyzedAttachments';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildManifestByShipmentMap,
  extractReferenceSearchTokens,
  findDispatchForPackage,
  formatPackageDateParts,
  parsePackageBarcode,
  resolvePackageParts,
} from '../lib/packages';
import {
  DEFAULT_CONFIG,
  DEFAULT_GMAIL_MANIFEST_QUERY,
  DEFAULT_KNOP_DISPATCH_SENDER,
  DEFAULT_MANIFEST_SENDERS,
  buildGmailDispatchQuery,
  buildGmailManifestQuery,
  loadConfig,
  parseManifestSenders,
  saveConfig,
} from '../lib/storage';
import { toast } from '../lib/toast';
import { canCloseSession, canDeleteSession } from '../lib/permissions';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? 'Error desconocido');
}

function sortByCreated<T extends { createdAt: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.createdAt - b.createdAt);
}

function idleAutoPipelineStatus(): AutoPipelineStatus {
  return {
    phase: 'idle',
    message: '',
    manifestsAdded: 0,
    dispatchesAdded: 0,
    guidesPreloaded: 0,
    updatedAt: 0,
  };
}

function emptyState(config: AppConfig): AppState {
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
  };
}

export interface CreateSessionInput {
  name: string;
  location: string;
  mode: SessionMode;
  scope: string;
  notes: string;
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
}

export interface CountInput {
  sessionId: string;
  sku: string;
  skuName: string;
  barcode: string;
  delta: number;
  kind?: CountEvent['kind'];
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

class AppStore {
  private state: AppState = emptyState({ ...DEFAULT_CONFIG });
  private listeners = new Set<() => void>();
  private syncing = false;
  private autoTimer: number | null = null;
  private packageSyncTimer: number | null = null;
  private autoPipelineTimer: number | null = null;
  private autoPipelineRunning = false;
  private autoPipelineDirty = false;
  private bridgeMissingMessagesAction = false;
  private lastManifestAutoPollAt = 0;
  private initPromise: Promise<void> | null = null;
  private themeMedia: MediaQueryList | null = null;
  private started = false;
  private warnedMissingPackagesBackend = false;
  private warnedMissingManifestsBackend = false;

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
        await this.seedDemoData(config.userName || 'Operador Demo');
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
    if (typeof window === 'undefined' || config.demo || !config.autoSync || !config.apiUrl || !online) {
      return;
    }
    this.packageSyncTimer = window.setTimeout(() => {
      this.packageSyncTimer = null;
      void this.syncNow('auto');
    }, 3_500);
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

  private async seedDemoData(userName: string): Promise<void> {
    const dataset = buildDemoDataset();
    await replaceAllData(dataset);
    await dbClear('outbox');
    await metaSet('remoteRev', 0);
    await metaSet('lastSyncAt', null);
    await metaSet('catalogAt', Date.now());
    await metaSet('catalogInfo', {
      sheet: 'Demo',
      headers: [],
      mapping: {},
      total: dataset.products.length,
      fetchedAt: Date.now(),
    } satisfies CatalogSyncInfo);
    await metaSet('demoUser', userName);
    await metaSet('demoPackagesSeeded', true);
  }

  async loadDemo(userName?: string): Promise<void> {
    const name =
      userName?.trim() || this.state.config.userName.trim() || 'Operador Demo';
    await clearLocalData();
    const dataset = buildDemoDataset();
    await replaceAllData(dataset);
    await metaSet('remoteRev', 0);
    await metaSet('lastSyncAt', null);
    await metaSet('catalogAt', Date.now());
    await metaSet('catalogInfo', {
      sheet: 'Demo',
      headers: [],
      mapping: {},
      total: dataset.products.length,
      fetchedAt: Date.now(),
    } satisfies CatalogSyncInfo);
    await metaSet('demoPackagesSeeded', true);
    const config = this.updateConfig({
      demo: true,
      onboarded: true,
      userName: name,
      catalogSheet: '',
    });
    this.set({
      products: dataset.products,
      sessions: dataset.sessions,
      events: dataset.events,
      movements: dataset.movements,
      packages: sortByCreated(dataset.packages),
      manifests: [],
      outboxCount: 0,
      phase: 'demo',
      syncError: null,
      remoteRev: 0,
      lastSyncAt: null,
      catalogAt: Date.now(),
      catalogInfo: {
        sheet: 'Demo',
        headers: [],
        mapping: {},
        total: dataset.products.length,
        fetchedAt: Date.now(),
      },
      online: navigator.onLine,
      ready: true,
      config,
      preloadedTransfers: {},
      autoPipelineStatus: idleAutoPipelineStatus(),
      pendingTransferCode: null,
      sessionTransferMeta: {},
    });
  }

  /**
   * Sale del modo demo sin arrastrar datos de ejemplo a la planilla real.
   * Limpia sesiones, lecturas y movimientos de demostración y deja la
   * conexión configurada lista para sincronizar.
   */
  async leaveDemo(): Promise<void> {
    await clearLocalData();
    await metaSet('remoteRev', 0);
    await metaSet('lastSyncAt', null);
    await metaSet('catalogAt', null);
    await metaSet('catalogInfo', null);
    const config = this.updateConfig({ demo: false });
    this.set({
      config,
      products: [],
      sessions: [],
      events: [],
      movements: [],
      packages: [],
      manifests: [],
      outboxCount: 0,
      remoteRev: 0,
      lastSyncAt: null,
      catalogAt: null,
      catalogInfo: null,
      phase: 'idle',
      syncError: null,
      preloadedTransfers: {},
      autoPipelineStatus: idleAutoPipelineStatus(),
      pendingTransferCode: null,
      sessionTransferMeta: {},
    });
    this.scheduleAutoSync();
  }

  async applySetup(
    patch: Partial<AppConfig>,
    catalog: { products: CatalogProduct[]; info: CatalogSyncInfo },
  ): Promise<void> {
    const config = this.updateConfig({
      ...patch,
      demo: false,
      onboarded: true,
      catalogSheet: catalog.info.sheet || patch.catalogSheet || '',
    });
    await dbClear('products');
    await dbPutMany('products', catalog.products);
    await metaSet('catalogAt', catalog.info.fetchedAt);
    await metaSet('catalogInfo', catalog.info);
    // La nueva conexión arranca con una lectura limpia del registro remoto.
    await metaSet('remoteRev', 0);
    this.set({
      config,
      products: catalog.products,
      catalogAt: catalog.info.fetchedAt,
      catalogInfo: catalog.info,
      remoteRev: 0,
      phase: 'idle',
      syncError: null,
    });
    this.scheduleAutoSync();
    void this.syncNow('setup');
  }

  async syncCatalog(sheetOverride?: string): Promise<CatalogSyncInfo> {
    const { config } = this.state;
    if (config.demo) throw new Error('Estás en modo demo. Conecta Google Sheets para sincronizar.');
    if (!config.apiUrl) throw new Error('Configura la URL de Apps Script en Ajustes.');
    const rawTarget = sheetOverride ?? config.catalogSheet;
    const isInternalSheetName = (name: string) =>
      name.startsWith('CONTEO_') || name.startsWith('_');
    const targetSheet = isInternalSheetName(rawTarget) ? '' : rawTarget;

    let response = await fetchCatalog(
      { url: config.apiUrl, token: config.token },
      targetSheet,
    );

    if (
      (isInternalSheetName(response.info.sheet) || response.products.length === 0) &&
      targetSheet !== 'CONTEOPRO_CATALOGO'
    ) {
      const cloudFallback = await fetchCatalog(
        { url: config.apiUrl, token: config.token },
        'CONTEOPRO_CATALOGO',
      );
      if (
        !isInternalSheetName(cloudFallback.info.sheet) &&
        cloudFallback.products.length > 0
      ) {
        response = cloudFallback;
      }
    }

    const { products: fetchedProducts, info } = response;
    if (isInternalSheetName(info.sheet)) {
      if (isInternalSheetName(config.catalogSheet)) {
        this.updateConfig({ catalogSheet: '' });
      }
      throw new Error(
        'Aún no hay un catálogo publicado en Google Sheets (CONTEOPRO_CATALOGO). Súbelo primero desde el escritorio.',
      );
    }

    const aliases = await metaGet<Record<string, string[]>>('catalogAliases', {});
    const products = fetchedProducts.map((product) => ({
      ...product,
      barcodes: [...new Set([...(product.barcodes ?? []), ...(aliases[product.sku] ?? [])])],
    }));
    const previous = await dbGetAll<CatalogProduct>('products');
    const nextSkus = new Set(products.map((product) => product.sku));
    const removed = previous.filter((product) => !nextSkus.has(product.sku)).map((p) => p.sku);
    await dbPutMany('products', products);
    if (removed.length) await dbDeleteMany('products', removed);
    await metaSet('catalogAt', info.fetchedAt);
    await metaSet('catalogInfo', info);
    await metaSet('catalogCheckedAt', Date.now());
    const config2 = this.updateConfig({ catalogSheet: info.sheet });
    this.set({
      config: config2,
      products,
      catalogAt: info.fetchedAt,
      catalogInfo: info,
    });
    return info;
  }

  async importLocalCatalog(products: CatalogProduct[], info: CatalogSyncInfo): Promise<CatalogSyncInfo> {
    const aliases = await metaGet<Record<string, string[]>>('catalogAliases', {});
    const productsWithAliases = products.map((product) => ({
      ...product,
      barcodes: [...new Set([...(product.barcodes ?? []), ...(aliases[product.sku] ?? [])])],
    }));
    await dbClear('products');
    await dbPutMany('products', productsWithAliases);
    await metaSet('catalogAt', info.fetchedAt);
    await metaSet('catalogInfo', info);
    await metaSet('catalogCheckedAt', Date.now());
    this.set({
      products: productsWithAliases,
      catalogAt: info.fetchedAt,
      catalogInfo: info,
    });
    return info;
  }

  async associateBarcode(sku: string, barcode: string): Promise<CatalogProduct | null> {
    const normalizedBarcode = barcode.trim();
    if (!normalizedBarcode) return null;
    const product = this.state.products.find((item) => item.sku === sku);
    if (!product) return null;
    if (product.barcodes.includes(normalizedBarcode)) return product;
    const updated = {
      ...product,
      barcodes: [...product.barcodes, normalizedBarcode],
    };
    const aliases = await metaGet<Record<string, string[]>>('catalogAliases', {});
    aliases[sku] = [...new Set([...(aliases[sku] ?? []), normalizedBarcode])];
    await metaSet('catalogAliases', aliases);
    await dbPut('products', updated);
    this.set({
      products: this.state.products.map((item) => (item.sku === sku ? updated : item)),
    });
    return updated;
  }

  async getLearnedBarcodes(): Promise<Array<{ sku: string; barcodes: string[] }>> {
    const aliases = await metaGet<Record<string, string[]>>('catalogAliases', {});
    return Object.entries(aliases)
      .filter(([, barcodes]) => barcodes.length > 0)
      .map(([sku, barcodes]) => ({ sku, barcodes }));
  }

  async createSession(input: CreateSessionInput): Promise<CountSession> {
    const { config, products, sessions } = this.state;
    const scope = input.scope.trim();
    const inScope = (product: CatalogProduct): boolean => {
      if (!scope) return true;
      const haystack = `${product.location ?? ''} ${product.category ?? ''} ${product.name}`.toLowerCase();
      return haystack.includes(scope.toLowerCase());
    };
    const scoped = products.filter(inScope);
    const expected: Record<string, number> = {};
    let expectedTotal = 0;
    for (const product of scoped) {
      if (product.expectedQty > 0) {
        expected[product.sku] = product.expectedQty;
        expectedTotal += product.expectedQty;
      }
    }
    const now = Date.now();
    const session: CountSession = {
      id: uid('ses_'),
      code: sessionCode(sessions.map((item) => item.code)),
      name: input.name.trim() || `Conteo ${new Date(now).toLocaleDateString('es-CL')}`,
      mode: input.mode,
      status: 'open',
      location: input.location.trim(),
      notes: input.notes.trim(),
      createdAt: now,
      createdBy: config.userName.trim() || 'Operador',
      updatedAt: now,
      expected,
      expectedTotal,
      hasTheoretical: scoped.some((product) => product.hasStock && product.expectedQty > 0),
      scopeLabel: scope || 'Todo el catálogo',
    };
    await this.persistSession(session);
    return session;
  }

  async createRecountSession(sourceSessionId: string): Promise<CountSession> {
    const { config, products, sessions, events, movements } = this.state;
    const source = sessions.find((item) => item.id === sourceSessionId && !item.deletedAt);
    if (!source) throw new Error('La sesión origen no existe.');
    const reconciliation = buildReconciliation({
      session: source,
      products,
      events: events.filter((event) => event.sessionId === source.id),
      movements: movements.filter((movement) => movement.sessionId === source.id),
    });
    const discrepancyRows = reconciliation.rows.filter(
      (row) => row.status === 'faltante' || row.status === 'sobrante' || row.status === 'pendiente',
    );
    if (discrepancyRows.length === 0) {
      throw new Error('No hay diferencias ni pendientes para recontar.');
    }
    const expected: Record<string, number> = {};
    let expectedTotal = 0;
    for (const row of discrepancyRows) {
      const targetQty = Math.max(0, row.effectiveExpected);
      expected[row.sku] = targetQty;
      expectedTotal += targetQty;
    }
    const now = Date.now();
    const recount: CountSession = {
      id: uid('ses_'),
      code: sessionCode(sessions.map((item) => item.code)),
      name: `Reconteo · ${source.name}`.slice(0, 80),
      mode: source.mode,
      status: 'open',
      location: source.location,
      notes: `Reconteo de ${discrepancyRows.length} SKU con diferencia de «${source.name}» (#${source.code}).`,
      createdAt: now,
      createdBy: config.userName.trim() || 'Operador',
      updatedAt: now,
      expected,
      expectedTotal,
      hasTheoretical: source.hasTheoretical,
      scopeLabel: `Diferencias (${discrepancyRows.length} SKU)`,
    };
    await this.persistSession(recount);
    return recount;
  }

  async createTransferSession(input: CreateTransferSessionInput): Promise<CountSession> {
    const { config, products, sessions } = this.state;
    const guideList = (input.transfers && input.transfers.length > 0
      ? input.transfers
      : [input.transfer]
    ).filter((g) => g.items && g.items.length > 0);

    if (guideList.length === 0) {
      throw new Error('La transferencia no contiene productos válidos para contar.');
    }

    const index = buildCatalogIndex(products);
    const addedBySku = new Map<string, CatalogProduct>();
    const codeToSku: Record<string, string> = {};
    const expected: Record<string, number> = {};
    let expectedTotal = 0;

    for (const guide of guideList) {
      for (const item of guide.items) {
        const cleanCode = normalizeCode(item.code).replace(/\s+/g, '');
        if (!cleanCode || !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
        const found = findProductByCode(index, cleanCode);
        const sku = found?.sku ?? cleanCode;
        codeToSku[cleanCode] = sku;
        if (!found && !addedBySku.has(sku)) {
          addedBySku.set(sku, {
            sku,
            name: item.description || `Producto ${sku}`,
            barcodes: [cleanCode],
            expectedQty: 0,
            hasStock: false,
            category: 'Transferencia de Stock',
          });
        }
        expected[sku] = (expected[sku] ?? 0) + item.quantity;
        expectedTotal += item.quantity;
      }
    }

    if (expectedTotal <= 0 || Object.keys(expected).length === 0) {
      throw new Error('No se encontraron cantidades positivas en la guía.');
    }

    if (addedBySku.size > 0) {
      const newProducts = [...addedBySku.values()];
      await dbPutMany('products', newProducts);
      this.set({ products: [...this.state.products, ...newProducts] });
    }

    const first = guideList[0];
    const isMulti = guideList.length > 1;
    const guideNumbers = guideList.map((g) => g.guideNumber).filter(Boolean);
    const docNumbers = guideList.map((g) => g.baseDocument).filter(Boolean);
    const guideTag = guideNumbers.length > 0
      ? isMulti
        ? `Guías ${guideNumbers.join(' + ')}`
        : `Guía ${guideNumbers[0]}`
      : '';
    const docTag = docNumbers.length > 0
      ? isMulti
        ? `Docs. ${docNumbers.join(' + ')}`
        : `Doc. ${docNumbers[0]}`
      : '';
    const refTag = input.reference?.trim() ? `Ref. ${input.reference.trim()}` : '';
    const shipTag = input.shipment?.trim() ? `Envío ${input.shipment.trim()}` : '';

    const now = Date.now();
    const defaultName = isMulti
      ? guideNumbers.length > 0
        ? `${guideList.length} Guías · ${guideNumbers.join(' + ')}`
        : `${guideList.length} Guías · ${shipTag || refTag || new Date(now).toLocaleDateString('es-CL')}`
      : guideTag && docTag
        ? `${guideTag} · ${docTag}`
        : guideTag || docTag || refTag || shipTag || `Transferencia ${new Date(now).toLocaleDateString('es-CL')}`;

    const autoNotes = [
      isMulti
        ? `Multi-guía (${guideList.length}): ${guideList
            .map((g) => [g.guideNumber ? `G.${g.guideNumber}` : '', g.baseDocument ? `D.${g.baseDocument}` : ''].filter(Boolean).join('/') || 'Guía')
            .join(', ')}`
        : '',
      first.originWarehouse ? `Origen bodega: ${first.originWarehouse}` : '',
      first.destinationStore ? `Destino: Local ${first.destinationStore}` : '',
      first.transferDate ? `Fecha guía: ${first.transferDate}` : '',
      first.operator ? `Operador bodega: ${first.operator}` : '',
      shipTag,
      refTag,
      input.manifestNumber?.trim() ? `Manifiesto: ${input.manifestNumber.trim()}` : '',
      input.notes?.trim() ?? '',
    ]
      .filter(Boolean)
      .join(' · ');

    const scopeParts = [guideTag, docTag, shipTag].filter(Boolean);

    const session: CountSession = {
      id: uid('ses_'),
      code: sessionCode(sessions.map((item) => item.code)),
      name: defaultName.slice(0, 80),
      mode: input.mode,
      status: 'open',
      location:
        input.location?.trim() ||
        (first.destinationStore ? `Local ${first.destinationStore}` : ''),
      notes: autoNotes.slice(0, 260),
      createdAt: now,
      createdBy: config.userName.trim() || 'Operador',
      updatedAt: now,
      expected,
      expectedTotal,
      hasTheoretical: true,
      scopeLabel: scopeParts.join(' · ') || 'Transferencia de Stock',
    };

    await this.persistSession(session);

    const snapshot = createSnapshotFromTransfers(guideList, {
      shipment: input.shipment?.trim() || undefined,
      reference: input.reference?.trim() || undefined,
      manifestNumber: input.manifestNumber?.trim() || undefined,
      codeToSku,
    });
    const nextMetaEntries = Object.entries({
      ...this.state.sessionTransferMeta,
      [session.id]: snapshot,
    })
      .sort(([, a], [, b]) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
      .slice(0, 150);
    const nextMeta = Object.fromEntries(nextMetaEntries);
    await metaSet('sessionTransferMeta', nextMeta);
    this.set({ sessionTransferMeta: nextMeta });

    return session;
  }

  async setSkuReview(
    sessionId: string,
    sku: string,
    patch: { verified?: boolean; note?: string },
  ): Promise<void> {
    const currentAll = { ...this.state.skuReviews };
    const sessionMap = { ...(currentAll[sessionId] ?? {}) };
    const existing = sessionMap[sku] ?? { updatedAt: Date.now() };
    const nextNote = patch.note !== undefined ? patch.note.trim() : existing.note;
    const nextVerified = patch.verified !== undefined ? patch.verified : existing.verified;
    if (!nextVerified && !nextNote) {
      delete sessionMap[sku];
    } else {
      sessionMap[sku] = {
        verified: nextVerified || undefined,
        note: nextNote || undefined,
        updatedAt: Date.now(),
      };
    }
    if (Object.keys(sessionMap).length === 0) {
      delete currentAll[sessionId];
    } else {
      currentAll[sessionId] = sessionMap;
    }
    await metaSet('skuReviews', currentAll);
    this.set({ skuReviews: currentAll });
  }

  async resolveHallazgoToSku(
    sessionId: string,
    hallazgoSku: string,
    targetProduct: CatalogProduct,
  ): Promise<{ movedUnits: number; learnedCode: string | null }> {
    const session = this.state.sessions.find((item) => item.id === sessionId);
    if (!session || session.deletedAt) throw new Error('La sesión no existe.');
    if (session.status === 'closed') throw new Error('Reabre la sesión para vincular hallazgos.');
    const sessionEvents = this.state.events.filter(
      (event) => event.sessionId === sessionId && event.sku === hallazgoSku,
    );
    const counted = sessionEvents.reduce((sum, event) => sum + event.delta, 0);
    const rawBarcode =
      sessionEvents.find((event) => event.barcode)?.barcode ||
      hallazgoSku.replace(/^NC-/i, '').trim();
    if (rawBarcode) {
      await this.associateBarcode(targetProduct.sku, rawBarcode);
    }
    if (counted !== 0) {
      await this.addCount({
        sessionId,
        sku: hallazgoSku,
        skuName: `Hallazgo ${rawBarcode || hallazgoSku}`,
        barcode: rawBarcode,
        delta: -counted,
        kind: 'adjust',
        note: `Vinculado al SKU ${targetProduct.sku}`,
      });
      await this.addCount({
        sessionId,
        sku: targetProduct.sku,
        skuName: targetProduct.name,
        barcode: rawBarcode || targetProduct.barcodes[0] || targetProduct.sku,
        delta: counted,
        kind: 'adjust',
        note: `Transferido desde hallazgo ${rawBarcode || hallazgoSku}`,
      });
    }
    return { movedUnits: counted, learnedCode: rawBarcode || null };
  }

  saveBoxSize(sku: string, perBox: number): void {
    const clean = Math.max(1, Math.min(10_000, Math.floor(perBox)));
    if (!sku || !Number.isFinite(clean)) return;
    const prev = this.state.config.boxSizeBySku ?? {};
    if (prev[sku] === clean) return;
    const entries = Object.entries({ ...prev, [sku]: clean });
    const trimmed = Object.fromEntries(entries.slice(-500));
    this.updateConfig({ boxSizeBySku: trimmed });
  }

  savePackageShipmentExpected(shipment: string, total: number | null): void {
    const cleanShipment = shipment.trim();
    if (!cleanShipment) return;
    const prev = { ...(this.state.config.packageExpectedByShipment ?? {}) };
    if (total === null || !Number.isFinite(total) || total <= 0) {
      if (!(cleanShipment in prev)) return;
      delete prev[cleanShipment];
      this.updateConfig({ packageExpectedByShipment: prev });
      return;
    }
    const cleanTotal = Math.max(1, Math.min(999, Math.floor(total)));
    if (prev[cleanShipment] === cleanTotal) return;
    const entries = Object.entries({ ...prev, [cleanShipment]: cleanTotal });
    const trimmed = Object.fromEntries(entries.slice(-300));
    this.updateConfig({ packageExpectedByShipment: trimmed });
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

  private currentSkuQty(sessionId: string, sku: string): number {
    return this.state.events.reduce(
      (sum, event) =>
        event.sessionId === sessionId && event.sku === sku ? sum + event.delta : sum,
      0,
    );
  }

  async addCount(input: CountInput): Promise<CountEvent | null> {
    const session = this.state.sessions.find((item) => item.id === input.sessionId);
    if (!session || session.deletedAt) throw new Error('La sesión no existe.');
    if (session.status === 'closed') throw new Error('La sesión está cerrada. Reábrela para contar.');
    let delta = Number(input.delta);
    if (!Number.isFinite(delta) || delta === 0) return null;
    if (Math.abs(delta) > 100_000) throw new Error('Cantidad fuera de rango.');
    if (delta < 0) {
      const current = this.currentSkuQty(input.sessionId, input.sku);
      if (current + delta < 0) {
        toast.warning(
          'Cantidad mínima alcanzada',
          `${input.skuName} ya está en ${current}. No se puede restar más.`,
        );
        return null;
      }
    }
    const config = this.state.config;
    const event: CountEvent = {
      id: uid('cnt_'),
      sessionId: input.sessionId,
      sku: input.sku,
      skuName: input.skuName || input.sku,
      barcode: input.barcode || '',
      delta,
      kind: input.kind ?? 'scan',
      userId: config.userName.trim() || 'operador',
      userName: config.userName.trim() || 'Operador',
      deviceId: deviceId(),
      createdAt: Date.now(),
      note: input.note?.trim() || undefined,
    };
    await dbPut('events', event);
    await this.enqueueOutbox('count', event.id, event);
    this.set({ events: [...this.state.events, event] });
    return event;
  }

  async setCountedQuantity(
    sessionId: string,
    meta: { sku: string; skuName: string; barcode: string },
    target: number,
  ): Promise<CountEvent | null> {
    if (!Number.isFinite(target) || target < 0) {
      toast.warning('Cantidad inválida', 'La cantidad física no puede ser negativa.');
      return null;
    }
    const current = this.currentSkuQty(sessionId, meta.sku);
    const delta = target - current;
    if (delta === 0) return null;
    return this.addCount({
      sessionId,
      sku: meta.sku,
      skuName: meta.skuName,
      barcode: meta.barcode,
      delta,
      kind: 'adjust',
      note: 'Cantidad fijada manualmente',
    });
  }

  async undoLastEvent(sessionId: string): Promise<CountEvent | null> {
    const events = this.state.events.filter((event) => event.sessionId === sessionId);
    if (events.length === 0) return null;
    const last = events.reduce((latest, event) =>
      event.createdAt >= latest.createdAt ? event : latest,
    );
    return this.addCount({
      sessionId,
      sku: last.sku,
      skuName: last.skuName,
      barcode: last.barcode,
      delta: -last.delta,
      kind: 'adjust',
      note: `Anula lectura ${last.id.slice(0, 10)}`,
    });
  }

  async reverseEvent(sessionId: string, eventId: string): Promise<CountEvent | null> {
    const event = this.state.events.find(
      (item) => item.id === eventId && item.sessionId === sessionId,
    );
    if (!event) return null;
    return this.addCount({
      sessionId,
      sku: event.sku,
      skuName: event.skuName,
      barcode: event.barcode,
      delta: -event.delta,
      kind: 'adjust',
      note: `Anula lectura ${event.id.slice(0, 10)}`,
    });
  }

  async addMovement(input: MovementInput): Promise<StockMovement | null> {
    const session = this.state.sessions.find((item) => item.id === input.sessionId);
    if (!session || session.deletedAt) throw new Error('La sesión no existe.');
    if (session.status === 'closed') throw new Error('La sesión está cerrada.');
    const delta = Number(input.delta);
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100_000) return null;
    const config = this.state.config;
    const movement: StockMovement = {
      id: uid('mov_'),
      sessionId: input.sessionId,
      sku: input.sku,
      skuName: input.skuName || input.sku,
      delta,
      kind: input.kind,
      note: input.note?.trim() || undefined,
      userId: config.userName.trim() || 'operador',
      userName: config.userName.trim() || 'Operador',
      createdAt: Date.now(),
    };
    await dbPut('movements', movement);
    await this.enqueueOutbox('movement', movement.id, movement);
    this.set({ movements: [...this.state.movements, movement] });
    return movement;
  }

  async addPackageScan(rawBarcode: string): Promise<PackageScan | null> {
    const parsed = parsePackageBarcode(normalizeCode(rawBarcode));
    if (!parsed.formatted) return null;
    const createdAt = Date.now();
    const { dateLabel, dayLabel, timeLabel } = formatPackageDateParts(createdAt);
    const pkg: PackageScan = {
      id: uid('pkg_'),
      barcode: parsed.formatted,
      ...(parsed.routing ? { routing: parsed.routing } : {}),
      ...(parsed.shipment ? { shipment: parsed.shipment } : {}),
      ...(parsed.packageNumber ? { packageNumber: parsed.packageNumber } : {}),
      ...(parsed.containerCode ? { containerCode: parsed.containerCode } : {}),
      ...(parsed.orderNumber ? { orderNumber: parsed.orderNumber } : {}),
      createdAt,
      dateLabel,
      dayLabel,
      timeLabel,
    };
    await dbPut('packages', pkg);
    await this.enqueueOutbox('package', pkg.id, pkg);
    this.set({ packages: [...this.state.packages, pkg] });
    this.scheduleQuickPackageSync();
    this.schedulePackageAutoPipeline('scan');
    return pkg;
  }

  async linkPackageContainer(packageId: string, rawContainer: string): Promise<PackageScan | null> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing) return null;
    const parsed = parsePackageBarcode(normalizeCode(rawContainer));
    const containerCode = parsed.containerCode || parsed.raw;
    if (!containerCode) return null;
    const existingParsed = parsePackageBarcode(existing.barcode);
    const orderNumber = existing.orderNumber || existingParsed.orderNumber;
    const shouldPromoteBarcode = existingParsed.kind === 'order' && !existing.shipment;
    const updated: PackageScan = {
      ...existing,
      ...(shouldPromoteBarcode ? { barcode: parsed.formatted } : {}),
      containerCode,
      ...(orderNumber ? { orderNumber } : {}),
    };
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
    this.schedulePackageAutoPipeline('container');
    return updated;
  }

  async attachCarrierToPackage(packageId: string, rawCarrier: string): Promise<PackageScan | null> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing) return null;
    const parsed = parsePackageBarcode(normalizeCode(rawCarrier));
    if (parsed.kind !== 'carrier' || !parsed.formatted) return null;
    const existingParsed = parsePackageBarcode(existing.barcode);
    const containerCode = existing.containerCode || existingParsed.containerCode;
    const orderNumber = existing.orderNumber || existingParsed.orderNumber;
    const updated: PackageScan = {
      ...existing,
      barcode: parsed.formatted,
      ...(parsed.routing ? { routing: parsed.routing } : {}),
      ...(parsed.shipment ? { shipment: parsed.shipment } : {}),
      ...(parsed.packageNumber ? { packageNumber: parsed.packageNumber } : {}),
      ...(containerCode ? { containerCode } : {}),
      ...(orderNumber ? { orderNumber } : {}),
    };
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
    this.schedulePackageAutoPipeline('carrier');
    return updated;
  }

  async linkPackageOrder(packageId: string, rawOrder: string): Promise<PackageScan | null> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing) return null;
    const parsed = parsePackageBarcode(normalizeCode(rawOrder));
    const orderNumber = parsed.orderNumber || parsed.raw;
    if (!orderNumber) return null;
    const updated: PackageScan = { ...existing, orderNumber };
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
    this.schedulePackageAutoPipeline('order');
    return updated;
  }

  async unlinkPackageContainer(packageId: string): Promise<PackageScan | null> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing || !existing.containerCode) return null;
    // Si el código principal era el mismo contenedor (lectura solo Knop), no se quita porque quedaría vacío.
    if (parsePackageBarcode(existing.barcode).kind === 'container') return null;
    const { containerCode: _removed, ...rest } = existing;
    const updated: PackageScan = rest;
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
    return updated;
  }

  async unlinkPackageOrder(packageId: string): Promise<PackageScan | null> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing || !existing.orderNumber) return null;
    // Si el código principal era solo la orden, no se quita porque quedaría vacío.
    if (parsePackageBarcode(existing.barcode).kind === 'order') return null;
    const { orderNumber: _removed, ...rest } = existing;
    const updated: PackageScan = rest;
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
    return updated;
  }

  async deletePackageScan(packageId: string): Promise<void> {
    const existing = this.state.packages.find((item) => item.id === packageId && !item.deletedAt);
    if (!existing) return;
    const updated: PackageScan = { ...existing, deletedAt: Date.now() };
    await dbPut('packages', updated);
    await this.enqueueOutbox('package', updated.id, updated);
    this.set({
      packages: this.state.packages.map((item) => (item.id === packageId ? updated : item)),
    });
    this.scheduleQuickPackageSync();
  }

  async deletePackageScans(packageIds: string[]): Promise<number> {
    if (!canDeleteSession(this.state.config.role)) {
      throw new Error('Solo un administrador puede eliminar lotes de bultos.');
    }
    const idSet = new Set(packageIds.filter(Boolean));
    if (idSet.size === 0) return 0;

    const now = Date.now();
    const updatedById = new Map<string, PackageScan>();
    for (const item of this.state.packages) {
      if (!item.deletedAt && idSet.has(item.id)) {
        updatedById.set(item.id, { ...item, deletedAt: now });
      }
    }
    if (updatedById.size === 0) return 0;

    const updatedList = [...updatedById.values()];
    await dbPutMany('packages', updatedList);

    let outboxCount = this.state.outboxCount;
    if (!this.state.config.demo) {
      const outboxItems: OutboxItem[] = updatedList.map((pkg, index) => ({
        id: `package:${pkg.id}`,
        kind: 'package',
        refId: pkg.id,
        payload: pkg,
        createdAt: now + index,
        attempts: 0,
        nextAttemptAt: 0,
      }));
      await dbPutMany('outbox', outboxItems);
      outboxCount = await dbCount('outbox');
    }

    this.set({
      packages: this.state.packages.map((item) => updatedById.get(item.id) ?? item),
      outboxCount,
    });
    this.scheduleQuickPackageSync();
    return updatedList.length;
  }

  async importManifestEntries(entries: ManifestShipment[]): Promise<number> {
    if (entries.length === 0) return 0;
    const now = Date.now();
    const byId = new Map(this.state.manifests.map((item) => [item.id, item]));
    const changed: ManifestShipment[] = [];
    for (const raw of entries) {
      if (!raw.id || !raw.shipment) continue;
      const existing = byId.get(raw.id);
      if (
        existing &&
        !existing.deletedAt &&
        existing.expectedPackages === raw.expectedPackages &&
        existing.recipient === raw.recipient &&
        existing.reference === raw.reference
      ) {
        continue;
      }
      const next: ManifestShipment = { ...raw, deletedAt: undefined };
      byId.set(next.id, next);
      changed.push(next);
    }
    if (changed.length === 0) return 0;
    await dbPutMany('manifests', changed);
    let outboxCount = this.state.outboxCount;
    if (!this.state.config.demo) {
      const outboxItems: OutboxItem[] = changed.map((item, idx) => ({
        id: `manifest:${item.id}`,
        kind: 'manifest',
        refId: item.id,
        payload: item,
        createdAt: now + idx,
        attempts: 0,
        nextAttemptAt: 0,
      }));
      await dbPutMany('outbox', outboxItems);
      outboxCount = await dbCount('outbox');
    }
    this.set({
      manifests: [...byId.values()],
      outboxCount,
    });
    this.scheduleQuickPackageSync();
    return changed.length;
  }

  async deleteManifestBatch(manifestNumber: string): Promise<number> {
    if (!canDeleteSession(this.state.config.role)) {
      throw new Error('Solo un administrador puede eliminar manifiestos.');
    }
    const now = Date.now();
    const targets = this.state.manifests
      .filter((item) => !item.deletedAt && item.manifestNumber === manifestNumber)
      .map((item) => ({ ...item, deletedAt: now }));
    if (targets.length === 0) return 0;
    await dbPutMany('manifests', targets);
    const updatedIds = new Set(targets.map((t) => t.id));
    let outboxCount = this.state.outboxCount;
    if (!this.state.config.demo) {
      const outboxItems: OutboxItem[] = targets.map((item, idx) => ({
        id: `manifest:${item.id}`,
        kind: 'manifest',
        refId: item.id,
        payload: item,
        createdAt: now + idx,
        attempts: 0,
        nextAttemptAt: 0,
      }));
      await dbPutMany('outbox', outboxItems);
      outboxCount = await dbCount('outbox');
    }
    this.set({
      manifests: this.state.manifests.map((item) =>
        updatedIds.has(item.id) ? { ...item, deletedAt: now } : item,
      ),
      outboxCount,
    });
    this.scheduleQuickPackageSync();
    return targets.length;
  }

  async saveManifestSenders(
    raw: string | string[],
    requireWord?: boolean,
  ): Promise<{ senders: string[]; query: string; updated: boolean; syncedRemote: boolean }> {
    const senders = parseManifestSenders(raw);
    const resolvedRequireWord =
      requireWord !== undefined ? requireWord : Boolean(this.state.config.manifestRequireWord);
    if (senders.length === 0) {
      const current = parseManifestSenders(
        this.state.config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
      );
      return {
        senders: current,
        query: buildGmailManifestQuery(current, resolvedRequireWord),
        updated: false,
        syncedRemote: false,
      };
    }

    const query = buildGmailManifestQuery(senders, resolvedRequireWord);
    const prevSenders = parseManifestSenders(
      this.state.config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );
    const changed =
      JSON.stringify(senders) !== JSON.stringify(prevSenders) ||
      Boolean(this.state.config.manifestRequireWord) !== resolvedRequireWord ||
      (this.state.config.gmailManifestQuery ?? '').trim() !== query;

    this.updateConfig({
      manifestEmailSenders: senders,
      manifestRequireWord: resolvedRequireWord,
      gmailManifestQuery: query,
    });

    if (!this.state.config.demo) {
      await metaSet('pendingManifestSendersSync', true);
    }

    let syncedRemote = false;
    const { config, online } = this.state;
    if (!config.demo && config.apiUrl && online && !this.syncing) {
      try {
        const res = await pushChanges(
          { url: config.apiUrl, token: config.token },
          {
            sessions: [],
            counts: [],
            movements: [],
            manifestSenders: senders,
          },
        );
        await metaSet('pendingManifestSendersSync', false);
        syncedRemote = res.hasManifestSendersAck;
      } catch {
        // Queda marcado en pendingManifestSendersSync para el próximo ciclo de syncNow
      }
    }

    return { senders, query, updated: changed, syncedRemote };
  }

  async syncManifestsFromGmail(options: {
    q?: string;
    days?: number;
    includeProcessed?: boolean;
    ignoreTargetFilter?: boolean;
    communeOnly?: boolean;
    silent?: boolean;
    onProgress?: (status: string) => void;
  } = {}): Promise<{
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
  }> {
    const emptyDiag = {
      ocrFilesScanned: 0,
      totalRowsDetected: 0,
      matchedRows: 0,
      alreadyLoadedRows: 0,
      filteredOutRows: 0,
      unrecognizedFiles: [] as string[],
      sampleUnmatched: [] as string[],
      reviewedFiles: [] as string[],
    };
    const { config, online } = this.state;
    if (!config.gmailManifestsEnabled) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'La lectura de manifiestos desde Gmail está desactivada en este equipo.',
      };
    }
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!bridgeUrl) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message:
          'Falta pegar la URL de GmailBridge.gs en Ajustes → Configuración avanzada y administrador.',
      };
    }
    if (config.demo) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'Sal del modo demo para consultar Gmail.',
      };
    }
    if (!online) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'Sin conexión a internet.',
      };
    }

    const senders = parseManifestSenders(
      config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );
    const effectiveQuery =
      options.q?.trim() ||
      config.gmailManifestQuery?.trim() ||
      buildGmailManifestQuery(senders, Boolean(config.manifestRequireWord)) ||
      DEFAULT_GMAIL_MANIFEST_QUERY;
    const lookbackDays = options.days ?? 60;
    const recipientFilter = options.ignoreTargetFilter ? '' : config.manifestFilterRecipient;
    const communeFilter = options.ignoreTargetFilter ? '' : config.manifestFilterCommune;
    const communeOnly = Boolean(options.communeOnly) && !options.ignoreTargetFilter;
    const filterSig = `${normalizeManifestMatchText(recipientFilter)}|${normalizeManifestMatchText(communeFilter)}|${communeOnly ? 'C' : 'R'}|${effectiveQuery}|v6`;
    const storedProcessed = await metaGet<{ filterSig?: string; ids?: string[] } | string[]>(
      'gmailProcessedMessageIds',
      { filterSig, ids: [] },
    );
    let cachedProcessedIds = Array.isArray(storedProcessed)
      ? storedProcessed
      : storedProcessed.filterSig === filterSig
        ? (storedProcessed.ids ?? [])
        : [];

    const includeProcessed = Boolean(options.includeProcessed);
    const manualResolvedIds: string[] = [];
    if (!includeProcessed) {
      const manualHistory = loadAnalyzedAttachments();
      const finalStatuses = new Set([
        'loaded',
        'already_loaded',
        'no_commune',
        'other_stores',
        'unrecognized',
      ]);
      for (const entry of Object.values(manualHistory)) {
        if (entry.messageId && finalStatuses.has(entry.status)) {
          manualResolvedIds.push(entry.messageId);
        }
      }
    }
    // En "Releer últimos" empezamos con excludeSet vacío para ir paginando TODOS los correos
    // del rango seleccionado sin repetir el mismo lote en cada vuelta.
    const excludeSet = new Set<string>(
      includeProcessed
        ? []
        : [
            ...cachedProcessedIds,
            ...manualResolvedIds,
            ...this.state.manifests
              .filter((item) => !item.deletedAt && item.gmailMessageId)
              .map((item) => item.gmailMessageId as string),
          ],
    );

    try {
      const maxBatches = includeProcessed ? 15 : 15;
      const batchLimit = 5;
      let totalFiles = 0;
      let ocrFilesScanned = 0;
      let totalImported = 0;
      let skippedProcessed = 0;
      let finalHasMore = false;
      let totalRowsDetected = 0;
      let matchedRows = 0;
      let totalDecodedEntries = 0;
      let filteredOutRows = 0;
      const unrecognizedFiles: string[] = [];
      const sampleUnmatchedSet = new Set<string>();
      const reviewedFiles: string[] = [];
      const warnings: string[] = [];

      let driveOcrUnavailable = false;
      let driveOcrErrorMsg = '';
      for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
        options.onProgress?.(
          batchIdx === 0
            ? 'Buscando PDFs en Gmail…'
            : `Buscando siguiente lote de PDFs en Gmail…`,
        );
        const batch = await fetchGmailManifests(
          { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
          {
            q: effectiveQuery,
            days: lookbackDays,
            limit: batchLimit,
            includeProcessed: false,
            excludeMessageIds: [...excludeSet],
          },
        );
        if (batchIdx === 0) {
          skippedProcessed = batch.skippedProcessed;
        }
        totalFiles += batch.attachments.length;
        finalHasMore = batch.hasMore;

        if (batch.attachments.length === 0) {
          finalHasMore = false;
          break;
        }

        const parsedEntries: ManifestShipment[] = [];
        const attemptedIds = new Set<string>();
        const failedIds = new Set<string>();

        for (const att of batch.attachments) {
          if (att.filename && reviewedFiles.length < 8) {
            reviewedFiles.push(att.filename);
          }
          if (att.messageId) {
            attemptedIds.add(att.messageId);
            excludeSet.add(att.messageId);
          }
          try {
            options.onProgress?.(`Revisando ${att.filename}…`);
            const bytes = decodeBase64ToBytes(att.base64);
            const { parseCorreosManifestPdf } = await import('../lib/manifestPdf');
            const parsed = await parseCorreosManifestPdf(bytes, {
              source: 'gmail',
              gmailMessageId: att.messageId,
              filename: att.filename,
              importedAt: Date.now(),
              recipientFilter,
              communeFilter,
              communeOnly,
            });
            totalRowsDetected += parsed.rowsDetected;
            matchedRows += parsed.matchedRows;
            filteredOutRows += parsed.filteredOutRows;
            for (const sample of parsed.sampleUnmatched) {
              if (sampleUnmatchedSet.size < 4) {
                sampleUnmatchedSet.add(
                  sample.commune ? `${sample.recipient} (${sample.commune})` : sample.recipient,
                );
              }
            }

            if (parsed.rowsDetected === 0 || parsed.isLikelyScanned) {
              if (driveOcrUnavailable) {
                if (att.messageId) failedIds.add(att.messageId);
                if (att.filename && unrecognizedFiles.length < 5) {
                  unrecognizedFiles.push(att.filename);
                }
              } else {
                try {
                  options.onProgress?.(`Leyendo escaneo ${att.filename} con Google Drive…`);
                  const driveRes = await runGmailDriveOcr(
                    { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
                    {
                      messageId: att.messageId,
                      attachmentIndex: att.attachmentIndex ?? 0,
                      filename: att.filename,
                    },
                  );
                  ocrFilesScanned += 1;
                  const ocr = parseDriveOcrResponse(driveRes.ocrLines, {
                    filename: att.filename,
                    subject: driveRes.subject || att.subject,
                    emailDateMs: driveRes.dateMs || att.dateMs,
                    source: 'gmail',
                    gmailMessageId: att.messageId,
                    recipientFilter,
                    communeFilter,
                    communeOnly,
                    ignoreTargetFilter: options.ignoreTargetFilter,
                    tableRows: driveRes.ocrTableRows,
                    tableSource: driveRes.ocrTableSource,
                  });
                  parsedEntries.push(...ocr.entries);
                  const ocrRows =
                    ocr.entries.length + ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount;
                  totalRowsDetected += ocrRows;
                  matchedRows += ocr.entries.length;
                  if (ocr.entries.length === 0 && ocr.hasTargetCommune) {
                    if (ocr.unreadableTrackingCount > 0) {
                      warnings.push(
                        `${att.filename}: Drive OCR detectó ${communeFilter || 'ANTOFAGASTA'}, pero ${ocr.unreadableTrackingCount} fila(s) no tuvieron seguimiento legible.`,
                      );
                    } else if (ocr.communeOnlyMatches.length > 0) {
                      warnings.push(
                        `${att.filename}: Drive OCR detectó ${ocr.communeOnlyMatches.length} fila(s) en ${communeFilter || 'ANTOFAGASTA'} con otro destinatario.`,
                      );
                    } else {
                      warnings.push(
                        `${att.filename}: Drive OCR leyó «${communeFilter || 'ANTOFAGASTA'}», pero no se distinguió el código de seguimiento.`,
                      );
                    }
                  } else if (ocr.entries.length === 0 && !ocr.hasTargetCommune) {
                    if (att.filename && unrecognizedFiles.length < 5) {
                      unrecognizedFiles.push(att.filename);
                    }
                  }
                } catch (ocrErr) {
                  const errMsg = getErrorMessage(ocrErr);
                  if (att.messageId) failedIds.add(att.messageId);
                  if (att.filename && unrecognizedFiles.length < 5) {
                    unrecognizedFiles.push(att.filename);
                  }
                  if (/no soportada|unsupported|gmail_ocr|Drive API/i.test(errMsg)) {
                    driveOcrUnavailable = true;
                    driveOcrErrorMsg = /Drive API/i.test(errMsg)
                      ? errMsg
                      : 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos/escaneos.';
                    warnings.push(driveOcrErrorMsg);
                  } else {
                    warnings.push(`${att.filename} (OCR Drive): ${errMsg}`);
                  }
                }
              }
            } else {
              parsedEntries.push(...parsed.entries);
              warnings.push(...parsed.warnings);
            }
          } catch (err) {
            if (att.messageId) failedIds.add(att.messageId);
            warnings.push(`${att.filename}: ${getErrorMessage(err)}`);
          }
        }

        totalDecodedEntries += parsedEntries.length;
        const importedCount = await this.importManifestEntries(parsedEntries);
        totalImported += importedCount;

        const cleanInspectedIds = [...attemptedIds].filter((id) => !failedIds.has(id));
        if (cleanInspectedIds.length > 0) {
          cachedProcessedIds = [...new Set([...cachedProcessedIds, ...cleanInspectedIds])].slice(-500);
          await metaSet('gmailProcessedMessageIds', { filterSig, ids: cachedProcessedIds });
        }

        if (!batch.hasMore) {
          break;
        }
      }

      const alreadyLoadedRows = Math.max(0, totalDecodedEntries - totalImported);
      let missingManifestsBackend = false;
      let pendingManifests = 0;
      if (totalImported > 0 && !this.syncing && config.apiUrl) {
        try {
          const flushRes = await this.flushOutbox(true);
          missingManifestsBackend = flushRes.missingManifestsBackend;
          pendingManifests = flushRes.pendingManifests;
        } catch (flushErr) {
          warnings.push(`Sheets: ${getErrorMessage(flushErr)}`);
          const allOutbox = await dbGetAll<OutboxItem>('outbox');
          pendingManifests = allOutbox.filter((item) => item.kind === 'manifest').length;
        }
      } else {
        const allOutbox = await dbGetAll<OutboxItem>('outbox');
        pendingManifests = allOutbox.filter((item) => item.kind === 'manifest').length;
      }
      await metaSet('gmailManifestCheckedAt', Date.now());
      return {
        ok: true,
        files: totalFiles,
        ocrFilesScanned,
        entries: totalImported,
        skippedProcessed,
        hasMore: finalHasMore,
        warnings,
        totalRowsDetected,
        matchedRows,
        alreadyLoadedRows,
        filteredOutRows,
        unrecognizedFiles,
        sampleUnmatched: [...sampleUnmatchedSet],
        reviewedFiles,
        syncedToSheets: Boolean(config.apiUrl && !config.demo && pendingManifests === 0),
        missingManifestsBackend,
        pendingManifests,
      };
    } catch (error) {
      const message = getErrorMessage(error);
      if (!options.silent) {
        toast.error('No se pudieron leer manifiestos de Gmail', message);
      }
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message,
      };
    }
  }

  async listGmailCandidateEmails(options: {
    q?: string;
    days?: number;
    limit?: number;
  } = {}): Promise<{
    ok: boolean;
    items: GmailManifestEmailItem[];
    cachedBase64ByKey: Record<string, string>;
    hasMore: boolean;
    usedFallback: boolean;
    message?: string;
  }> {
    const { config, online } = this.state;
    if (!config.gmailManifestsEnabled) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message: 'La lectura de manifiestos desde Gmail está desactivada en este equipo.',
      };
    }
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!bridgeUrl) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message: 'Falta pegar la URL de GmailBridge.gs en Ajustes → Configuración avanzada y administrador.',
      };
    }
    if (config.demo || !online) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message: config.demo ? 'Sal del modo demo para consultar Gmail.' : 'Sin conexión a internet.',
      };
    }

    const senders = parseManifestSenders(
      config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );
    const effectiveQuery =
      options.q?.trim() ||
      config.gmailManifestQuery?.trim() ||
      buildGmailManifestQuery(senders, Boolean(config.manifestRequireWord)) ||
      DEFAULT_GMAIL_MANIFEST_QUERY;
    const lookbackDays = options.days ?? 60;
    const limit = options.limit ?? 60;
    const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };

    try {
      const res = await listGmailManifestEmails(connection, {
        q: effectiveQuery,
        days: lookbackDays,
        limit,
      });
      return {
        ok: true,
        items: res.items,
        cachedBase64ByKey: {},
        hasMore: res.hasMore,
        usedFallback: false,
      };
    } catch (error) {
      const message = getErrorMessage(error);
      // Compatibilidad automática si el Apps Script remoto aún es v1.0.1–v1.0.3 (sin gmail_list)
      if (/no soportada|unsupported|gmail_list/i.test(message)) {
        try {
          const items: GmailManifestEmailItem[] = [];
          const cachedBase64ByKey: Record<string, string> = {};
          const excludeSet = new Set<string>();
          let hasMore = false;
          for (let batchIdx = 0; batchIdx < 6; batchIdx += 1) {
            const batch = await fetchGmailManifests(connection, {
              q: effectiveQuery,
              days: lookbackDays,
              limit: 5,
              includeProcessed: false,
              excludeMessageIds: [...excludeSet],
            });
            hasMore = batch.hasMore;
            if (batch.attachments.length === 0) {
              hasMore = false;
              break;
            }
            for (let i = 0; i < batch.attachments.length; i += 1) {
              const att = batch.attachments[i];
              excludeSet.add(att.messageId);
              const attIdx = att.attachmentIndex ?? i;
              const key = `${att.messageId}:${attIdx}:${att.filename}`;
              cachedBase64ByKey[key] = att.base64;
              items.push({
                messageId: att.messageId,
                threadId: att.threadId,
                subject: att.subject,
                from: att.from,
                dateMs: att.dateMs,
                filename: att.filename,
                attachmentIndex: attIdx,
                size: att.size,
              });
            }
            if (!batch.hasMore || items.length >= 30) break;
          }
          items.sort((a, b) => b.dateMs - a.dateMs);
          return {
            ok: true,
            items,
            cachedBase64ByKey,
            hasMore,
            usedFallback: true,
            message:
              'Mostrando correos usando el modo compatible (actualiza GmailBridge.gs a v1.2.0 para listar correos al instante y activar OCR de Google Drive con tablas HTML).',
          };
        } catch (fallbackErr) {
          return {
            ok: false,
            items: [],
            cachedBase64ByKey: {},
            hasMore: false,
            usedFallback: true,
            message: getErrorMessage(fallbackErr),
          };
        }
      }
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message,
      };
    }
  }

  async analyzeSingleGmailAttachment(
    item: GmailManifestEmailItem,
    options: {
      cachedBase64?: string;
      ignoreTargetFilter?: boolean;
      communeOnly?: boolean;
      autoDriveOcr?: boolean;
      onProgress?: (status: string) => void;
    } = {},
  ): Promise<{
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
    communeOnlyMatches: Array<{ rowNumber?: number; recipient: string; commune: string; reference?: string; shipment?: string }>;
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
  }> {
    const { config, online } = this.state;
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!options.cachedBase64 && (!bridgeUrl || !online || config.demo)) {
      return {
        ok: false,
        entriesAdded: 0,
        alreadyLoaded: 0,
        rowsDetected: 0,
        matchedRows: 0,
        filteredOutRows: 0,
        hasTargetCommuneInText: false,
        isLikelyScanned: false,
        pageTextSample: '',
        sampleUnmatched: [],
        communeOnlyMatches: [],
        warnings: [],
        syncedToSheets: false,
        missingManifestsBackend: false,
        message: !online
          ? 'Sin conexión a internet.'
          : 'Falta configurar GmailBridge.gs para descargar este PDF.',
      };
    }

    try {
      let base64 = options.cachedBase64;
      if (!base64) {
        options.onProgress?.(`Descargando ${item.filename}…`);
        const downloaded = await fetchGmailAttachment(
          { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
          {
            messageId: item.messageId,
            attachmentIndex: item.attachmentIndex,
            filename: item.filename,
          },
        );
        base64 = downloaded.base64;
      }

      const recipientFilter = options.ignoreTargetFilter ? '' : config.manifestFilterRecipient;
      const communeFilter = options.ignoreTargetFilter ? '' : config.manifestFilterCommune;
      const communeOnly = Boolean(options.communeOnly) && !options.ignoreTargetFilter;

      const bytes = decodeBase64ToBytes(base64);
      const { parseCorreosManifestPdf } = await import('../lib/manifestPdf');
      const parsed = await parseCorreosManifestPdf(bytes, {
        source: 'gmail',
        gmailMessageId: item.messageId,
        filename: item.filename,
        importedAt: Date.now(),
        recipientFilter,
        communeFilter,
        communeOnly,
      });

      let finalEntries = parsed.entries;
      let manifestNumber = parsed.meta.manifestNumber;
      let manifestDate = parsed.meta.manifestDate;
      let rowsDetected = parsed.rowsDetected;
      let matchedRows = parsed.matchedRows;
      let hasTargetCommuneInText = parsed.hasTargetCommuneInText;
      let isLikelyScanned = parsed.isLikelyScanned;
      let pageTextSample = parsed.pageTextSample;
      let communeOnlyMatches: Array<{ rowNumber?: number; recipient: string; commune: string; reference?: string; shipment?: string }> =
        [...parsed.communeOnlyMatches];
      const warnings = [...parsed.warnings];
      let usedDriveOcr = false;
      let needsDriveOcrSetup = false;
      let ocrMatchedLines: string[] = [];
      let ocrTableRowCount = 0;
      let ocrTableSource: 'html' | 'doc' | 'none' = 'none';
      let ocrMatchedRowCells: string[][] = [];
      let ocrCandidateTrackingNumbers: string[] = [];
      let ocrCandidateReferences: string[] = [];
      let decodedBarcodes: string[] = [];
      let unreadableTrackingCount = 0;

      if (
        options.autoDriveOcr !== false &&
        (parsed.isLikelyScanned || parsed.rowsDetected === 0)
      ) {
        if (!bridgeUrl || !online || config.demo) {
          warnings.push('Conecta GmailBridge.gs con internet para leer este PDF escaneado mediante OCR de Google Drive.');
        } else {
          try {
            options.onProgress?.(`Leyendo ${item.filename} con OCR de Google Drive…`);
            const driveRes = await runGmailDriveOcr(
              { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
              {
                messageId: item.messageId,
                attachmentIndex: item.attachmentIndex,
                filename: item.filename,
              },
            );
            const ocr = parseDriveOcrResponse(driveRes.ocrLines, {
              filename: item.filename,
              subject: driveRes.subject || item.subject,
              emailDateMs: driveRes.dateMs || item.dateMs,
              source: 'gmail',
              gmailMessageId: item.messageId,
              recipientFilter,
              communeFilter,
              communeOnly,
              ignoreTargetFilter: options.ignoreTargetFilter,
              tableRows: driveRes.ocrTableRows,
              tableSource: driveRes.ocrTableSource,
            });
            usedDriveOcr = true;
            isLikelyScanned = false;
            ocrMatchedLines = ocr.matchedLines;
            ocrTableRowCount = ocr.tableRowCount;
            ocrTableSource = ocr.tableSource;
            ocrMatchedRowCells = ocr.matchedRowCells;
            ocrCandidateTrackingNumbers = ocr.candidateTrackingNumbers;
            ocrCandidateReferences = ocr.candidateReferences;
            decodedBarcodes = ocr.decodedBarcodes;
            unreadableTrackingCount = ocr.unreadableTrackingCount;
            hasTargetCommuneInText = hasTargetCommuneInText || ocr.hasTargetCommune;
            if (!pageTextSample && ocr.ocrTextSample) pageTextSample = ocr.ocrTextSample;
            if (ocr.manifestNumber) manifestNumber = ocr.manifestNumber;
            if (ocr.manifestDate) manifestDate = ocr.manifestDate;
            if (ocr.entries.length > 0) {
              finalEntries = ocr.entries;
              matchedRows = Math.max(matchedRows, ocr.entries.length);
              rowsDetected = Math.max(
                rowsDetected,
                ocr.entries.length + ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount,
              );
            } else {
              rowsDetected = Math.max(
                rowsDetected,
                ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount,
              );
            }
            if (ocr.communeOnlyMatches.length > 0) {
              communeOnlyMatches = [...communeOnlyMatches, ...ocr.communeOnlyMatches].slice(0, 12);
            }
            if (ocr.unreadableTrackingCount > 0 && ocr.entries.length === 0) {
              warnings.push(
                `Drive OCR detectó ${ocr.unreadableTrackingCount} fila(s) con ${communeFilter || 'ANTOFAGASTA'}, pero no se distinguió el número de seguimiento.`,
              );
            }
          } catch (ocrErr) {
            const errMsg = getErrorMessage(ocrErr);
            if (/no soportada|unsupported|gmail_ocr|Drive API/i.test(errMsg)) {
              needsDriveOcrSetup = true;
              warnings.push(
                /Drive API/i.test(errMsg)
                  ? errMsg
                  : 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos/escaneos.',
              );
            } else {
              warnings.push(`OCR Google Drive: ${errMsg}`);
            }
          }
        }
      }

      const entriesAdded = await this.importManifestEntries(finalEntries);
      const alreadyLoaded = Math.max(0, finalEntries.length - entriesAdded);

      let syncedToSheets = false;
      let missingManifestsBackend = false;
      if (entriesAdded > 0 && !this.syncing && config.apiUrl && !config.demo && online) {
        try {
          const flushRes = await this.flushOutbox(true);
          missingManifestsBackend = flushRes.missingManifestsBackend;
          syncedToSheets = flushRes.pendingManifests === 0;
        } catch (flushErr) {
          warnings.push(`Sheets: ${getErrorMessage(flushErr)}`);
        }
      }

      return {
        ok: true,
        base64,
        manifestNumber,
        manifestDate,
        entriesAdded,
        alreadyLoaded,
        rowsDetected,
        matchedRows,
        filteredOutRows: parsed.filteredOutRows,
        hasTargetCommuneInText,
        isLikelyScanned,
        pageTextSample,
        sampleUnmatched: parsed.sampleUnmatched,
        communeOnlyMatches,
        warnings,
        syncedToSheets,
        missingManifestsBackend,
        usedDriveOcr,
        needsDriveOcrSetup,
        ocrMatchedLines,
        ocrTableRowCount,
        ocrTableSource,
        ocrMatchedRowCells,
        ocrCandidateTrackingNumbers,
        ocrCandidateReferences,
        importedShipments: finalEntries.map((entry) => ({
          shipment: entry.shipment,
          ...(entry.reference ? { reference: entry.reference } : {}),
          expectedPackages: Math.max(1, entry.expectedPackages || 1),
        })),
        decodedBarcodes,
        unreadableTrackingCount,
      };
    } catch (error) {
      return {
        ok: false,
        entriesAdded: 0,
        alreadyLoaded: 0,
        rowsDetected: 0,
        matchedRows: 0,
        filteredOutRows: 0,
        hasTargetCommuneInText: false,
        isLikelyScanned: false,
        pageTextSample: '',
        sampleUnmatched: [],
        communeOnlyMatches: [],
        warnings: [],
        syncedToSheets: false,
        missingManifestsBackend: false,
        message: getErrorMessage(error),
      };
    }
  }

  async syncManifestsNow(): Promise<{
    ok: boolean;
    syncedToSheets: boolean;
    missingManifestsBackend: boolean;
    pendingManifests: number;
    message?: string;
  }> {
    const { config, online } = this.state;
    const countPending = async () =>
      (await dbGetAll<OutboxItem>('outbox')).filter((item) => item.kind === 'manifest').length;

    if (config.demo || !config.apiUrl || !online) {
      const pendingManifests = await countPending();
      return {
        ok: false,
        syncedToSheets: false,
        missingManifestsBackend: false,
        pendingManifests,
        message: config.demo
          ? 'Modo demo activo.'
          : !config.apiUrl
            ? 'Sin URL de Google Sheets.'
            : 'Sin conexión a internet.',
      };
    }

    try {
      const flushRes = await this.flushOutbox(true);
      await this.pullRemote(this.state.manifests.length === 0);
      const pendingManifests = await countPending();
      return {
        ok: true,
        syncedToSheets: pendingManifests === 0,
        missingManifestsBackend: flushRes.missingManifestsBackend,
        pendingManifests,
      };
    } catch (error) {
      return {
        ok: false,
        syncedToSheets: false,
        missingManifestsBackend: false,
        pendingManifests: await countPending(),
        message: getErrorMessage(error),
      };
    }
  }

  async syncOrderDispatchesFromGmail(options: {
    days?: number;
    includeMatched?: boolean;
    targetOrders?: string[];
    targetContainers?: string[];
    onProgress?: (status: string) => void;
  } = {}): Promise<{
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
  }> {
    const empty = {
      ok: false,
      ordersChecked: 0,
      pendingOrders: 0,
      emailsFound: 0,
      matchedOrders: 0,
      entriesAdded: 0,
      invoices: [] as Array<{ orderNumber: string; invoices: string[] }>,
      warnings: [] as string[],
      syncedToSheets: false,
      missingManifestsBackend: false,
    };
    const { config, online } = this.state;
    if (!config.gmailManifestsEnabled) {
      return { ...empty, message: 'La lectura de Gmail está desactivada en este equipo.' };
    }
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!bridgeUrl) {
      return {
        ...empty,
        message:
          'Falta configurar la URL de GmailBridge.gs en Ajustes → Configuración avanzada y administrador.',
      };
    }
    if (config.demo || !online) {
      return {
        ...empty,
        message: config.demo ? 'Sal del modo demo para consultar Gmail.' : 'Sin conexión a internet.',
      };
    }

    const activeOrders = new Set<string>();
    const activeContainers = new Set<string>();
    const addNormalizedOrder = (raw?: string) => {
      if (!raw) return;
      const clean = raw.replace(/\D+/g, '').trim();
      if (clean.length >= 4) activeOrders.add(clean);
    };
    const addNormalizedContainer = (raw?: string) => {
      if (!raw) return;
      const clean = raw.replace(/\D+/g, '').trim();
      if (clean.length >= 18) {
        activeContainers.add(clean);
        if (clean.startsWith('00') && clean.length === 20) {
          activeContainers.add(clean.slice(2));
        } else if (clean.length === 18) {
          activeContainers.add(`00${clean}`);
        }
      }
    };

    const isTargeted =
      (options.targetOrders?.length ?? 0) > 0 || (options.targetContainers?.length ?? 0) > 0;
    if (isTargeted) {
      for (const order of options.targetOrders ?? []) addNormalizedOrder(order);
      for (const container of options.targetContainers ?? []) addNormalizedContainer(container);
    } else {
      for (const pkg of this.state.packages) {
        if (pkg.deletedAt) continue;
        const parts = resolvePackageParts(pkg);
        addNormalizedOrder(parts.orderNumber);
        addNormalizedContainer(parts.containerCode);
      }
    }

    const allOrders = [...activeOrders];
    const existingDispatchByOrder = buildDispatchByOrderMap(this.state.manifests);
    const existingDispatchByContainer = buildDispatchByContainerMap(this.state.manifests);
    const pendingOrders = options.includeMatched
      ? allOrders
      : allOrders.filter((orderNum) => {
          const existing = existingDispatchByOrder.get(orderNum);
          return !existing || !existing.reference;
        });
    const pendingContainers = options.includeMatched
      ? [...activeContainers]
      : [...activeContainers].filter((container) => {
          const existing = existingDispatchByContainer.get(container);
          return !existing || !existing.reference;
        });

    if (allOrders.length === 0 && activeContainers.size === 0) {
      return {
        ...empty,
        ok: true,
        message: isTargeted
          ? 'Este envío aún no tiene Orden ni Contenedor SSCC vinculado.'
          : 'Aún no hay bultos pistoleados con número de Orden o Contenedor SSCC.',
      };
    }

    if (pendingOrders.length === 0 && pendingContainers.length === 0 && !options.includeMatched) {
      return {
        ...empty,
        ok: true,
        ordersChecked: allOrders.length,
        pendingOrders: 0,
        message:
          allOrders.length > 0
            ? `Las ${allOrders.length} orden(es) pistoleadas ya tienen factura vinculada.`
            : 'Los contenedores SSCC pistoleados ya tienen factura vinculada.',
      };
    }

    const lookbackDays = options.days ?? 90;
    const queries: string[] = [];
    if (pendingOrders.length > 0) {
      const chunkSize = 12;
      for (let i = 0; i < pendingOrders.length; i += chunkSize) {
        queries.push(
          buildGmailDispatchQuery(pendingOrders.slice(i, i + chunkSize), DEFAULT_KNOP_DISPATCH_SENDER),
        );
      }
    } else {
      queries.push(buildGmailDispatchQuery(undefined, DEFAULT_KNOP_DISPATCH_SENDER));
    }

    const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };
    const matchedEntries: ManifestShipment[] = [];
    const invoiceSummary: Array<{ orderNumber: string; invoices: string[] }> = [];
    const seenOrders = new Set<string>();
    const warnings: string[] = [];
    let emailsFound = 0;

    let cachedDispatchIds = options.includeMatched
      ? []
      : await metaGet<string[]>('gmailProcessedDispatchIds', []);
    if (!Array.isArray(cachedDispatchIds)) cachedDispatchIds = [];
    const importedManifestMessageIds = options.includeMatched
      ? []
      : this.state.manifests
          .filter((item) => !item.deletedAt && item.gmailMessageId)
          .map((item) => item.gmailMessageId as string);
    const newlyProcessedDispatchIds = new Set<string>();
    const failedDispatchIds = new Set<string>();

    try {
      for (let qIdx = 0; qIdx < queries.length; qIdx += 1) {
        const q = queries[qIdx];
        const excludeSet = new Set<string>([
          ...cachedDispatchIds,
          ...importedManifestMessageIds,
        ]);
        for (let batchIdx = 0; batchIdx < 6; batchIdx += 1) {
          options.onProgress?.(
            `Buscando avisos de despacho en ${DEFAULT_KNOP_DISPATCH_SENDER} (${qIdx + 1}/${queries.length})…`,
          );
          const batch = await fetchGmailManifests(connection, {
            q,
            days: lookbackDays,
            limit: 5,
            includeProcessed: false,
            excludeMessageIds: [...excludeSet],
          });
          if (batch.attachments.length === 0) break;
          emailsFound += batch.attachments.length;

          for (const att of batch.attachments) {
            if (att.messageId) {
              excludeSet.add(att.messageId);
              newlyProcessedDispatchIds.add(att.messageId);
            }
            try {
              options.onProgress?.(`Leyendo aviso ${att.filename}…`);
              const bytes = decodeBase64ToBytes(att.base64);
              const { parseKnopDispatchPdf } = await import('../lib/knopDispatchPdf');
              const parsed = await parseKnopDispatchPdf(bytes, { subject: att.subject });
              if (!parsed.isDispatchPdf || !parsed.orderNumber) continue;

              const matchesOrder = activeOrders.has(parsed.orderNumber);
              const matchesContainer = parsed.containerCodes.some((code) =>
                activeContainers.has(code),
              );
              if (!matchesOrder && !matchesContainer) continue;

              const entry = buildDispatchManifestEntry(parsed, {
                source: 'gmail',
                gmailMessageId: att.messageId,
                importedAt: Date.now(),
              });
              if (entry && !seenOrders.has(parsed.orderNumber)) {
                seenOrders.add(parsed.orderNumber);
                matchedEntries.push(entry);
                invoiceSummary.push({
                  orderNumber: parsed.orderNumber,
                  invoices: parsed.invoices,
                });
              }
            } catch (err) {
              if (att.messageId) failedDispatchIds.add(att.messageId);
              warnings.push(`${att.filename}: ${getErrorMessage(err)}`);
            }
          }

          if (!batch.hasMore) break;
        }
      }

      if (!options.includeMatched && newlyProcessedDispatchIds.size > 0) {
        const cleanIds = [...newlyProcessedDispatchIds].filter((id) => !failedDispatchIds.has(id));
        if (cleanIds.length > 0) {
          const mergedIds = [...new Set([...cachedDispatchIds, ...cleanIds])].slice(-300);
          await metaSet('gmailProcessedDispatchIds', mergedIds);
        }
      }

      const entriesAdded = await this.importManifestEntries(matchedEntries);
      let syncedToSheets = false;
      let missingManifestsBackend = false;
      if (entriesAdded > 0 && !this.syncing && config.apiUrl) {
        try {
          const flushRes = await this.flushOutbox(true);
          missingManifestsBackend = flushRes.missingManifestsBackend;
          syncedToSheets = flushRes.pendingManifests === 0;
        } catch (flushErr) {
          warnings.push(`Sheets: ${getErrorMessage(flushErr)}`);
        }
      }

      return {
        ok: true,
        ordersChecked: allOrders.length,
        pendingOrders: pendingOrders.length,
        emailsFound,
        matchedOrders: matchedEntries.length,
        entriesAdded,
        invoices: invoiceSummary,
        warnings,
        syncedToSheets,
        missingManifestsBackend,
      };
    } catch (error) {
      return {
        ...empty,
        ordersChecked: allOrders.length,
        pendingOrders: pendingOrders.length,
        emailsFound,
        warnings,
        message: getErrorMessage(error),
      };
    }
  }

  setPendingTransferCode(code: string | null): void {
    this.set({ pendingTransferCode: code });
  }

  async savePreloadedTransfers(
    incoming: ParsedStockTransfer[],
    matchedTokens: string[] = [],
  ): Promise<number> {
    if (incoming.length === 0) return 0;
    const prevCount = Object.keys(this.state.preloadedTransfers).length;
    const merged = mergePreloadedTransfers(this.state.preloadedTransfers, incoming, {
      matchedTokens,
    });
    await metaSet('preloadedStockTransfers', merged);
    this.set({ preloadedTransfers: merged });
    const nextCount = Object.keys(merged).length;
    return Math.max(0, nextCount - prevCount);
  }

  private clearAutoPipelineTimer(): void {
    if (this.autoPipelineTimer !== null) {
      window.clearTimeout(this.autoPipelineTimer);
      this.autoPipelineTimer = null;
    }
  }

  private setAutoPipelineStatus(
    patch: Omit<AutoPipelineStatus, 'updatedAt'> & { updatedAt?: number },
  ): void {
    this.set({
      autoPipelineStatus: {
        ...patch,
        updatedAt: patch.updatedAt ?? Date.now(),
      },
    });
  }

  /**
   * Agenda el flujo automático en segundo plano (manifiestos → facturas → precarga de guías)
   * con debounce para que el pistoleo rápido en ráfaga sea instantáneo y se procese en un solo lote.
   */
  schedulePackageAutoPipeline(_reason = 'scan'): void {
    const { config, online } = this.state;
    if (config.autoPipelineOnScan === false) return;
    if (!config.gmailManifestsEnabled || !(config.gmailBridgeUrl ?? '').trim()) return;
    if (config.demo || !online) return;

    if (this.autoPipelineRunning) {
      this.autoPipelineDirty = true;
      return;
    }

    this.clearAutoPipelineTimer();
    this.setAutoPipelineStatus({
      phase: 'waiting',
      message: 'En espera para cruzar manifiestos, facturas y guías…',
      manifestsAdded: 0,
      dispatchesAdded: 0,
      guidesPreloaded: 0,
      needsBridgeUpgrade: this.bridgeMissingMessagesAction || undefined,
    });
    this.autoPipelineTimer = window.setTimeout(() => {
      this.autoPipelineTimer = null;
      void this.runPackageAutoPipeline();
    }, 3500);
  }

  async runPackageAutoPipeline(options: { force?: boolean } = {}): Promise<void> {
    const { config, online } = this.state;
    if (!options.force && config.autoPipelineOnScan === false) return;
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!config.gmailManifestsEnabled || !bridgeUrl || config.demo || !online) return;

    if (this.autoPipelineRunning) {
      this.autoPipelineDirty = true;
      return;
    }

    this.clearAutoPipelineTimer();
    this.autoPipelineRunning = true;
    this.autoPipelineDirty = false;

    let manifestsAdded = 0;
    let dispatchesAdded = 0;
    let guidesPreloaded = 0;
    let needsBridgeUpgrade = this.bridgeMissingMessagesAction;
    const errors: string[] = [];

    try {
      // 1) Manifiestos de CorreosChile nuevos o no procesados
      const manifestMap = buildManifestByShipmentMap(this.state.manifests);
      const hasUnmatchedShipment = this.state.packages.some((pkg) => {
        if (pkg.deletedAt) return false;
        const parts = resolvePackageParts(pkg);
        return Boolean(parts.shipment && !manifestMap.has(parts.shipment));
      });
      const lastStoredManifestCheck = await metaGet<number>('gmailManifestCheckedAt', 0);
      const lastManifestPoll = Math.max(this.lastManifestAutoPollAt, lastStoredManifestCheck);
      const manifestCooldownMs = hasUnmatchedShipment ? 60_000 : 5 * 60_000;

      if (options.force || Date.now() - lastManifestPoll >= manifestCooldownMs) {
        this.lastManifestAutoPollAt = Date.now();
        this.setAutoPipelineStatus({
          phase: 'manifests',
          message: 'Descargando y analizando manifiestos nuevos…',
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
        const manifestRes = await this.syncManifestsFromGmail({
          silent: true,
          onProgress: (status) => {
            this.setAutoPipelineStatus({
              phase: 'manifests',
              message: status,
              manifestsAdded,
              dispatchesAdded,
              guidesPreloaded,
              needsBridgeUpgrade: needsBridgeUpgrade || undefined,
            });
          },
        });
        if (manifestRes.ok) {
          manifestsAdded = manifestRes.entries;
        } else if (manifestRes.message) {
          errors.push(manifestRes.message);
        }
      }

      // 2) Avisos de despacho / facturas Knop (aclientes@knop.cl)
      const dispatchByOrder = buildDispatchByOrderMap(this.state.manifests);
      const dispatchByContainer = buildDispatchByContainerMap(this.state.manifests);
      const hasPendingDispatch = this.state.packages.some((pkg) => {
        if (pkg.deletedAt) return false;
        const parts = resolvePackageParts(pkg);
        if (!parts.orderNumber && !parts.containerCode) return false;
        const existing = findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer);
        return !existing || !existing.reference;
      });

      if (options.force || hasPendingDispatch) {
        this.setAutoPipelineStatus({
          phase: 'dispatches',
          message: 'Buscando facturas y avisos de despacho…',
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
        const dispatchRes = await this.syncOrderDispatchesFromGmail({
          onProgress: (status) => {
            this.setAutoPipelineStatus({
              phase: 'dispatches',
              message: status,
              manifestsAdded,
              dispatchesAdded,
              guidesPreloaded,
              needsBridgeUpgrade: needsBridgeUpgrade || undefined,
            });
          },
        });
        if (dispatchRes.ok) {
          dispatchesAdded = dispatchRes.entriesAdded;
        } else if (dispatchRes.message) {
          errors.push(dispatchRes.message);
        }
      }

      // 3) Precarga automática de guías de Transferencia de Stock para referencias cruzadas
      if (!this.bridgeMissingMessagesAction || options.force) {
        const storedChecked = await metaGet<Record<string, number>>('checkedTransferTokens', {});
        const checkedTokens: Record<string, number> = { ...(storedChecked ?? {}) };
        const knownSessionTokens: string[] = [];
        for (const meta of Object.values(this.state.sessionTransferMeta)) {
          if (meta.guideNumber) knownSessionTokens.push(...extractReferenceSearchTokens(meta.guideNumber));
          if (meta.baseDocument) knownSessionTokens.push(...extractReferenceSearchTokens(meta.baseDocument));
          if (meta.reference) knownSessionTokens.push(...extractReferenceSearchTokens(meta.reference));
        }
        const pendingTokens = collectPendingTransferTokens(
          this.state.packages,
          this.state.manifests,
          this.state.preloadedTransfers,
          checkedTokens,
          {
            maxTokens: 6,
            missingCooldownMs: 10 * 60_000,
            force: options.force,
            knownTokens: knownSessionTokens,
          },
        );

        if (pendingTokens.length > 0) {
          const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };
          let checkedDirty = false;
          for (let i = 0; i < pendingTokens.length; i += 1) {
            const token = pendingTokens[i];
            const q = buildTransferGmailQuery([token]);
            if (!q) continue;
            this.setAutoPipelineStatus({
              phase: 'guides',
              message: `Precargando guía ${token} (${i + 1}/${pendingTokens.length})…`,
              manifestsAdded,
              dispatchesAdded,
              guidesPreloaded,
              needsBridgeUpgrade: needsBridgeUpgrade || undefined,
            });
            try {
              const res = await searchGmailMessages(connection, { q, days: 90, limit: 6 });
              const parsed = res.items
                .map((item) => parseStockTransferMessage(item))
                .filter((item): item is ParsedStockTransfer => item !== null);
              if (parsed.length > 0) {
                const added = await this.savePreloadedTransfers(parsed, [token]);
                guidesPreloaded += added > 0 ? added : parsed.length;
              }
              checkedTokens[token] = Date.now();
              checkedDirty = true;
              this.bridgeMissingMessagesAction = false;
              needsBridgeUpgrade = false;
            } catch (err) {
              const msg = getErrorMessage(err);
              if (/no soportada|unsupported|gmail_messages/i.test(msg)) {
                this.bridgeMissingMessagesAction = true;
                needsBridgeUpgrade = true;
                break;
              }
              errors.push(`${token}: ${msg}`);
            }
          }

          if (checkedDirty) {
            const trimmed = Object.entries(checkedTokens)
              .sort(([, a], [, b]) => b - a)
              .slice(0, 200);
            await metaSet('checkedTransferTokens', Object.fromEntries(trimmed));
          }
        }
      }

      const summaryParts: string[] = [];
      if (manifestsAdded > 0) {
        summaryParts.push(`${manifestsAdded} manifiesto${manifestsAdded === 1 ? '' : 's'}`);
      }
      if (dispatchesAdded > 0) {
        summaryParts.push(`${dispatchesAdded} factura${dispatchesAdded === 1 ? '' : 's'}`);
      }
      if (guidesPreloaded > 0) {
        summaryParts.push(`${guidesPreloaded} guía${guidesPreloaded === 1 ? '' : 's'} precargada${guidesPreloaded === 1 ? '' : 's'}`);
      }

      if (errors.length > 0 && summaryParts.length === 0) {
        this.setAutoPipelineStatus({
          phase: 'error',
          message: errors[0],
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
      } else {
        this.setAutoPipelineStatus({
          phase: 'done',
          message:
            summaryParts.length > 0
              ? `Actualizado: ${summaryParts.join(' · ')}`
              : needsBridgeUpgrade
                ? 'Actualiza GmailBridge.gs (v1.3.0) para precargar guías.'
                : 'Cruce automático al día.',
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
      }
    } finally {
      this.autoPipelineRunning = false;
      if (this.autoPipelineDirty && this.state.config.autoPipelineOnScan !== false && this.state.online) {
        this.autoPipelineDirty = false;
        window.setTimeout(() => void this.runPackageAutoPipeline(), 1200);
      }
    }
  }

  async updateSession(
    sessionId: string,
    patch: Partial<Pick<CountSession, 'name' | 'location' | 'notes' | 'mode' | 'status'>>,
  ): Promise<CountSession | null> {
    const session = this.state.sessions.find((item) => item.id === sessionId);
    if (!session) return null;
    if (patch.status !== undefined && !canCloseSession(this.state.config.role)) {
      throw new Error('El rol Operador no puede cerrar ni reabrir conteos.');
    }
    const now = Date.now();
    const next: CountSession = {
      ...session,
      ...patch,
      updatedAt: now,
    };
    if (patch.status === 'closed' && session.status !== 'closed') next.closedAt = now;
    if (patch.status === 'open') delete next.closedAt;
    await this.persistSession(next);
    return next;
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!canDeleteSession(this.state.config.role)) {
      throw new Error('Solo un administrador puede eliminar sesiones.');
    }
    const session = this.state.sessions.find((item) => item.id === sessionId);
    if (!session) return;
    const now = Date.now();
    await this.persistSession({ ...session, deletedAt: now, updatedAt: now });
  }

  async joinByCode(rawCode: string): Promise<CountSession | null> {
    const code = normalizeJoinCode(rawCode);
    if (!code) return null;
    const local = this.state.sessions.find(
      (session) => session.code === code && !session.deletedAt,
    );
    if (local) return local;
    if (!this.state.config.apiUrl || this.state.config.demo) return null;
    try {
      await this.syncNow('join');
      const afterSync = this.state.sessions.find(
        (session) => session.code === code && !session.deletedAt,
      );
      if (afterSync) return afterSync;
      const remote = await fetchSessionByCode(
        { url: this.state.config.apiUrl, token: this.state.config.token },
        code,
      );
      if (!remote || remote.deletedAt) return null;
      await dbPut('sessions', remote);
      this.set({ sessions: [...this.state.sessions.filter((s) => s.id !== remote.id), remote] });
      return remote;
    } catch (error) {
      toast.error('No se pudo unir a la sesión', getErrorMessage(error));
      return null;
    }
  }

  private backoffMs(attempts: number): number {
    return Math.min(15 * 60_000, 2_000 * 2 ** Math.min(attempts, 6));
  }

  private async flushOutbox(force = false): Promise<{
    missingManifestsBackend: boolean;
    pendingManifests: number;
  }> {
    const { config, online } = this.state;
    const countPendingManifests = (items: OutboxItem[]) =>
      items.filter((item) => item.kind === 'manifest').length;

    if (!config.apiUrl || config.demo || !online) {
      const allNow = await dbGetAll<OutboxItem>('outbox');
      return {
        missingManifestsBackend: false,
        pendingManifests: countPendingManifests(allNow),
      };
    }

    let missingManifestsBackend = false;
    let pendingSendersSync = await metaGet<boolean>('pendingManifestSendersSync', false);
    const localSenders = parseManifestSenders(
      config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );

    for (let batchIdx = 0; batchIdx < 10; batchIdx += 1) {
      const all = await dbGetAll<OutboxItem>('outbox');
      const now = Date.now();
      const eligible = sortByCreated(all)
        .filter((item) => force || item.nextAttemptAt <= now)
        .slice(0, 200);
      if (eligible.length === 0) {
        if (pendingSendersSync && localSenders.length > 0) {
          await pushChanges(
            { url: config.apiUrl, token: config.token },
            {
              sessions: [],
              counts: [],
              movements: [],
              manifestSenders: localSenders,
            },
          );
          await metaSet('pendingManifestSendersSync', false);
          pendingSendersSync = false;
        }
        return {
          missingManifestsBackend,
          pendingManifests: countPendingManifests(all),
        };
      }

      const packageItems = eligible
        .filter((item) => item.kind === 'package')
        .map((item) => item.payload as PackageScan);
      const manifestItems = eligible
        .filter((item) => item.kind === 'manifest')
        .map((item) => item.payload as ManifestShipment);
      const payload: PushPayload = {
        sessions: eligible
          .filter((item) => item.kind === 'session')
          .map((item) => item.payload as CountSession),
        counts: eligible
          .filter((item) => item.kind === 'count')
          .map((item) => item.payload as CountEvent),
        movements: eligible
          .filter((item) => item.kind === 'movement')
          .map((item) => item.payload as StockMovement),
        ...(packageItems.length > 0 ? { packages: packageItems } : {}),
        ...(manifestItems.length > 0 ? { manifests: manifestItems } : {}),
        ...(pendingSendersSync && localSenders.length > 0 ? { manifestSenders: localSenders } : {}),
      };
      const result = await pushChanges(
        { url: config.apiUrl, token: config.token },
        payload,
      );
      if (pendingSendersSync) {
        await metaSet('pendingManifestSendersSync', false);
        pendingSendersSync = false;
      }
      const ackedSessions = new Set(result.acked.sessions);
      const ackedCounts = new Set(result.acked.counts);
      const ackedMovements = new Set(result.acked.movements);
      const ackedPackages = new Set(result.acked.packages);
      const ackedManifests = new Set(result.acked.manifests);
      const anyAck =
        result.acked.sessions.length +
          result.acked.counts.length +
          result.acked.movements.length +
          result.acked.packages.length +
          result.acked.manifests.length >
        0;
      const failures: OutboxItem[] = [];
      const removeIds: string[] = [];
      let missingPackagesBackend = false;
      for (const item of eligible) {
        let acked = true;
        if (item.kind === 'package') {
          acked = result.hasPackagesAck && ackedPackages.has(item.refId);
          if (!result.hasPackagesAck) missingPackagesBackend = true;
        } else if (item.kind === 'manifest') {
          acked = result.hasManifestsAck && ackedManifests.has(item.refId);
          if (!result.hasManifestsAck) missingManifestsBackend = true;
        } else if (anyAck) {
          acked =
            item.kind === 'session'
              ? ackedSessions.has(item.refId)
              : item.kind === 'count'
                ? ackedCounts.has(item.refId)
                : ackedMovements.has(item.refId);
        }
        if (acked) {
          removeIds.push(item.id);
        } else {
          failures.push(item);
        }
      }
      if (missingPackagesBackend && !this.warnedMissingPackagesBackend) {
        this.warnedMissingPackagesBackend = true;
        toast.warning(
          'Actualiza Code.gs en Google Sheets',
          'Tus bultos quedaron guardados en el equipo, pero el script remoto aún no tiene la hoja CONTEO_BULTOS.',
        );
      }
      if (missingManifestsBackend && !this.warnedMissingManifestsBackend) {
        this.warnedMissingManifestsBackend = true;
        toast.warning(
          'Actualiza Code.gs en Google Sheets',
          'Los manifiestos quedaron guardados en este equipo, pero Code.gs aún no tiene CONTEO_MANIFIESTOS (v1.6.1).',
        );
      }
      if (removeIds.length) await dbDeleteMany('outbox', removeIds);
      if (failures.length) {
        await dbPutMany(
          'outbox',
          failures.map((item) => ({
            ...item,
            attempts: item.attempts + 1,
            nextAttemptAt: Date.now() + this.backoffMs(item.attempts + 1),
            lastError:
              item.kind === 'package' && !result.hasPackagesAck
                ? 'Actualiza Code.gs para sincronizar bultos.'
                : item.kind === 'manifest' && !result.hasManifestsAck
                  ? 'Actualiza Code.gs a v1.6.1 para sincronizar manifiestos.'
                  : 'El servidor no confirmó este registro.',
          })),
        );
      }
      const remaining = await dbGetAll<OutboxItem>('outbox');
      this.set({ outboxCount: remaining.length });
      if (failures.length > 0 || eligible.length < 200) {
        return {
          missingManifestsBackend,
          pendingManifests: countPendingManifests(remaining),
        };
      }
    }

    const finalOutbox = await dbGetAll<OutboxItem>('outbox');
    return {
      missingManifestsBackend,
      pendingManifests: countPendingManifests(finalOutbox),
    };
  }

  private async pullRemote(forceFull = false): Promise<void> {
    const { config, remoteRev } = this.state;
    const sinceRev = forceFull ? 0 : remoteRev;
    const remote = await pullChanges(
      { url: config.apiUrl, token: config.token },
      sinceRev,
    );
    if (!forceFull && remoteRev > 0 && remote.rev < remoteRev) {
      await this.pullRemote(true);
      return;
    }

    const localSessions = new Map(this.state.sessions.map((session) => [session.id, session]));
    const outboxToDelete: string[] = [];
    let changed = false;

    for (const session of remote.sessions) {
      const local = localSessions.get(session.id);
      if (!local) {
        localSessions.set(session.id, session);
        changed = true;
        continue;
      }
      if (session.updatedAt >= local.updatedAt) {
        localSessions.set(session.id, session);
        outboxToDelete.push(`session:${session.id}`);
        changed = true;
      }
    }

    const localEventIds = new Set(this.state.events.map((event) => event.id));
    const newEvents = remote.events.filter((event) => !localEventIds.has(event.id));
    for (const event of newEvents) outboxToDelete.push(`count:${event.id}`);

    const localMovementIds = new Set(this.state.movements.map((movement) => movement.id));
    const newMovements = remote.movements.filter(
      (movement) => !localMovementIds.has(movement.id),
    );
    for (const movement of newMovements) outboxToDelete.push(`movement:${movement.id}`);

    const localPackages = new Map(this.state.packages.map((pkg) => [pkg.id, pkg]));
    const updatedPackages: PackageScan[] = [];
    for (const pkg of remote.packages) {
      const local = localPackages.get(pkg.id);
      if (!local) {
        localPackages.set(pkg.id, pkg);
        updatedPackages.push(pkg);
        outboxToDelete.push(`package:${pkg.id}`);
        continue;
      }
      const remoteDeleted = (pkg.deletedAt ?? 0) > (local.deletedAt ?? 0);
      const remoteNewerRev =
        (pkg.rev ?? 0) > (local.rev ?? 0) &&
        (pkg.containerCode !== local.containerCode ||
          pkg.orderNumber !== local.orderNumber ||
          pkg.barcode !== local.barcode ||
          pkg.shipment !== local.shipment);
      const remoteFilledFields =
        (!local.containerCode && Boolean(pkg.containerCode)) ||
        (!local.orderNumber && Boolean(pkg.orderNumber)) ||
        (!local.shipment && Boolean(pkg.shipment));
      if (remoteDeleted || remoteNewerRev || remoteFilledFields) {
        localPackages.set(pkg.id, pkg);
        updatedPackages.push(pkg);
        outboxToDelete.push(`package:${pkg.id}`);
      }
    }

    const localManifests = new Map(this.state.manifests.map((item) => [item.id, item]));
    const updatedManifests: ManifestShipment[] = [];
    for (const mf of remote.manifests) {
      const local = localManifests.get(mf.id);
      if (!local) {
        localManifests.set(mf.id, mf);
        updatedManifests.push(mf);
        outboxToDelete.push(`manifest:${mf.id}`);
        continue;
      }
      const remoteDeleted = (mf.deletedAt ?? 0) > (local.deletedAt ?? 0);
      const remoteUndeleted = Boolean(local.deletedAt) && !mf.deletedAt && (mf.rev ?? 0) > (local.rev ?? 0);
      const remoteNewer =
        (mf.rev ?? 0) > (local.rev ?? 0) &&
        (mf.expectedPackages !== local.expectedPackages ||
          mf.recipient !== local.recipient ||
          mf.reference !== local.reference);
      if (remoteDeleted || remoteUndeleted || remoteNewer) {
        localManifests.set(mf.id, mf);
        updatedManifests.push(mf);
        outboxToDelete.push(`manifest:${mf.id}`);
      }
    }

    if (remote.sessions.length) await dbPutMany('sessions', [...localSessions.values()]);
    if (newEvents.length) await dbPutMany('events', newEvents);
    if (newMovements.length) await dbPutMany('movements', newMovements);
    if (updatedPackages.length) await dbPutMany('packages', updatedPackages);
    if (updatedManifests.length) await dbPutMany('manifests', updatedManifests);
    if (outboxToDelete.length) await dbDeleteMany('outbox', outboxToDelete);

    if (remote.manifestSenders?.length) {
      const pendingSendersSync = await metaGet<boolean>('pendingManifestSendersSync', false);
      if (!pendingSendersSync) {
        const remoteSenders = parseManifestSenders(remote.manifestSenders);
        const localSenders = parseManifestSenders(
          this.state.config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
        );
        if (
          remoteSenders.length > 0 &&
          JSON.stringify(remoteSenders) !== JSON.stringify(localSenders)
        ) {
          this.updateConfig({
            manifestEmailSenders: remoteSenders,
            gmailManifestQuery: buildGmailManifestQuery(remoteSenders),
          });
        }
      }
    }

    const nextRev = Math.max(remote.rev, remoteRev);
    await metaSet('remoteRev', nextRev);

    if (
      changed ||
      newEvents.length ||
      newMovements.length ||
      updatedPackages.length ||
      updatedManifests.length ||
      outboxToDelete.length
    ) {
      const outboxCount = await dbCount('outbox');
      this.set({
        sessions: [...localSessions.values()],
        events:
          newEvents.length > 0
            ? sortByCreated([...this.state.events, ...newEvents])
            : this.state.events,
        movements:
          newMovements.length > 0 ? [...this.state.movements, ...newMovements] : this.state.movements,
        packages:
          updatedPackages.length > 0
            ? sortByCreated([...localPackages.values()])
            : this.state.packages,
        manifests:
          updatedManifests.length > 0 ? [...localManifests.values()] : this.state.manifests,
        remoteRev: nextRev,
        outboxCount,
      });
    } else {
      this.set({ remoteRev: nextRev });
    }
  }

  async syncNow(
    trigger: 'manual' | 'auto' | 'init' | 'online' | 'visibility' | 'join' | 'setup' = 'auto',
  ): Promise<{ ok: boolean; message?: string }> {
    const { config, online } = this.state;
    if (config.demo) {
      this.set({ phase: 'demo' });
      if (trigger === 'manual') toast.info('Modo demo', 'Conecta Google Sheets para sincronizar.');
      return { ok: true };
    }
    if (!config.apiUrl) {
      if (trigger === 'manual') toast.error('Sin conexión configurada', 'Agrega la URL de Apps Script.');
      return { ok: false, message: 'Sin URL de Apps Script' };
    }
    if (!online) {
      this.set({ phase: 'offline' });
      if (trigger === 'manual') toast.error('Sin conexión a internet', 'Los datos quedan en cola local.');
      return { ok: false, message: 'Offline' };
    }
    if (this.syncing) return { ok: false, message: 'Sincronización en curso' };
    this.clearQuickPackageSync();
    this.syncing = true;
    this.set({ phase: 'syncing', syncError: null });
    try {
      // En un equipo nuevo, trae el catálogo publicado por el PC antes de
      // intentar comenzar a contar. Así no hace falta repetir la importación.
      if (this.state.products.length === 0 || !this.state.catalogAt) {
        const info = await this.syncCatalog();
        if (info.total === 0 && info.sheet !== 'CONTEOPRO_CATALOGO') {
          try {
            const cloudRemote = await fetchCatalogMeta(
              { url: config.apiUrl, token: config.token },
              'CONTEOPRO_CATALOGO',
            );
            if (cloudRemote.sheet === 'CONTEOPRO_CATALOGO' && cloudRemote.total > 0) {
              await this.syncCatalog('CONTEOPRO_CATALOGO');
            }
          } catch {
            // La pestaña CONTEOPRO_CATALOGO puede no existir aún.
          }
        }
      } else if (this.state.catalogInfo) {
        const checkedAt = await metaGet<number>('catalogCheckedAt', 0);
        const shouldCheckNow = trigger !== 'auto' || Date.now() - checkedAt > 5 * 60_000;
        if (shouldCheckNow) {
          await metaSet('catalogCheckedAt', Date.now());
          try {
            const activeSheet =
              config.catalogSheet || this.state.catalogInfo.sheet || 'CONTEOPRO_CATALOGO';
            const remote = await fetchCatalogMeta(
              { url: config.apiUrl, token: config.token },
              activeSheet,
            );
            if (
              remote.version &&
              (remote.version !== this.state.catalogInfo.version ||
                remote.sheet !== this.state.catalogInfo.sheet)
            ) {
              await this.syncCatalog(remote.sheet || activeSheet);
            } else if (activeSheet !== 'CONTEOPRO_CATALOGO') {
              const cloudRemote = await fetchCatalogMeta(
                { url: config.apiUrl, token: config.token },
                'CONTEOPRO_CATALOGO',
              );
              const localTimestamp =
                this.state.catalogInfo.publishedAt ?? this.state.catalogAt ?? 0;
              if (
                cloudRemote.sheet === 'CONTEOPRO_CATALOGO' &&
                cloudRemote.total > 0 &&
                cloudRemote.version > 0 &&
                (cloudRemote.publishedAt ?? cloudRemote.version) > localTimestamp
              ) {
                await this.syncCatalog('CONTEOPRO_CATALOGO');
              }
            }
          } catch {
            // Un backend antiguo no tiene catalog_meta. No bloqueamos el
            // conteo local; la sincronización normal seguirá funcionando.
          }
        }
      }
      await this.flushOutbox(trigger === 'manual');
      const manifestsBackfilled = await metaGet<boolean>('manifestsBackfilled', false);
      const needsManifestBackfill =
        !manifestsBackfilled && this.state.manifests.length === 0 && this.state.remoteRev > 0;
      await this.pullRemote(
        (trigger === 'manual' && this.state.manifests.length === 0) || needsManifestBackfill,
      );
      if (!manifestsBackfilled) {
        await metaSet('manifestsBackfilled', true);
      }
      if (
        config.gmailManifestsEnabled &&
        config.autoImportGmailManifests &&
        Boolean(config.gmailBridgeUrl?.trim())
      ) {
        try {
          const lastManifestCheck = await metaGet<number>('gmailManifestCheckedAt', 0);
          if (trigger === 'manual' || Date.now() - lastManifestCheck > 10 * 60_000) {
            await metaSet('gmailManifestCheckedAt', Date.now());
            const res = await this.syncManifestsFromGmail({ silent: trigger !== 'manual' });
            if (res.ok && res.entries > 0) {
              await this.flushOutbox(true);
              await this.pullRemote();
            }
          }
        } catch {
          // Nunca bloquea la sincronización principal de conteos y bultos si Gmail falla o no está autorizado.
        }
      }
      const now = Date.now();
      await metaSet('lastSyncAt', now);
      this.set({ phase: 'ok', lastSyncAt: now, syncError: null });
      if (trigger === 'manual') toast.success('Sincronización completa');
      return { ok: true };
    } catch (error) {
      const message = getErrorMessage(error);
      this.set({ phase: 'error', syncError: message });
      if (trigger === 'manual' || trigger === 'setup') {
        toast.error('No se pudo sincronizar', message);
      }
      return { ok: false, message };
    } finally {
      this.syncing = false;
    }
  }

  async archiveSession(sessionId: string): Promise<{ rows: number; sheet: string }> {
    const { config } = this.state;
    if (!config.apiUrl || config.demo) {
      throw new Error('Conecta Google Sheets para archivar en la nube.');
    }
    const session = this.state.sessions.find((item) => item.id === sessionId);
    if (!session) throw new Error('Sesión no encontrada.');
    const reconciliation = buildReconciliation({
      session,
      products: this.state.products,
      events: this.state.events.filter((event) => event.sessionId === sessionId),
      movements: this.state.movements.filter((movement) => movement.sessionId === sessionId),
    });
    const rows = reconciliation.rows.map((row) => ({
      sessionId: session.id,
      code: session.code,
      sessionName: session.name,
      location: session.location,
      closedAt: session.closedAt ?? Date.now(),
      sku: row.sku,
      name: row.name,
      barcode: row.barcode,
      expected: row.expected,
      movements: row.movements,
      effectiveExpected: row.effectiveExpected,
      counted: row.counted,
      diff: row.diff,
      status: row.status,
      contributors: row.contributors.join(' | '),
    }));
    const result = await archiveSessionApi(
      { url: config.apiUrl, token: config.token },
      { session, rows },
    );
    await metaSet('lastSyncAt', Date.now());
    this.set({ lastSyncAt: Date.now() });
    return result;
  }

  async exportBackup(): Promise<BackupFile> {
    const snapshot = await readSnapshot();
    return {
      app: 'ConteoPro',
      version: 1,
      exportedAt: Date.now(),
      config: {
        ...this.state.config,
        token: '',
        gmailBridgeToken: '',
        adminPin: '',
        operatorPin: '',
      },
      products: snapshot.products,
      sessions: snapshot.sessions,
      events: snapshot.events,
      movements: snapshot.movements,
      packages: snapshot.packages,
      manifests: snapshot.manifests,
      skuReviews: snapshot.skuReviews,
      meta: { remoteRev: snapshot.remoteRev, catalogAt: snapshot.catalogAt },
    };
  }

  async importBackup(text: string): Promise<void> {
    const parsed = JSON.parse(text) as Partial<BackupFile>;
    if (parsed.app !== 'ConteoPro' || parsed.version !== 1) {
      throw new Error('El archivo no es un respaldo válido de ConteoPro.');
    }
    if (
      !Array.isArray(parsed.products) ||
      !Array.isArray(parsed.sessions) ||
      !Array.isArray(parsed.events) ||
      !Array.isArray(parsed.movements)
    ) {
      throw new Error('El respaldo está incompleto.');
    }
    const packages = Array.isArray(parsed.packages) ? parsed.packages : [];
    const manifests = Array.isArray(parsed.manifests) ? parsed.manifests : [];
    await replaceAllData({
      products: parsed.products,
      sessions: parsed.sessions,
      events: parsed.events,
      movements: parsed.movements,
      packages,
      manifests,
    });
    await dbClear('outbox');
    await metaSet('remoteRev', 0);
    await metaSet('lastSyncAt', null);
    await metaSet('catalogAt', parsed.meta?.catalogAt ?? null);
    const reviews = parsed.skuReviews ?? {};
    await metaSet('skuReviews', reviews);
    const mergedConfig: AppConfig = {
      ...this.state.config,
      ...(parsed.config ?? {}),
      token: this.state.config.token || parsed.config?.token || '',
      adminPin: this.state.config.adminPin || '',
      operatorPin: this.state.config.operatorPin || '',
      onboarded: parsed.config?.onboarded ?? true,
    };
    saveConfig(mergedConfig);
    this.set({
      config: mergedConfig,
      products: parsed.products,
      sessions: parsed.sessions,
      events: parsed.events,
      movements: parsed.movements,
      packages: sortByCreated(packages),
      manifests,
      skuReviews: reviews,
      outboxCount: 0,
      remoteRev: 0,
      lastSyncAt: null,
      catalogAt: parsed.meta?.catalogAt ?? null,
      phase: mergedConfig.demo ? 'demo' : 'idle',
      syncError: null,
    });
    this.applyTheme();
    this.scheduleAutoSync();
  }

  async clearAllLocal(options: { reseedDemo?: boolean } = {}): Promise<void> {
    await clearLocalData();
    if (options.reseedDemo) {
      await this.loadDemo();
      return;
    }
    this.set({
      products: [],
      sessions: [],
      events: [],
      movements: [],
      packages: [],
      manifests: [],
      skuReviews: {},
      outboxCount: 0,
      remoteRev: 0,
      lastSyncAt: null,
      catalogAt: null,
      catalogInfo: null,
      phase: 'idle',
      syncError: null,
      preloadedTransfers: {},
      autoPipelineStatus: idleAutoPipelineStatus(),
      pendingTransferCode: null,
      sessionTransferMeta: {},
    });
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
