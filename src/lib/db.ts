import type {
  CatalogProduct,
  CatalogSyncInfo,
  CountEvent,
  CountSession,
  ManifestShipment,
  OutboxItem,
  PackageScan,
  SessionSkuExpiry,
  SkuReview,
  StockMovement,
} from '../types';
import type { SessionTransferSnapshot } from './thermalCountTicket';

const DB_NAME = 'conteopro';
const DB_VERSION = 3;

export type StoreName =
  | 'products'
  | 'sessions'
  | 'events'
  | 'movements'
  | 'packages'
  | 'manifests'
  | 'outbox'
  | 'meta';

interface MetaRow {
  key: string;
  value: unknown;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB error'));
  });
}

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Este navegador no soporta IndexedDB.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('products')) {
        db.createObjectStore('products', { keyPath: 'sku' });
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const store = db.createObjectStore('sessions', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('code', 'code', { unique: false });
      }
      if (!db.objectStoreNames.contains('events')) {
        const store = db.createObjectStore('events', { keyPath: 'id' });
        store.createIndex('sessionId', 'sessionId');
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('sessionSku', ['sessionId', 'sku']);
      }
      if (!db.objectStoreNames.contains('movements')) {
        const store = db.createObjectStore('movements', { keyPath: 'id' });
        store.createIndex('sessionId', 'sessionId');
      }
      if (!db.objectStoreNames.contains('packages')) {
        const store = db.createObjectStore('packages', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('dateLabel', 'dateLabel');
      }
      if (!db.objectStoreNames.contains('manifests')) {
        const store = db.createObjectStore('manifests', { keyPath: 'id' });
        store.createIndex('shipment', 'shipment');
        store.createIndex('manifestNumber', 'manifestNumber');
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const store = db.createObjectStore('outbox', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('No se pudo abrir IndexedDB'));
  });
  return dbPromise;
}

async function withStore<T>(
  storeName: StoreName,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result: T;
    let failed = false;
    try {
      const outcome = fn(store);
      if (outcome instanceof Promise) {
        outcome.then((value) => {
          result = value;
        });
      } else {
        result = outcome;
      }
    } catch (error) {
      failed = true;
      reject(error);
      transaction.abort();
      return;
    }
    transaction.oncomplete = () => {
      if (!failed) resolve(result);
    };
    transaction.onerror = () => {
      failed = true;
      reject(transaction.error ?? new Error('IndexedDB transaction error'));
    };
    transaction.onabort = () => {
      if (!failed) reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    };
  });
}

export function dbGetAll<T>(storeName: StoreName): Promise<T[]> {
  return withStore(storeName, 'readonly', async (store) => {
    const rows = await requestToPromise(store.getAll());
    return rows as T[];
  });
}

export function dbGet<T>(storeName: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return withStore(storeName, 'readonly', async (store) => {
    const row = await requestToPromise(store.get(key));
    return row as T | undefined;
  });
}

export function dbPut<T>(storeName: StoreName, value: T): Promise<void> {
  return withStore(storeName, 'readwrite', async (store) => {
    await requestToPromise(store.put(value));
  });
}

export function dbPutMany<T>(storeName: StoreName, values: T[]): Promise<void> {
  if (values.length === 0) return Promise.resolve();
  return withStore(storeName, 'readwrite', async (store) => {
    await Promise.all(values.map((value) => requestToPromise(store.put(value))));
  });
}

export function dbDelete(storeName: StoreName, key: IDBValidKey): Promise<void> {
  return withStore(storeName, 'readwrite', async (store) => {
    await requestToPromise(store.delete(key));
  });
}

export function dbDeleteMany(storeName: StoreName, keys: IDBValidKey[]): Promise<void> {
  if (keys.length === 0) return Promise.resolve();
  return withStore(storeName, 'readwrite', async (store) => {
    await Promise.all(keys.map((key) => requestToPromise(store.delete(key))));
  });
}

export function dbClear(storeName: StoreName): Promise<void> {
  return withStore(storeName, 'readwrite', async (store) => {
    await requestToPromise(store.clear());
  });
}

