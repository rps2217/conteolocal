import type { SessionSkuExpiry } from '../types';
import { metaSet } from '../lib/db';
import {
  buildCuVc,
  cleanExpiryCode,
  isValidExpiryMonth,
  isValidExpiryYear,
  padExpiryMonth,
  resolveExpiryBridgeSettings,
  syncPendingExpiriesBatch,
} from '../lib/expiryBridge';
import { getErrorMessage, type StoreHost } from './types';

export interface ExpirySyncOutcome {
  ok: boolean;
  uploadedCount: number;
  duplicateCount: number;
  errorCount: number;
  message?: string;
}

let activeSyncPromise: Promise<ExpirySyncOutcome> | null = null;
let queuedFollowUp = false;

export async function setSessionExpiryCaptureEnabled(
  host: StoreHost,
  sessionId: string,
  enabled: boolean,
): Promise<void> {
  if (!sessionId) return;
  const next = {
    ...host.getState().sessionExpiryEnabled,
    [sessionId]: enabled,
  };
  await metaSet('sessionExpiryEnabled', next);
  host.set({ sessionExpiryEnabled: next });
}

export async function recordSessionSkuExpiry(
  host: StoreHost,
  input: {
    sessionId: string;
    sku: string;
    barcode: string;
    productName?: string;
    mm: string | number;
    yyyy: string | number;
  },
): Promise<SessionSkuExpiry> {
  const mm = padExpiryMonth(input.mm);
  const yyyy = String(input.yyyy ?? '').trim();
  if (!isValidExpiryMonth(mm) || !isValidExpiryYear(yyyy)) {
    throw new Error('Ingresa un mes (01–12) y año de 4 dígitos válidos.');
  }

  const cleanBarcode = cleanExpiryCode(input.barcode || input.sku).replace(/^NC-/i, '');
  const cuVc = buildCuVc(cleanBarcode, yyyy, mm);
  if (!cleanBarcode || !cuVc) {
    throw new Error('El producto no tiene un código de barras válido para VENCIMIENTOS.');
  }

  const entry: SessionSkuExpiry = {
    sku: input.sku,
    barcode: cleanBarcode,
    ...(input.productName?.trim() ? { productName: input.productName.trim() } : {}),
    mm,
    yyyy,
    skipped: false,
    cuVc,
    syncStatus: 'pending',
    capturedAt: Date.now(),
  };

  const currentAll = { ...host.getState().sessionExpiries };
  const sessionMap = { ...(currentAll[input.sessionId] ?? {}) };
  sessionMap[input.sku] = entry;
  currentAll[input.sessionId] = sessionMap;

  await metaSet('sessionExpiries', currentAll);
  host.set({ sessionExpiries: currentAll });

  const { config, online } = host.getState();
  const bridge = resolveExpiryBridgeSettings(config);
  if (!config.demo && online && bridge.enabled) {
    void host.syncPendingExpiries();
  }

  return entry;
}

export async function skipSessionSkuExpiry(
  host: StoreHost,
  input: {
    sessionId: string;
    sku: string;
    barcode: string;
    productName?: string;
  },
): Promise<SessionSkuExpiry> {
  const cleanBarcode = cleanExpiryCode(input.barcode || input.sku).replace(/^NC-/i, '');
  const entry: SessionSkuExpiry = {
    sku: input.sku,
    barcode: cleanBarcode,
    ...(input.productName?.trim() ? { productName: input.productName.trim() } : {}),
    skipped: true,
    syncStatus: 'skipped',
    capturedAt: Date.now(),
  };

  const currentAll = { ...host.getState().sessionExpiries };
  const sessionMap = { ...(currentAll[input.sessionId] ?? {}) };
  sessionMap[input.sku] = entry;
  currentAll[input.sessionId] = sessionMap;

  await metaSet('sessionExpiries', currentAll);
  host.set({ sessionExpiries: currentAll });
  return entry;
}

export function countPendingExpiries(
  sessionExpiries: Record<string, Record<string, SessionSkuExpiry>>,
  sessionId?: string,
): number {
  let count = 0;
  const entries = sessionId
    ? [[sessionId, sessionExpiries[sessionId] ?? {}] as const]
    : Object.entries(sessionExpiries);
  for (const [, map] of entries) {
    for (const item of Object.values(map)) {
      if (!item.skipped && item.syncStatus !== 'synced' && item.mm && item.yyyy) {
        count += 1;
      }
    }
  }
  return count;
}

