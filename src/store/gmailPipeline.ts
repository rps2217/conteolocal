import type { AutoPipelineStatus, ManifestShipment } from '../types';
import { fetchGmailManifests, searchGmailMessages } from '../lib/api';
import { metaGet, metaSet } from '../lib/db';
import { buildDispatchManifestEntry } from '../lib/knopDispatchShared';
import { decodeBase64ToBytes } from '../lib/manifestText';
import {
  buildDispatchByContainerMap,
  buildDispatchByOrderMap,
  buildManifestByShipmentMap,
  extractReferenceSearchTokens,
  findDispatchForPackage,
  resolvePackageParts,
} from '../lib/packages';
import {
  buildTransferGmailQuery,
  collectPendingTransferTokens,
  matchTransferToTokens,
  mergePreloadedTransfers,
  parseStockTransferMessage,
  type ParsedStockTransfer,
} from '../lib/stockTransferEmail';
import { DEFAULT_KNOP_DISPATCH_SENDER, buildGmailDispatchQuery } from '../lib/storage';
import { extractPackageKeys } from './packagesSlice';
import { getErrorMessage, type StoreHost } from './types';

export interface GmailPipelineController {
  isAutoPipelineRunning: () => boolean;
  syncOrderDispatchesFromGmail: StoreHost['syncOrderDispatchesFromGmail'];
  savePreloadedTransfers: StoreHost['savePreloadedTransfers'];
  schedulePackageAutoPipeline: StoreHost['schedulePackageAutoPipeline'];
  runPackageAutoPipeline: StoreHost['runPackageAutoPipeline'];
}

