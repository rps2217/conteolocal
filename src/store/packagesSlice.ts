import type { ManifestShipment, OutboxItem, PackageScan } from '../types';
import { pushChanges } from '../lib/api';
import { normalizeCode } from '../lib/barcode';
import { dbCount, dbPut, dbPutMany, metaSet } from '../lib/db';
import { uid } from '../lib/ids';
import {
  buildManifestByShipmentMap,
  formatPackageDateParts,
  parsePackageBarcode,
  resolvePackageParts,
} from '../lib/packages';
import { canDeleteSession } from '../lib/permissions';
import {
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
} from '../lib/storage';
import { toast } from '../lib/toast';
import { findUnlinkedOpenSessionForShipment } from './sessionsSlice';
import type { StoreHost } from './types';

export function extractPackageKeys(pkg: PackageScan): string[] {
  const parts = resolvePackageParts(pkg);
  const keys: string[] = [];
  if (parts.shipment) keys.push(`s:${parts.shipment}`);
  if (parts.orderNumber) keys.push(`o:${parts.orderNumber.replace(/\D+/g, '')}`);
  if (parts.containerCode) {
    const clean = parts.containerCode.replace(/\D+/g, '');
    if (clean.length >= 18) keys.push(`c:${clean}`);
  }
  return keys;
}

export async function recordPackageScan(
  host: StoreHost,
  rawBarcode: string,
): Promise<PackageScan | null> {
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
  await host.enqueueOutbox('package', pkg.id, pkg);
  host.set({ packages: [...host.getState().packages, pkg] });
  host.scheduleQuickPackageSync();
  host.schedulePackageAutoPipeline('scan', extractPackageKeys(pkg));

  const parts = resolvePackageParts(pkg);
  if (parts.shipment) {
    try {
      const current = host.getState();
      const manifest = buildManifestByShipmentMap(current.manifests).get(parts.shipment);
      const matchedSession = findUnlinkedOpenSessionForShipment({
        shipment: parts.shipment,
        manifest,
        sessions: current.sessions,
        sessionTransferMeta: current.sessionTransferMeta,
      });
      if (matchedSession) {
        const linked = await host.linkSessionToShipment(matchedSession.id, {
          shipment: parts.shipment,
          reference: manifest?.reference,
          manifestNumber: manifest?.manifestNumber,
        });
        if (linked) {
          toast.success(
            'Envío vinculado al conteo abierto',
            `«${linked.name}» (#${linked.code}) quedó enlazado al envío ${parts.shipment}.`,
          );
        }
      }
    } catch {
      // No bloquear la lectura de bultos si falla la vinculación automática.
    }
  }

  return pkg;
}

export async function linkContainerToPackage(
  host: StoreHost,
  packageId: string,
  rawContainer: string,
): Promise<PackageScan | null> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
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
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
  host.schedulePackageAutoPipeline('container', extractPackageKeys(updated));
  return updated;
}

export async function attachCarrierBarcodeToPackage(
  host: StoreHost,
  packageId: string,
  rawCarrier: string,
): Promise<PackageScan | null> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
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
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
  host.schedulePackageAutoPipeline('carrier', extractPackageKeys(updated));
  return updated;
}

export async function linkOrderToPackage(
  host: StoreHost,
  packageId: string,
  rawOrder: string,
): Promise<PackageScan | null> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
  if (!existing) return null;
  const parsed = parsePackageBarcode(normalizeCode(rawOrder));
  const orderNumber = parsed.orderNumber || parsed.raw;
  if (!orderNumber) return null;
  const updated: PackageScan = { ...existing, orderNumber };
  await dbPut('packages', updated);
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
  host.schedulePackageAutoPipeline('order', extractPackageKeys(updated));
  return updated;
}

export async function unlinkContainerFromPackage(
  host: StoreHost,
  packageId: string,
): Promise<PackageScan | null> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
  if (!existing || !existing.containerCode) return null;
  // Si el código principal era el mismo contenedor (lectura solo Knop), no se quita porque quedaría vacío.
  if (parsePackageBarcode(existing.barcode).kind === 'container') return null;
  const { containerCode: _removed, ...rest } = existing;
  const updated: PackageScan = rest;
  await dbPut('packages', updated);
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
  return updated;
}

export async function unlinkOrderFromPackage(
  host: StoreHost,
  packageId: string,
): Promise<PackageScan | null> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
  if (!existing || !existing.orderNumber) return null;
  // Si el código principal era solo la orden, no se quita porque quedaría vacío.
  if (parsePackageBarcode(existing.barcode).kind === 'order') return null;
  const { orderNumber: _removed, ...rest } = existing;
  const updated: PackageScan = rest;
  await dbPut('packages', updated);
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
  return updated;
}

export async function softDeletePackageScan(
  host: StoreHost,
  packageId: string,
): Promise<void> {
  const packages = host.getState().packages;
  const existing = packages.find((item) => item.id === packageId && !item.deletedAt);
  if (!existing) return;
  const updated: PackageScan = { ...existing, deletedAt: Date.now() };
  await dbPut('packages', updated);
  await host.enqueueOutbox('package', updated.id, updated);
  host.set({
    packages: packages.map((item) => (item.id === packageId ? updated : item)),
  });
  host.scheduleQuickPackageSync();
}