async function runExpirySyncOnce(
  host: StoreHost,
  options: { forceRefreshContext?: boolean; sessionId?: string } = {},
): Promise<ExpirySyncOutcome> {
  const state = host.getState();
  const bridge = resolveExpiryBridgeSettings(state.config);
  if (state.config.demo) {
    return {
      ok: true,
      uploadedCount: 0,
      duplicateCount: 0,
      errorCount: 0,
      message: 'Modo demo activo (no envía registros a la nube).',
    };
  }
  if (!bridge.enabled) {
    return {
      ok: false,
      uploadedCount: 0,
      duplicateCount: 0,
      errorCount: 0,
      message: 'El puente hacia Gestor de Vencimientos está desactivado en Ajustes.',
    };
  }
  if (!state.online) {
    return {
      ok: false,
      uploadedCount: 0,
      duplicateCount: 0,
      errorCount: 0,
      message: 'Sin conexión a internet. Los vencimientos quedaron en cola automática.',
    };
  }

  const pendingEntries: Array<{ sessionId: string; entry: SessionSkuExpiry }> = [];
  const sourceEntries = options.sessionId
    ? [[options.sessionId, state.sessionExpiries[options.sessionId] ?? {}] as const]
    : Object.entries(state.sessionExpiries);

  for (const [sid, map] of sourceEntries) {
    for (const entry of Object.values(map)) {
      if (!entry.skipped && entry.syncStatus !== 'synced' && entry.mm && entry.yyyy) {
        pendingEntries.push({ sessionId: sid, entry });
      }
    }
  }

  if (pendingEntries.length === 0) {
    return { ok: true, uploadedCount: 0, duplicateCount: 0, errorCount: 0 };
  }

  try {
    const result = await syncPendingExpiriesBatch({
      entries: pendingEntries,
      connection: {
        url: bridge.url,
        spreadsheetId: bridge.spreadsheetId,
        token: bridge.token,
      },
      forceRefreshContext: options.forceRefreshContext,
    });

    const latestAll = { ...host.getState().sessionExpiries };
    const now = Date.now();

    for (const synced of result.syncedIds) {
      const sMap = { ...(latestAll[synced.sessionId] ?? {}) };
      const existing = sMap[synced.sku];
      if (!existing || existing.skipped) continue;
      // Solo marcar synced si no fue editado a otra fecha mientras viajaba.
      if (existing.cuVc && existing.cuVc.toUpperCase() !== synced.cuVc.toUpperCase()) continue;
      sMap[synced.sku] = {
        ...existing,
        cuVc: synced.cuVc,
        syncStatus: 'synced',
        syncedAt: now,
        lastError: undefined,
      };
      latestAll[synced.sessionId] = sMap;
    }

    for (const failed of result.failedIds) {
      const sMap = { ...(latestAll[failed.sessionId] ?? {}) };
      const existing = sMap[failed.sku];
      if (!existing || existing.skipped) continue;
      sMap[failed.sku] = {
        ...existing,
        syncStatus: 'error',
        lastError: failed.error,
      };
      latestAll[failed.sessionId] = sMap;
    }

    await metaSet('sessionExpiries', latestAll);
    host.set({ sessionExpiries: latestAll });

    return {
      ok: result.failedIds.length === 0,
      uploadedCount: result.uploadedCount,
      duplicateCount: result.duplicateCount,
      errorCount: result.failedIds.length,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    const latestAll = { ...host.getState().sessionExpiries };
    for (const { sessionId: sid, entry } of pendingEntries) {
      const sMap = { ...(latestAll[sid] ?? {}) };
      const existing = sMap[entry.sku];
      if (!existing || existing.skipped || existing.syncStatus === 'synced') continue;
      sMap[entry.sku] = {
        ...existing,
        syncStatus: 'error',
        lastError: message,
      };
      latestAll[sid] = sMap;
    }
    await metaSet('sessionExpiries', latestAll);
    host.set({ sessionExpiries: latestAll });

    return {
      ok: false,
      uploadedCount: 0,
      duplicateCount: 0,
      errorCount: pendingEntries.length,
      message,
    };
  }
}

export async function syncPendingExpiriesQueue(
  host: StoreHost,
  options: { forceRefreshContext?: boolean; sessionId?: string } = {},
): Promise<ExpirySyncOutcome> {
  if (activeSyncPromise) {
    queuedFollowUp = true;
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    try {
      const first = await runExpirySyncOnce(host, options);
      while (queuedFollowUp) {
        queuedFollowUp = false;
        const left = countPendingExpiries(host.getState().sessionExpiries, options.sessionId);
        if (left === 0) break;
        await runExpirySyncOnce(host);
      }
      return first;
    } finally {
      activeSyncPromise = null;
      queuedFollowUp = false;
    }
  })();

  return activeSyncPromise;
}