export function createGmailPipelineController(host: StoreHost): GmailPipelineController {
  let autoPipelineTimer: number | null = null;
  let autoPipelineRunning = false;
  let autoPipelineDirty = false;
  let autoPipelineCoveredKeys = new Set<string>();
  let bridgeMissingMessagesAction = false;
  let lastManifestAutoPollAt = 0;

  const clearAutoPipelineTimer = (): void => {
    if (autoPipelineTimer !== null) {
      window.clearTimeout(autoPipelineTimer);
      autoPipelineTimer = null;
    }
  };

  const setAutoPipelineStatus = (
    patch: Omit<AutoPipelineStatus, 'updatedAt'> & { updatedAt?: number },
  ): void => {
    host.set({
      autoPipelineStatus: {
        ...patch,
        updatedAt: patch.updatedAt ?? Date.now(),
      },
    });
  };

  const syncOrderDispatchesFromGmail: StoreHost['syncOrderDispatchesFromGmail'] = async (
    options = {},
  ) => {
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
    const { config, online, packages, manifests } = host.getState();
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
      for (const pkg of packages) {
        if (pkg.deletedAt) continue;
        const parts = resolvePackageParts(pkg);
        addNormalizedOrder(parts.orderNumber);
        addNormalizedContainer(parts.containerCode);
      }
    }

    const allOrders = [...activeOrders];
    const existingDispatchByOrder = buildDispatchByOrderMap(manifests);
    const existingDispatchByContainer = buildDispatchByContainerMap(manifests);
    const dispatchCooldownMs = 10 * 60_000;
    const nowMs = Date.now();
    const useCooldown = Boolean(options.useCooldown) && !options.includeMatched;
    const storedCheckedDispatch = useCooldown
      ? await metaGet<Record<string, number>>('checkedDispatchTokens', {})
      : {};
    const checkedDispatchTokens: Record<string, number> = { ...(storedCheckedDispatch ?? {}) };
    const isOnCooldown = (key: string) =>
      useCooldown &&
      (checkedDispatchTokens[key] ?? 0) > 0 &&
      nowMs - (checkedDispatchTokens[key] ?? 0) < dispatchCooldownMs;

    const pendingOrders = options.includeMatched
      ? allOrders
      : allOrders.filter((orderNum) => {
          const existing = existingDispatchByOrder.get(orderNum);
          if (existing && existing.reference) return false;
          return !isOnCooldown(`o:${orderNum}`);
        });
    const pendingContainers = options.includeMatched
      ? [...activeContainers]
      : [...activeContainers].filter((container) => {
          const existing = existingDispatchByContainer.get(container);
          if (existing && existing.reference) return false;
          return !isOnCooldown(`c:${container}`);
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
            ? `Las ${allOrders.length} orden(es) pistoleadas ya tienen factura vinculada o se consultaron hace poco.`
            : 'Los contenedores SSCC pistoleados ya tienen factura vinculada o se consultaron hace poco.',
      };
    }

    const lookbackDays = options.days ?? (useCooldown ? 30 : 90);
    const maxBatches = Math.max(1, options.maxBatches ?? (useCooldown ? 2 : 6));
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
      : manifests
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
        for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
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

      if (!options.includeMatched && (pendingOrders.length > 0 || pendingContainers.length > 0)) {
        const stamp = Date.now();
        for (const orderNum of pendingOrders) checkedDispatchTokens[`o:${orderNum}`] = stamp;
        for (const container of pendingContainers) checkedDispatchTokens[`c:${container}`] = stamp;
        const trimmedChecked = Object.entries(checkedDispatchTokens)
          .sort(([, a], [, b]) => b - a)
          .slice(0, 200);
        await metaSet('checkedDispatchTokens', Object.fromEntries(trimmedChecked));
      }

      const entriesAdded = await host.importManifestEntries(matchedEntries);
      let syncedToSheets = false;
      let missingManifestsBackend = false;
      if (entriesAdded > 0 && !host.getSyncing() && config.apiUrl) {
        try {
          const flushRes = await host.flushOutbox(true);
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
  };

  const savePreloadedTransfers: StoreHost['savePreloadedTransfers'] = async (
    incoming,
    matchedTokens = [],
  ) => {
    if (incoming.length === 0) return 0;
    const prevTransfers = host.getState().preloadedTransfers;
    const prevCount = Object.keys(prevTransfers).length;
    const merged = mergePreloadedTransfers(prevTransfers, incoming, {
      matchedTokens,
    });
    await metaSet('preloadedStockTransfers', merged);
    host.set({ preloadedTransfers: merged });
    const nextCount = Object.keys(merged).length;
    return Math.max(0, nextCount - prevCount);
  };

  const schedulePackageAutoPipeline: StoreHost['schedulePackageAutoPipeline'] = (
    _reason = 'scan',
    keys,
  ) => {
    const { config, online } = host.getState();
    if (config.autoPipelineOnScan === false) return;
    if (!config.gmailManifestsEnabled || !(config.gmailBridgeUrl ?? '').trim()) return;
    if (config.demo || !online) return;

    if (autoPipelineRunning) {
      // Solo reagendar si apareció un envío, orden o contenedor nuevo (no caja 2, 3, 4 del mismo envío).
      const hasNewKey =
        !keys || keys.length === 0 || keys.some((k) => !autoPipelineCoveredKeys.has(k));
      if (hasNewKey) {
        autoPipelineDirty = true;
      }
      return;
    }

    clearAutoPipelineTimer();
    setAutoPipelineStatus({
      phase: 'waiting',
      message: 'En espera para cruzar manifiestos, facturas y guías…',
      manifestsAdded: 0,
      dispatchesAdded: 0,
      guidesPreloaded: 0,
      needsBridgeUpgrade: bridgeMissingMessagesAction || undefined,
    });
    autoPipelineTimer = window.setTimeout(() => {
      autoPipelineTimer = null;
      void runPackageAutoPipeline();
    }, 3500);
  };

  const runPackageAutoPipeline: StoreHost['runPackageAutoPipeline'] = async (options = {}) => {
    const { config, online } = host.getState();
    if (!options.force && config.autoPipelineOnScan === false) return;
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!config.gmailManifestsEnabled || !bridgeUrl || config.demo || !online) return;

    if (autoPipelineRunning) {
      autoPipelineDirty = true;
      return;
    }

    clearAutoPipelineTimer();
    autoPipelineRunning = true;
    autoPipelineDirty = false;
    autoPipelineCoveredKeys = new Set<string>();
    for (const pkg of host.getState().packages) {
      if (pkg.deletedAt) continue;
      for (const k of extractPackageKeys(pkg)) {
        autoPipelineCoveredKeys.add(k);
      }
    }

    let manifestsAdded = 0;
    let dispatchesAdded = 0;
    let guidesPreloaded = 0;
    let needsBridgeUpgrade = bridgeMissingMessagesAction;
    const errors: string[] = [];

    try {
      // 1) Manifiestos de CorreosChile nuevos o no procesados (ventana corta en modo automático)
      const manifestMap = buildManifestByShipmentMap(host.getState().manifests);
      const hasUnmatchedShipment = host.getState().packages.some((pkg) => {
        if (pkg.deletedAt) return false;
        const parts = resolvePackageParts(pkg);
        return Boolean(parts.shipment && !manifestMap.has(parts.shipment));
      });
      const lastStoredManifestCheck = await metaGet<number>('gmailManifestCheckedAt', 0);
      const lastManifestPoll = Math.max(lastManifestAutoPollAt, lastStoredManifestCheck);
      const manifestCooldownMs = hasUnmatchedShipment ? 60_000 : 5 * 60_000;

      if (options.force || Date.now() - lastManifestPoll >= manifestCooldownMs) {
        lastManifestAutoPollAt = Date.now();
        setAutoPipelineStatus({
          phase: 'manifests',
          message: 'Descargando y analizando manifiestos nuevos…',
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
        const manifestRes = await host.syncManifestsFromGmail({
          silent: true,
          days: options.force ? 60 : 14,
          maxBatches: options.force ? 15 : 3,
          onProgress: (status) => {
            setAutoPipelineStatus({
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

      // 2) Avisos de despacho / facturas Knop (aclientes@knop.cl) con cooldown por orden/contenedor
      const currentAfterManifest = host.getState();
      const dispatchByOrder = buildDispatchByOrderMap(currentAfterManifest.manifests);
      const dispatchByContainer = buildDispatchByContainerMap(currentAfterManifest.manifests);
      const checkedDispatchTokens = options.force
        ? {}
        : (await metaGet<Record<string, number>>('checkedDispatchTokens', {})) ?? {};
      const dispatchCooldownMs = 10 * 60_000;
      const nowForDispatch = Date.now();
      const hasPendingDispatch = currentAfterManifest.packages.some((pkg) => {
        if (pkg.deletedAt) return false;
        const parts = resolvePackageParts(pkg);
        if (!parts.orderNumber && !parts.containerCode) return false;
        const existing = findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer);
        if (existing && existing.reference) return false;
        if (options.force) return true;
        const ordKey = parts.orderNumber ? `o:${parts.orderNumber.replace(/\D+/g, '')}` : '';
        const contKey = parts.containerCode ? `c:${parts.containerCode.replace(/\D+/g, '')}` : '';
        const ordFresh = ordKey
          ? nowForDispatch - (checkedDispatchTokens[ordKey] ?? 0) >= dispatchCooldownMs
          : false;
        const contFresh = contKey
          ? nowForDispatch - (checkedDispatchTokens[contKey] ?? 0) >= dispatchCooldownMs
          : false;
        return ordFresh || contFresh;
      });

      if (options.force || hasPendingDispatch) {
        setAutoPipelineStatus({
          phase: 'dispatches',
          message: 'Buscando facturas y avisos de despacho…',
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
        const dispatchRes = await syncOrderDispatchesFromGmail({
          useCooldown: !options.force,
          days: options.force ? 90 : 30,
          maxBatches: options.force ? 6 : 2,
          onProgress: (status) => {
            setAutoPipelineStatus({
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

      // 3) Precarga automática de guías de Transferencia de Stock en UNA sola consulta OR
      if (!bridgeMissingMessagesAction || options.force) {
        const currentAfterDispatch = host.getState();
        const storedChecked = await metaGet<Record<string, number>>('checkedTransferTokens', {});
        const checkedTokens: Record<string, number> = { ...(storedChecked ?? {}) };
        const knownSessionTokens: string[] = [];
        for (const meta of Object.values(currentAfterDispatch.sessionTransferMeta)) {
          if (meta.guideNumber)
            knownSessionTokens.push(...extractReferenceSearchTokens(meta.guideNumber));
          if (meta.baseDocument)
            knownSessionTokens.push(...extractReferenceSearchTokens(meta.baseDocument));
          if (meta.reference) knownSessionTokens.push(...extractReferenceSearchTokens(meta.reference));
        }
        const pendingTokens = collectPendingTransferTokens(
          currentAfterDispatch.packages,
          currentAfterDispatch.manifests,
          currentAfterDispatch.preloadedTransfers,
          checkedTokens,
          {
            maxTokens: 8,
            missingCooldownMs: 10 * 60_000,
            force: options.force,
            knownTokens: knownSessionTokens,
          },
        );

        if (pendingTokens.length > 0) {
          const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };
          const q = buildTransferGmailQuery(pendingTokens);
          if (q) {
            setAutoPipelineStatus({
              phase: 'guides',
              message:
                pendingTokens.length === 1
                  ? `Precargando guía ${pendingTokens[0]}…`
                  : `Precargando ${pendingTokens.length} guías en una consulta…`,
              manifestsAdded,
              dispatchesAdded,
              guidesPreloaded,
              needsBridgeUpgrade: needsBridgeUpgrade || undefined,
            });
            try {
              const res = await searchGmailMessages(connection, {
                q,
                days: 90,
                limit: Math.min(20, Math.max(8, pendingTokens.length * 3)),
              });
              const parsed = res.items
                .map((item) => parseStockTransferMessage(item))
                .filter((item): item is ParsedStockTransfer => item !== null);
              if (parsed.length > 0) {
                const latestPreloaded = host.getState().preloadedTransfers;
                const prevCount = Object.keys(latestPreloaded).length;
                let merged = latestPreloaded;
                for (const transfer of parsed) {
                  const matched = matchTransferToTokens(transfer, pendingTokens);
                  merged = mergePreloadedTransfers(merged, [transfer], {
                    matchedTokens: matched,
                  });
                }
                await metaSet('preloadedStockTransfers', merged);
                host.set({ preloadedTransfers: merged });
                const added = Math.max(0, Object.keys(merged).length - prevCount);
                guidesPreloaded += added > 0 ? added : parsed.length;
              }
              const stamp = Date.now();
              for (const token of pendingTokens) {
                checkedTokens[token] = stamp;
              }
              const trimmed = Object.entries(checkedTokens)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 200);
              await metaSet('checkedTransferTokens', Object.fromEntries(trimmed));
              bridgeMissingMessagesAction = false;
              needsBridgeUpgrade = false;
            } catch (err) {
              const msg = getErrorMessage(err);
              if (/no soportada|unsupported|gmail_messages/i.test(msg)) {
                bridgeMissingMessagesAction = true;
                needsBridgeUpgrade = true;
              } else {
                errors.push(msg);
              }
            }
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
        summaryParts.push(
          `${guidesPreloaded} guía${guidesPreloaded === 1 ? '' : 's'} precargada${guidesPreloaded === 1 ? '' : 's'}`,
        );
      }

      if (errors.length > 0 && summaryParts.length === 0) {
        setAutoPipelineStatus({
          phase: 'error',
          message: errors[0],
          manifestsAdded,
          dispatchesAdded,
          guidesPreloaded,
          needsBridgeUpgrade: needsBridgeUpgrade || undefined,
        });
      } else {
        setAutoPipelineStatus({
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
      autoPipelineRunning = false;
      const latest = host.getState();
      if (autoPipelineDirty && latest.config.autoPipelineOnScan !== false && latest.online) {
        autoPipelineDirty = false;
        window.setTimeout(() => void runPackageAutoPipeline(), 1200);
      }
    }
  };

  return {
    isAutoPipelineRunning: () => autoPipelineRunning,
    syncOrderDispatchesFromGmail,
    savePreloadedTransfers,
    schedulePackageAutoPipeline,
    runPackageAutoPipeline,
  };
}
