import type { AppConfig, CatalogProduct, CatalogSyncInfo } from '../types';
import { fetchCatalog } from '../lib/api';
import {
  clearLocalData,
  dbClear,
  dbDeleteMany,
  dbGetAll,
  dbPut,
  dbPutMany,
  metaGet,
  metaSet,
  replaceAllData,
} from '../lib/db';
import { buildDemoDataset } from '../lib/demo';
import { idleAutoPipelineStatus, sortByCreated, type StoreHost } from './types';

export async function seedDemoData(userName: string): Promise<void> {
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

export async function loadDemoData(host: StoreHost, userName?: string): Promise<void> {
  const state = host.getState();
  const name = userName?.trim() || state.config.userName.trim() || 'Operador Demo';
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
  const config = host.updateConfig({
    demo: true,
    onboarded: true,
    userName: name,
    catalogSheet: '',
  });
  host.set({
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
    sessionExpiries: {},
    sessionExpiryEnabled: {},
  });
}

export async function leaveDemoMode(host: StoreHost): Promise<void> {
  await clearLocalData();
  await metaSet('remoteRev', 0);
  await metaSet('lastSyncAt', null);
  await metaSet('catalogAt', null);
  await metaSet('catalogInfo', null);
  const config = host.updateConfig({ demo: false });
  host.set({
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
    sessionExpiries: {},
    sessionExpiryEnabled: {},
  });
  host.scheduleAutoSync();
}

export async function applyInitialSetup(
  host: StoreHost,
  patch: Partial<AppConfig>,
  catalog: { products: CatalogProduct[]; info: CatalogSyncInfo },
): Promise<void> {
  const config = host.updateConfig({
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
  host.set({
    config,
    products: catalog.products,
    catalogAt: catalog.info.fetchedAt,
    catalogInfo: catalog.info,
    remoteRev: 0,
    phase: 'idle',
    syncError: null,
  });
  host.scheduleAutoSync();
  void host.syncNow('setup');
}

export async function syncCatalogFromRemote(
  host: StoreHost,
  sheetOverride?: string,
): Promise<CatalogSyncInfo> {
  const { config } = host.getState();
  if (config.demo) throw new Error('Estás en modo demo. Conecta Google Sheets para sincronizar.');
  if (!config.apiUrl) throw new Error('Configura la URL de Apps Script en Ajustes.');
  const rawTarget = sheetOverride ?? config.catalogSheet;
  const isInternalSheetName = (name: string) =>
    name.startsWith('CONTEO_') || name.startsWith('_');
  const targetSheet = isInternalSheetName(rawTarget) ? '' : rawTarget;

  let response = await fetchCatalog({ url: config.apiUrl, token: config.token }, targetSheet);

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
      host.updateConfig({ catalogSheet: '' });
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
  const config2 = host.updateConfig({ catalogSheet: info.sheet });
  host.set({
    config: config2,
    products,
    catalogAt: info.fetchedAt,
    catalogInfo: info,
  });
  return info;
}

export async function importLocalCatalogProducts(
  host: StoreHost,
  products: CatalogProduct[],
  info: CatalogSyncInfo,
): Promise<CatalogSyncInfo> {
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
  host.set({
    products: productsWithAliases,
    catalogAt: info.fetchedAt,
    catalogInfo: info,
  });
  return info;
}

export async function associateBarcodeToProduct(
  host: StoreHost,
  sku: string,
  barcode: string,
): Promise<CatalogProduct | null> {
  const state = host.getState();
  const normalizedBarcode = barcode.trim();
  if (!normalizedBarcode) return null;
  const product = state.products.find((item) => item.sku === sku);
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
  host.set({
    products: state.products.map((item) => (item.sku === sku ? updated : item)),
  });
  return updated;
}

export async function readLearnedBarcodes(): Promise<Array<{ sku: string; barcodes: string[] }>> {
  const aliases = await metaGet<Record<string, string[]>>('catalogAliases', {});
  return Object.entries(aliases)
    .filter(([, barcodes]) => barcodes.length > 0)
    .map(([sku, barcodes]) => ({ sku, barcodes }));
}

export function saveProductBoxSize(host: StoreHost, sku: string, perBox: number): void {
  const clean = Math.max(1, Math.min(10_000, Math.floor(perBox)));
  if (!sku || !Number.isFinite(clean)) return;
  const prev = host.getState().config.boxSizeBySku ?? {};
  if (prev[sku] === clean) return;
  const entries = Object.entries({ ...prev, [sku]: clean });
  const trimmed = Object.fromEntries(entries.slice(-500));
  host.updateConfig({ boxSizeBySku: trimmed });
}

export function saveShipmentExpectedPackages(
  host: StoreHost,
  shipment: string,
  total: number | null,
): void {
  const cleanShipment = shipment.trim();
  if (!cleanShipment) return;
  const prev = { ...(host.getState().config.packageExpectedByShipment ?? {}) };
  if (total === null || !Number.isFinite(total) || total <= 0) {
    if (!(cleanShipment in prev)) return;
    delete prev[cleanShipment];
    host.updateConfig({ packageExpectedByShipment: prev });
    return;
  }
  const cleanTotal = Math.max(1, Math.min(999, Math.floor(total)));
  if (prev[cleanShipment] === cleanTotal) return;
  const entries = Object.entries({ ...prev, [cleanShipment]: cleanTotal });
  const trimmed = Object.fromEntries(entries.slice(-300));
  host.updateConfig({ packageExpectedByShipment: trimmed });
}