export function dbCount(storeName: StoreName): Promise<number> {
  return withStore(storeName, 'readonly', async (store) => {
    return requestToPromise(store.count());
  });
}

export async function metaGet<T>(key: string, fallback: T): Promise<T> {
  const row = await dbGet<MetaRow>('meta', key);
  return row ? (row.value as T) : fallback;
}

export async function metaSet(key: string, value: unknown): Promise<void> {
  await dbPut<MetaRow>('meta', { key, value });
}

export interface LocalSnapshot {
  products: CatalogProduct[];
  sessions: CountSession[];
  events: CountEvent[];
  movements: StockMovement[];
  packages: PackageScan[];
  manifests: ManifestShipment[];
  outbox: OutboxItem[];
  remoteRev: number;
  catalogAt: number | null;
  lastSyncAt: number | null;
  catalogInfo: CatalogSyncInfo | null;
  skuReviews: Record<string, Record<string, SkuReview>>;
  sessionTransferMeta: Record<string, SessionTransferSnapshot>;
  sessionExpiries: Record<string, Record<string, SessionSkuExpiry>>;
  sessionExpiryEnabled: Record<string, boolean>;
}

export async function readSnapshot(): Promise<LocalSnapshot> {
  const [
    products,
    sessions,
    events,
    movements,
    packages,
    manifests,
    outbox,
    remoteRev,
    catalogAt,
    lastSyncAt,
    catalogInfo,
    skuReviews,
    sessionTransferMeta,
    sessionExpiries,
    sessionExpiryEnabled,
  ] = await Promise.all([
    dbGetAll<CatalogProduct>('products'),
    dbGetAll<CountSession>('sessions'),
    dbGetAll<CountEvent>('events'),
    dbGetAll<StockMovement>('movements'),
    dbGetAll<PackageScan>('packages'),
    dbGetAll<ManifestShipment>('manifests'),
    dbGetAll<OutboxItem>('outbox'),
    metaGet<number>('remoteRev', 0),
    metaGet<number | null>('catalogAt', null),
    metaGet<number | null>('lastSyncAt', null),
    metaGet<CatalogSyncInfo | null>('catalogInfo', null),
    metaGet<Record<string, Record<string, SkuReview>>>('skuReviews', {}),
    metaGet<Record<string, SessionTransferSnapshot>>('sessionTransferMeta', {}),
    metaGet<Record<string, Record<string, SessionSkuExpiry>>>('sessionExpiries', {}),
    metaGet<Record<string, boolean>>('sessionExpiryEnabled', {}),
  ]);
  return {
    products,
    sessions,
    events,
    movements,
    packages,
    manifests,
    outbox,
    remoteRev,
    catalogAt,
    lastSyncAt,
    catalogInfo,
    skuReviews,
    sessionTransferMeta: sessionTransferMeta ?? {},
    sessionExpiries: sessionExpiries ?? {},
    sessionExpiryEnabled: sessionExpiryEnabled ?? {},
  };
}

export async function replaceAllData(input: {
  products?: CatalogProduct[];
  sessions?: CountSession[];
  events?: CountEvent[];
  movements?: StockMovement[];
  packages?: PackageScan[];
  manifests?: ManifestShipment[];
}): Promise<void> {
  const stores: StoreName[] = ['products', 'sessions', 'events', 'movements', 'packages', 'manifests'];
  for (const name of stores) await dbClear(name);
  if (input.products) await dbPutMany('products', input.products);
  if (input.sessions) await dbPutMany('sessions', input.sessions);
  if (input.events) await dbPutMany('events', input.events);
  if (input.movements) await dbPutMany('movements', input.movements);
  if (input.packages) await dbPutMany('packages', input.packages);
  if (input.manifests) await dbPutMany('manifests', input.manifests);
}

export async function clearLocalData(): Promise<void> {
  await replaceAllData({
    products: [],
    sessions: [],
    events: [],
    movements: [],
    packages: [],
    manifests: [],
  });
  await dbClear('outbox');
  await dbClear('meta');
}
