import type {
  AppConfig,
  BackupFile,
  CountEvent,
  CountSession,
  ManifestShipment,
  OutboxItem,
  PackageScan,
  StockMovement,
} from '../types';
import {
  fetchCatalogMeta,
  pullChanges,
  pushChanges,
  type PushPayload,
} from '../lib/api';
import {
  clearLocalData,
  dbClear,
  dbCount,
  dbDeleteMany,
  dbGetAll,
  dbPutMany,
  metaGet,
  metaSet,
  readSnapshot,
  replaceAllData,
} from '../lib/db';
import {
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
  saveConfig,
} from '../lib/storage';
import {
  compactSessionTransferSnapshot,
  parseSessionTransferSnapshot,
  type SessionTransferSnapshot,
} from '../lib/thermalCountTicket';
import { toast } from '../lib/toast';
import {
  getErrorMessage,
  idleAutoPipelineStatus,
  sortByCreated,
  type StoreHost,
} from './types';

function backoffMs(attempts: number): number {
  return Math.min(15 * 60_000, 2_000 * 2 ** Math.min(attempts, 6));
}

export interface SyncController {
  flushOutbox: StoreHost['flushOutbox'];
  pullRemote: StoreHost['pullRemote'];
  syncNow: StoreHost['syncNow'];
  exportBackup: () => Promise<BackupFile>;
  importBackup: (text: string) => Promise<void>;
  clearAllLocal: (options?: { reseedDemo?: boolean }) => Promise<void>;
}