export async function softDeletePackageBatch(
  host: StoreHost,
  packageIds: string[],
): Promise<number> {
  const state = host.getState();
  if (!canDeleteSession(state.config.role)) {
    throw new Error('Solo un administrador puede eliminar lotes de bultos.');
  }
  const idSet = new Set(packageIds.filter(Boolean));
  if (idSet.size === 0) return 0;

  const now = Date.now();
  const updatedById = new Map<string, PackageScan>();
  for (const item of state.packages) {
    if (!item.deletedAt && idSet.has(item.id)) {
      updatedById.set(item.id, { ...item, deletedAt: now });
    }
  }
  if (updatedById.size === 0) return 0;

  const updatedList = [...updatedById.values()];
  await dbPutMany('packages', updatedList);

  let outboxCount = state.outboxCount;
  if (!state.config.demo) {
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

  host.set({
    packages: state.packages.map((item) => updatedById.get(item.id) ?? item),
    outboxCount,
  });
  host.scheduleQuickPackageSync();
  return updatedList.length;
}

export async function importManifestShipments(
  host: StoreHost,
  entries: ManifestShipment[],
): Promise<number> {
  if (entries.length === 0) return 0;
  const state = host.getState();
  const now = Date.now();
  const byId = new Map(state.manifests.map((item) => [item.id, item]));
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
  let outboxCount = state.outboxCount;
  if (!state.config.demo) {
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
  host.set({
    manifests: [...byId.values()],
    outboxCount,
  });
  host.scheduleQuickPackageSync();

  try {
    const afterState = host.getState();
    const scannedShipments = new Set<string>();
    for (const item of afterState.packages) {
      if (item.deletedAt) continue;
      const ship = resolvePackageParts(item).shipment;
      if (ship) scannedShipments.add(ship);
    }
    const manifestMap = buildManifestByShipmentMap(afterState.manifests);
    const checkedShipments = new Set<string>();
    for (const entry of changed) {
      if (!entry.shipment || checkedShipments.has(entry.shipment)) continue;
      checkedShipments.add(entry.shipment);
      if (!scannedShipments.has(entry.shipment)) continue;
      const manifest = manifestMap.get(entry.shipment);
      const latest = host.getState();
      const matchedSession = findUnlinkedOpenSessionForShipment({
        shipment: entry.shipment,
        manifest,
        sessions: latest.sessions,
        sessionTransferMeta: latest.sessionTransferMeta,
      });
      if (matchedSession) {
        await host.linkSessionToShipment(matchedSession.id, {
          shipment: entry.shipment,
          reference: manifest?.reference,
          manifestNumber: manifest?.manifestNumber,
        });
      }
    }
  } catch {
    // No bloquear la importación de manifiestos si falla el cruce retroactivo.
  }

  return changed.length;
}

export async function softDeleteManifestBatch(
  host: StoreHost,
  manifestNumber: string,
): Promise<number> {
  const state = host.getState();
  if (!canDeleteSession(state.config.role)) {
    throw new Error('Solo un administrador puede eliminar manifiestos.');
  }
  const now = Date.now();
  const targets = state.manifests
    .filter((item) => !item.deletedAt && item.manifestNumber === manifestNumber)
    .map((item) => ({ ...item, deletedAt: now }));
  if (targets.length === 0) return 0;
  await dbPutMany('manifests', targets);
  const updatedIds = new Set(targets.map((t) => t.id));
  let outboxCount = state.outboxCount;
  if (!state.config.demo) {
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
  host.set({
    manifests: state.manifests.map((item) =>
      updatedIds.has(item.id) ? { ...item, deletedAt: now } : item,
    ),
    outboxCount,
  });
  host.scheduleQuickPackageSync();
  return targets.length;
}

export async function saveAndSyncManifestSenders(
  host: StoreHost,
  raw: string | string[],
  requireWord?: boolean,
): Promise<{ senders: string[]; query: string; updated: boolean; syncedRemote: boolean }> {
  const state = host.getState();
  const senders = parseManifestSenders(raw);
  const resolvedRequireWord =
    requireWord !== undefined ? requireWord : Boolean(state.config.manifestRequireWord);
  if (senders.length === 0) {
    const current = parseManifestSenders(
      state.config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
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
    state.config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
  );
  const changed =
    JSON.stringify(senders) !== JSON.stringify(prevSenders) ||
    Boolean(state.config.manifestRequireWord) !== resolvedRequireWord ||
    (state.config.gmailManifestQuery ?? '').trim() !== query;

  host.updateConfig({
    manifestEmailSenders: senders,
    manifestRequireWord: resolvedRequireWord,
    gmailManifestQuery: query,
  });

  if (!host.getState().config.demo) {
    await metaSet('pendingManifestSendersSync', true);
  }

  let syncedRemote = false;
  const { config, online } = host.getState();
  if (!config.demo && config.apiUrl && online && !host.getSyncing()) {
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