export function createSyncController(host: StoreHost): SyncController {
  let warnedMissingPackagesBackend = false;
  let warnedMissingManifestsBackend = false;

  const flushOutbox: StoreHost['flushOutbox'] = async (force = false) => {
    const { config, online } = host.getState();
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

      const currentTransferMeta = host.getState().sessionTransferMeta;
      const packageItems = eligible
        .filter((item) => item.kind === 'package')
        .map((item) => item.payload as PackageScan);
      const manifestItems = eligible
        .filter((item) => item.kind === 'manifest')
        .map((item) => item.payload as ManifestShipment);
      const payload: PushPayload = {
        sessions: eligible
          .filter((item) => item.kind === 'session')
          .map((item) => {
            const session = item.payload as CountSession;
            const localMeta = currentTransferMeta[session.id] ?? session.transferMeta;
            const compactMeta = compactSessionTransferSnapshot(localMeta);
            return compactMeta ? { ...session, transferMeta: compactMeta } : session;
          }),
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
      if (missingPackagesBackend && !warnedMissingPackagesBackend) {
        warnedMissingPackagesBackend = true;
        toast.warning(
          'Actualiza Code.gs en Google Sheets',
          'Tus bultos quedaron guardados en el equipo, pero el script remoto aún no tiene la hoja CONTEO_BULTOS.',
        );
      }
      if (missingManifestsBackend && !warnedMissingManifestsBackend) {
        warnedMissingManifestsBackend = true;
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
            nextAttemptAt: Date.now() + backoffMs(item.attempts + 1),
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
      host.set({ outboxCount: remaining.length });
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
  };

  const pullRemote: StoreHost['pullRemote'] = async (forceFull = false) => {
    const { config, remoteRev } = host.getState();
    const sinceRev = forceFull ? 0 : remoteRev;
    const remote = await pullChanges(
      { url: config.apiUrl, token: config.token },
      sinceRev,
    );
    if (!forceFull && remoteRev > 0 && remote.rev < remoteRev) {
      await pullRemote(true);
      return;
    }

    const state = host.getState();
    const localSessions = new Map(state.sessions.map((session) => [session.id, session]));
    const outboxToDelete: string[] = [];
    let changed = false;

    const remoteMetaUpdates: Record<string, SessionTransferSnapshot> = {};
    for (const rawSession of remote.sessions) {
      const { transferMeta, ...session } = rawSession;
      if (transferMeta) {
        remoteMetaUpdates[session.id] = transferMeta;
      }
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
    if (Object.keys(remoteMetaUpdates).length > 0) {
      await host.mergeAndPersistSessionTransferMeta(remoteMetaUpdates);
    }

    const localEventIds = new Set(state.events.map((event) => event.id));
    const newEvents = remote.events.filter((event) => !localEventIds.has(event.id));
    for (const event of newEvents) outboxToDelete.push(`count:${event.id}`);

    const localMovementIds = new Set(state.movements.map((movement) => movement.id));
    const newMovements = remote.movements.filter(
      (movement) => !localMovementIds.has(movement.id),
    );
    for (const movement of newMovements) outboxToDelete.push(`movement:${movement.id}`);

    const localPackages = new Map(state.packages.map((pkg) => [pkg.id, pkg]));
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

    const localManifests = new Map(state.manifests.map((item) => [item.id, item]));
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
      const remoteUndeleted =
        Boolean(local.deletedAt) && !mf.deletedAt && (mf.rev ?? 0) > (local.rev ?? 0);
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
          host.getState().config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
        );
        if (
          remoteSenders.length > 0 &&
          JSON.stringify(remoteSenders) !== JSON.stringify(localSenders)
        ) {
          host.updateConfig({
            manifestEmailSenders: remoteSenders,
            gmailManifestQuery: buildGmailManifestQuery(remoteSenders),
          });
        }
      }
    }

    const nextRev = Math.max(remote.rev, remoteRev);
    await metaSet('remoteRev', nextRev);

    const latest = host.getState();
    if (
      changed ||
      newEvents.length ||
      newMovements.length ||
      updatedPackages.length ||
      updatedManifests.length ||
      outboxToDelete.length
    ) {
      const outboxCount = await dbCount('outbox');
      host.set({
        sessions: [...localSessions.values()],
        events:
          newEvents.length > 0
            ? sortByCreated([...latest.events, ...newEvents])
            : latest.events,
        movements:
          newMovements.length > 0 ? [...latest.movements, ...newMovements] : latest.movements,
        packages:
          updatedPackages.length > 0
            ? sortByCreated([...localPackages.values()])
            : latest.packages,
        manifests:
          updatedManifests.length > 0 ? [...localManifests.values()] : latest.manifests,
        remoteRev: nextRev,
        outboxCount,
      });
    } else {
      host.set({ remoteRev: nextRev });
    }
  };

  const syncNow: StoreHost['syncNow'] = async (trigger = 'auto') => {
    const { config, online } = host.getState();
    if (config.demo) {
      host.set({ phase: 'demo' });
      if (trigger === 'manual') toast.info('Modo demo', 'Conecta Google Sheets para sincronizar.');
      return { ok: true };
    }
    if (!config.apiUrl) {
      if (trigger === 'manual') toast.error('Sin conexión configurada', 'Agrega la URL de Apps Script.');
      return { ok: false, message: 'Sin URL de Apps Script' };
    }
    if (!online) {
      host.set({ phase: 'offline' });
      if (trigger === 'manual') toast.error('Sin conexión a internet', 'Los datos quedan en cola local.');
      return { ok: false, message: 'Offline' };
    }
    if (host.getSyncing()) return { ok: false, message: 'Sincronización en curso' };
    host.clearQuickPackageSync();
    host.setSyncing(true);
    host.set({ phase: 'syncing', syncError: null });
    try {
      const initial = host.getState();
      // En un equipo nuevo, trae el catálogo publicado por el PC antes de
      // intentar comenzar a contar. Así no hace falta repetir la importación.
      if (initial.products.length === 0 || !initial.catalogAt) {
        const info = await host.syncCatalog();
        if (info.total === 0 && info.sheet !== 'CONTEOPRO_CATALOGO') {
          try {
            const cloudRemote = await fetchCatalogMeta(
              { url: config.apiUrl, token: config.token },
              'CONTEOPRO_CATALOGO',
            );
            if (cloudRemote.sheet === 'CONTEOPRO_CATALOGO' && cloudRemote.total > 0) {
              await host.syncCatalog('CONTEOPRO_CATALOGO');
            }
          } catch {
            // La pestaña CONTEOPRO_CATALOGO puede no existir aún.
          }
        }
      } else if (initial.catalogInfo) {
        const checkedAt = await metaGet<number>('catalogCheckedAt', 0);
        const shouldCheckNow = trigger !== 'auto' || Date.now() - checkedAt > 5 * 60_000;
        if (shouldCheckNow) {
          await metaSet('catalogCheckedAt', Date.now());
          try {
            const activeSheet =
              config.catalogSheet || initial.catalogInfo.sheet || 'CONTEOPRO_CATALOGO';
            const remote = await fetchCatalogMeta(
              { url: config.apiUrl, token: config.token },
              activeSheet,
            );
            if (
              remote.version &&
              (remote.version !== initial.catalogInfo.version ||
                remote.sheet !== initial.catalogInfo.sheet)
            ) {
              await host.syncCatalog(remote.sheet || activeSheet);
            } else if (activeSheet !== 'CONTEOPRO_CATALOGO') {
              const cloudRemote = await fetchCatalogMeta(
                { url: config.apiUrl, token: config.token },
                'CONTEOPRO_CATALOGO',
              );
              const localTimestamp =
                initial.catalogInfo.publishedAt ?? initial.catalogAt ?? 0;
              if (
                cloudRemote.sheet === 'CONTEOPRO_CATALOGO' &&
                cloudRemote.total > 0 &&
                cloudRemote.version > 0 &&
                (cloudRemote.publishedAt ?? cloudRemote.version) > localTimestamp
              ) {
                await host.syncCatalog('CONTEOPRO_CATALOGO');
              }
            }
          } catch {
            // Un backend antiguo no tiene catalog_meta. No bloqueamos el
            // conteo local; la sincronización normal seguirá funcionando.
          }
        }
      }
      await flushOutbox(trigger === 'manual');
      const afterFlush = host.getState();
      const manifestsBackfilled = await metaGet<boolean>('manifestsBackfilled', false);
      const needsManifestBackfill =
        !manifestsBackfilled && afterFlush.manifests.length === 0 && afterFlush.remoteRev > 0;
      await pullRemote(
        (trigger === 'manual' && afterFlush.manifests.length === 0) || needsManifestBackfill,
      );
      if (!manifestsBackfilled) {
        await metaSet('manifestsBackfilled', true);
      }
      if (
        config.gmailManifestsEnabled &&
        config.autoImportGmailManifests &&
        Boolean(config.gmailBridgeUrl?.trim()) &&
        !host.isAutoPipelineRunning() &&
        !host.isManifestSyncInFlight()
      ) {
        try {
          const lastManifestCheck = await metaGet<number>('gmailManifestCheckedAt', 0);
          if (trigger === 'manual' || Date.now() - lastManifestCheck > 10 * 60_000) {
            await metaSet('gmailManifestCheckedAt', Date.now());
            const res = await host.syncManifestsFromGmail({
              silent: trigger !== 'manual',
              days: trigger === 'manual' ? 60 : 14,
              maxBatches: trigger === 'manual' ? 15 : 3,
            });
            if (res.ok && res.entries > 0) {
              await flushOutbox(true);
              await pullRemote();
            }
          }
        } catch {
          // Nunca bloquea la sincronización principal de conteos y bultos si Gmail falla o no está autorizado.
        }
      }
      const now = Date.now();
      await metaSet('lastSyncAt', now);
      host.set({ phase: 'ok', lastSyncAt: now, syncError: null });
      if (trigger === 'manual') toast.success('Sincronización completa');
      return { ok: true };
    } catch (error) {
      const message = getErrorMessage(error);
      host.set({ phase: 'error', syncError: message });
      if (trigger === 'manual' || trigger === 'setup') {
        toast.error('No se pudo sincronizar', message);
      }
      return { ok: false, message };
    } finally {
      if (
        trigger === 'manual' ||
        trigger === 'online' ||
        trigger === 'init' ||
        trigger === 'auto'
      ) {
        void host.syncPendingExpiries();
      }
      host.setSyncing(false);
    }
  };

  const exportBackup: SyncController['exportBackup'] = async () => {
    const snapshot = await readSnapshot();
    const { config } = host.getState();
    return {
      app: 'ConteoPro',
      version: 1,
      exportedAt: Date.now(),
      config: {
        ...config,
        token: '',
        gmailBridgeToken: '',
        expiryBridgeToken: '',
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
      sessionTransferMeta: snapshot.sessionTransferMeta,
      sessionExpiries: snapshot.sessionExpiries,
      sessionExpiryEnabled: snapshot.sessionExpiryEnabled,
      meta: { remoteRev: snapshot.remoteRev, catalogAt: snapshot.catalogAt },
    };
  };

  const importBackup: SyncController['importBackup'] = async (text) => {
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
    const nextTransferMeta: Record<string, SessionTransferSnapshot> = {};
    if (parsed.sessionTransferMeta && typeof parsed.sessionTransferMeta === 'object') {
      for (const [sid, rawSnap] of Object.entries(parsed.sessionTransferMeta)) {
        const cleanSnap = parseSessionTransferSnapshot(rawSnap);
        if (sid && cleanSnap) nextTransferMeta[sid] = cleanSnap;
      }
    }
    await metaSet('sessionTransferMeta', nextTransferMeta);
    const nextExpiries =
      parsed.sessionExpiries && typeof parsed.sessionExpiries === 'object'
        ? parsed.sessionExpiries
        : {};
    await metaSet('sessionExpiries', nextExpiries);
    const nextExpiryEnabled =
      parsed.sessionExpiryEnabled && typeof parsed.sessionExpiryEnabled === 'object'
        ? parsed.sessionExpiryEnabled
        : {};
    await metaSet('sessionExpiryEnabled', nextExpiryEnabled);
    const currentConfig = host.getState().config;
    const mergedConfig: AppConfig = {
      ...currentConfig,
      ...(parsed.config ?? {}),
      token: currentConfig.token || parsed.config?.token || '',
      expiryBridgeToken: currentConfig.expiryBridgeToken || parsed.config?.expiryBridgeToken || '',
      adminPin: currentConfig.adminPin || '',
      operatorPin: currentConfig.operatorPin || '',
      onboarded: parsed.config?.onboarded ?? true,
    };
    saveConfig(mergedConfig);
    host.set({
      config: mergedConfig,
      products: parsed.products,
      sessions: parsed.sessions,
      events: parsed.events,
      movements: parsed.movements,
      packages: sortByCreated(packages),
      manifests,
      skuReviews: reviews,
      sessionTransferMeta: nextTransferMeta,
      sessionExpiries: nextExpiries,
      sessionExpiryEnabled: nextExpiryEnabled,
      outboxCount: 0,
      remoteRev: 0,
      lastSyncAt: null,
      catalogAt: parsed.meta?.catalogAt ?? null,
      phase: mergedConfig.demo ? 'demo' : 'idle',
      syncError: null,
    });
    host.applyTheme();
    host.scheduleAutoSync();
  };

  const clearAllLocal: SyncController['clearAllLocal'] = async (options = {}) => {
    await clearLocalData();
    if (options.reseedDemo) {
      await host.loadDemo();
      return;
    }
    host.set({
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
      sessionExpiries: {},
      sessionExpiryEnabled: {},
    });
  };

  return {
    flushOutbox,
    pullRemote,
    syncNow,
    exportBackup,
    importBackup,
    clearAllLocal,
  };
}
