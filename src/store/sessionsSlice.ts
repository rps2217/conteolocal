import type {
  CatalogProduct,
  CountEvent,
  CountSession,
  ManifestShipment,
  StockMovement,
} from '../types';
import { archiveSession as archiveSessionApi, fetchSessionByCode, searchGmailMessages } from '../lib/api';
import { buildReconciliation } from '../lib/aggregation';
import { buildCatalogIndex, findProductByCode, normalizeCode } from '../lib/barcode';
import { dbPut, dbPutMany, metaSet } from '../lib/db';
import { deviceId, normalizeJoinCode, sessionCode, uid } from '../lib/ids';
import { extractReferenceSearchTokens, parsePackageBarcode } from '../lib/packages';
import { canCloseSession, canDeleteSession } from '../lib/permissions';
import {
  buildTransferGmailQuery,
  matchTransferToTokens,
  parseStockTransferMessage,
  type ParsedStockTransfer,
} from '../lib/stockTransferEmail';
import {
  createSnapshotFromTransfers,
  extractTransferHeaderFromSession,
  mergeSessionTransferSnapshot,
  type SessionTransferSnapshot,
} from '../lib/thermalCountTicket';
import { toast } from '../lib/toast';
import {
  getErrorMessage,
  type CountInput,
  type CreateSessionInput,
  type CreateTransferSessionInput,
  type MovementInput,
  type StoreHost,
} from './types';

function computeSkuQty(events: CountEvent[], sessionId: string, sku: string): number {
  return events.reduce(
    (sum, event) =>
      event.sessionId === sessionId && event.sku === sku ? sum + event.delta : sum,
    0,
  );
}

export async function createNewSession(
  host: StoreHost,
  input: CreateSessionInput,
): Promise<CountSession> {
  const { config, products, sessions } = host.getState();
  const scope = input.scope.trim();
  const matches = scope
    ? products.filter((product) => {
        const hay = `${product.category ?? ''} ${product.location ?? ''} ${product.provider ?? ''}`
          .toLowerCase();
        return hay.includes(scope.toLowerCase());
      })
    : products;

  const expected: Record<string, number> = {};
  let expectedTotal = 0;
  let hasTheoretical = false;
  for (const product of matches) {
    expected[product.sku] = product.expectedQty;
    expectedTotal += product.expectedQty;
    if (product.hasStock || product.expectedQty !== 0) hasTheoretical = true;
  }

  const now = Date.now();
  const session: CountSession = {
    id: uid('ses_'),
    code: sessionCode(sessions.map((item) => item.code)),
    name: input.name.trim() || 'Conteo general',
    mode: input.mode,
    status: 'open',
    location: input.location.trim(),
    notes: input.notes.trim(),
    createdAt: now,
    createdBy: config.userName.trim() || 'Operador',
    updatedAt: now,
    expected,
    expectedTotal,
    hasTheoretical,
    scopeLabel: scope || 'Todo el catálogo',
  };
  await host.persistSession(session);
  if (input.trackExpiry !== undefined) {
    await host.setSessionExpiryEnabled(session.id, input.trackExpiry);
  }
  return session;
}

export async function createRecountFromSession(
  host: StoreHost,
  sourceSessionId: string,
): Promise<CountSession> {
  const { config, products, sessions, events, movements } = host.getState();
  const source = sessions.find((item) => item.id === sourceSessionId);
  if (!source) throw new Error('La sesión original no existe.');
  const recon = buildReconciliation({
    session: source,
    products,
    events: events.filter((event) => event.sessionId === sourceSessionId),
    movements: movements.filter((movement) => movement.sessionId === sourceSessionId),
  });
  const discrepancyRows = recon.rows.filter(
    (row) => row.status === 'faltante' || row.status === 'sobrante' || row.status === 'pendiente',
  );
  if (discrepancyRows.length === 0) {
    throw new Error('No hay diferencias ni SKUs pendientes para recontar.');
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
  await host.persistSession(recount);
  return recount;
}

export async function createTransferCountSession(
  host: StoreHost,
  input: CreateTransferSessionInput,
): Promise<CountSession> {
  const { config, products, sessions } = host.getState();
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
    host.set({ products: [...host.getState().products, ...newProducts] });
  }

  const now = Date.now();
  const first = guideList[0];
  const isMulti = guideList.length > 1;
  const guideNumbers = guideList.map((g) => g.guideNumber).filter(Boolean);
  const baseDocs = guideList.map((g) => g.baseDocument).filter(Boolean);

  const guideTag = isMulti
    ? guideNumbers.length > 0
      ? `${guideList.length} Guías (${guideNumbers.join(' + ')})`
      : `${guideList.length} Guías`
    : first.guideNumber
      ? `Guía ${first.guideNumber}`
      : '';
  const docTag = isMulti
    ? baseDocs.length > 0
      ? `Docs. ${baseDocs.join(', ')}`
      : ''
    : first.baseDocument
      ? `Doc. ${first.baseDocument}`
      : '';
  const shipTag = input.shipment?.trim() ? `Envío ${input.shipment.trim()}` : '';
  const refTag = input.reference?.trim() ? `Ref. ${input.reference.trim()}` : '';
  const defaultName =
    [guideTag, !isMulti && docTag ? docTag : '', !guideTag && !docTag ? shipTag : '']
      .filter(Boolean)
      .join(' · ') || 'Transferencia de Stock';

  const autoNotes = [
    first.originWarehouse ? `Origen: ${first.originWarehouse}` : '',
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

  const snapshot = createSnapshotFromTransfers(guideList, {
    shipment: input.shipment?.trim() || undefined,
    reference: input.reference?.trim() || undefined,
    manifestNumber: input.manifestNumber?.trim() || undefined,
    codeToSku,
  });
  await host.mergeAndPersistSessionTransferMeta({ [session.id]: snapshot });

  // Guardar sesión después del snapshot para que el primer push ya incluya transferMeta.
  await host.persistSession(session);
  if (input.trackExpiry !== undefined) {
    await host.setSessionExpiryEnabled(session.id, input.trackExpiry);
  }

  return session;
}

export async function mergeTransferMetaEntries(
  host: StoreHost,
  updates: Record<string, SessionTransferSnapshot>,
): Promise<boolean> {
  const entries = Object.entries(updates);
  if (entries.length === 0) return false;
  const nextAll: Record<string, SessionTransferSnapshot> = {
    ...host.getState().sessionTransferMeta,
  };
  let changed = false;
  for (const [sessionId, incoming] of entries) {
    if (!sessionId || !incoming) continue;
    const merged = mergeSessionTransferSnapshot(nextAll[sessionId], incoming);
    if (merged !== nextAll[sessionId]) {
      nextAll[sessionId] = merged;
      changed = true;
    }
  }
  if (!changed) return false;
  const trimmedEntries = Object.entries(nextAll)
    .sort(([, a], [, b]) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
    .slice(0, 150);
  const nextMeta = Object.fromEntries(trimmedEntries);
  await metaSet('sessionTransferMeta', nextMeta);
  host.set({ sessionTransferMeta: nextMeta });
  return true;
}

export async function hydrateSessionTransferMetaFromGmail(
  host: StoreHost,
  session: CountSession,
): Promise<{ ok: boolean; found: number; message?: string }> {
  const { config, online, products, sessionTransferMeta } = host.getState();
  const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
  if (!config.gmailManifestsEnabled || !bridgeUrl) {
    return { ok: false, found: 0, message: 'GmailBridge no está configurado en este equipo.' };
  }
  if (config.demo || !online) {
    return { ok: false, found: 0, message: 'Conéctate a internet para consultar Gmail.' };
  }

  const existing = sessionTransferMeta[session.id];
  const parsedHeader = extractTransferHeaderFromSession(session);
  const tokenSet = new Set<string>();
  const addToken = (raw?: string) => {
    for (const tok of extractReferenceSearchTokens(raw)) {
      if (tok.length >= 4) tokenSet.add(tok);
    }
  };
  addToken(existing?.guideNumber || parsedHeader.guideNumber);
  addToken(existing?.baseDocument || parsedHeader.baseDocument);
  addToken(existing?.reference || parsedHeader.reference);
  if (existing?.guides) {
    for (const g of existing.guides) {
      addToken(g.guideNumber);
      addToken(g.baseDocument);
    }
  }
  const tokens = [...tokenSet].slice(0, 8);
  if (tokens.length === 0) {
    return {
      ok: false,
      found: 0,
      message: 'Esta sesión no tiene N° de guía ni documento base para buscar en Gmail.',
    };
  }

  const q = buildTransferGmailQuery(tokens);
  if (!q) {
    return { ok: false, found: 0, message: 'No se pudo armar la búsqueda de Gmail.' };
  }

  try {
    const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };
    const res = await searchGmailMessages(connection, {
      q,
      days: 120,
      limit: Math.min(20, Math.max(8, tokens.length * 3)),
    });
    const parsed = res.items
      .map((item) => parseStockTransferMessage(item))
      .filter((item): item is ParsedStockTransfer => item !== null);
    const matched = parsed.filter((t) => matchTransferToTokens(t, tokens).length > 0);
    const selected = matched.length > 0 ? matched : [];
    if (selected.length === 0) {
      return {
        ok: true,
        found: 0,
        message: `No se encontró el correo de la guía (${tokens.join(', ')}) en Gmail.`,
      };
    }

    await host.savePreloadedTransfers(selected, tokens);

    const index = buildCatalogIndex(products);
    const codeToSku: Record<string, string> = {};
    for (const guide of selected) {
      for (const item of guide.items) {
        const cleanCode = normalizeCode(item.code).replace(/\s+/g, '');
        if (!cleanCode) continue;
        const foundProduct = findProductByCode(index, cleanCode);
        if (foundProduct) codeToSku[cleanCode] = foundProduct.sku;
      }
    }

    const snapshot = createSnapshotFromTransfers(selected, {
      shipment: existing?.shipment || parsedHeader.shipment || undefined,
      reference: existing?.reference || parsedHeader.reference || undefined,
      manifestNumber: existing?.manifestNumber || parsedHeader.manifestNumber || undefined,
      codeToSku,
    });

    await host.mergeAndPersistSessionTransferMeta({ [session.id]: snapshot });
    await host.enqueueOutbox('session', session.id, session);
    if (config.apiUrl && !host.getSyncing()) {
      void host.flushOutbox(true).catch(() => {});
    }
    return { ok: true, found: selected.length };
  } catch (error) {
    return { ok: false, found: 0, message: getErrorMessage(error) };
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeToken(haystack: string, token: string): boolean {
  if (!haystack || !token) return false;
  return new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(token)}(?:$|[^A-Z0-9])`, 'i').test(haystack);
}

export function cleanShipmentInput(raw: string): string {
  const clean = normalizeCode(raw);
  if (!clean) return '';
  const parsed = parsePackageBarcode(clean);
  if (parsed.shipment) return parsed.shipment;
  const digits = clean.replace(/\D+/g, '');
  if (/^\d{10,14}$/.test(digits)) return digits;
  return clean.replace(/\s+/g, '');
}

export function sessionHasShipmentLink(
  session: CountSession,
  snapshot?: SessionTransferSnapshot,
): boolean {
  if (snapshot?.shipment?.trim()) return true;
  const fullText = `${session.name} ${session.scopeLabel ?? ''} ${session.notes ?? ''}`;
  return /env[ií]o\s*:?\s*\d{10,14}/i.test(fullText);
}

export function buildLinkedSessionFields(
  session: CountSession,
  input: { shipment: string; reference?: string; manifestNumber?: string },
): { notes: string; scopeLabel: string } {
  const cleanShipment = cleanShipmentInput(input.shipment);
  const cleanReference = input.reference?.trim() ?? '';
  const cleanManifest = input.manifestNumber?.trim() ?? '';
  const baseScope = (session.scopeLabel ?? '').trim();
  const baseNotes = (session.notes ?? '').trim();

  const shipTag = cleanShipment ? `Envío ${cleanShipment}` : '';
  let scopeLabel = baseScope;
  if (shipTag && !containsWholeToken(scopeLabel, cleanShipment)) {
    scopeLabel = scopeLabel ? `${scopeLabel} · ${shipTag}` : shipTag;
  }

  const additions: string[] = [];
  if (shipTag && !containsWholeToken(baseNotes, cleanShipment)) {
    additions.push(shipTag);
  }
  if (
    cleanReference &&
    !extractReferenceSearchTokens(cleanReference).some((tok) => containsWholeToken(baseNotes, tok)) &&
    !baseNotes.toUpperCase().includes(cleanReference.toUpperCase())
  ) {
    additions.push(`Ref. ${cleanReference}`);
  }
  if (cleanManifest && !containsWholeToken(baseNotes, cleanManifest)) {
    additions.push(`Manifiesto: ${cleanManifest}`);
  }

  if (additions.length === 0) {
    return { notes: session.notes, scopeLabel: scopeLabel || session.scopeLabel || '' };
  }

  const suffix = additions.join(' · ');
  let notes = baseNotes ? `${baseNotes} · ${suffix}` : suffix;
  if (notes.length > 320 && baseNotes) {
    const available = Math.max(0, 320 - suffix.length - 3);
    const trimmedBase = available > 12 ? baseNotes.slice(0, available).trimEnd() : '';
    notes = trimmedBase ? `${trimmedBase} · ${suffix}` : suffix.slice(0, 320);
  }

  return { notes, scopeLabel };
}

export function buildLinkedTransferSnapshot(
  session: CountSession,
  existing: SessionTransferSnapshot | undefined,
  input: { shipment: string; reference?: string; manifestNumber?: string },
  now = Date.now(),
): SessionTransferSnapshot {
  const cleanShipment = cleanShipmentInput(input.shipment);
  const cleanReference = input.reference?.trim() ?? '';
  const cleanManifest = input.manifestNumber?.trim() ?? '';

  if (existing) {
    return {
      ...existing,
      shipment: cleanShipment,
      ...(cleanReference && !existing.reference ? { reference: cleanReference } : {}),
      ...(cleanManifest && !existing.manifestNumber ? { manifestNumber: cleanManifest } : {}),
      savedAt: Math.max(now, (existing.savedAt ?? 0) + 1),
    };
  }

  const header = extractTransferHeaderFromSession(session);
  return {
    guideNumber: header.guideNumber || '',
    baseDocument: header.baseDocument || '',
    transferDate: header.transferDate || '',
    originWarehouse: header.originWarehouse || '',
    destinationStore: header.destinationStore || '',
    operator: header.operator || '',
    status: '',
    shipment: cleanShipment,
    ...(cleanReference || header.reference
      ? { reference: cleanReference || header.reference }
      : {}),
    ...(cleanManifest || header.manifestNumber
      ? { manifestNumber: cleanManifest || header.manifestNumber }
      : {}),
    lines: [],
    savedAt: now,
  };
}

export function findUnlinkedOpenSessionForShipment(input: {
  shipment: string;
  manifest?: ManifestShipment;
  sessions: CountSession[];
  sessionTransferMeta: Record<string, SessionTransferSnapshot>;
}): CountSession | null {
  const cleanShipment = cleanShipmentInput(input.shipment);
  if (!cleanShipment) return null;

  const refTokens = extractReferenceSearchTokens(input.manifest?.reference).filter(
    (tok) => tok.length >= 4,
  );
  if (refTokens.length === 0) return null;

  const matches: CountSession[] = [];
  for (const session of input.sessions) {
    if (session.deletedAt || session.status !== 'open') continue;
    const meta = input.sessionTransferMeta[session.id];
    if (sessionHasShipmentLink(session, meta)) continue;

    const metaTokens = new Set<string>();
    const addMetaTokens = (raw?: string) => {
      for (const tok of extractReferenceSearchTokens(raw)) {
        if (tok.length >= 4) metaTokens.add(tok);
      }
    };
    addMetaTokens(meta?.guideNumber);
    addMetaTokens(meta?.baseDocument);
    addMetaTokens(meta?.reference);
    if (meta?.guides) {
      for (const g of meta.guides) {
        addMetaTokens(g.guideNumber);
        addMetaTokens(g.baseDocument);
      }
    }
    const haystack = `${session.name} ${session.scopeLabel ?? ''} ${session.notes ?? ''}`.toUpperCase();
    const matched = refTokens.some(
      (tok) => metaTokens.has(tok) || containsWholeToken(haystack, tok),
    );
    if (matched) matches.push(session);
  }

  return matches.length === 1 ? matches[0] : null;
}

export async function linkSessionToShipment(
  host: StoreHost,
  sessionId: string,
  input: { shipment: string; reference?: string; manifestNumber?: string },
): Promise<CountSession | null> {
  const cleanShipment = cleanShipmentInput(input.shipment);
  if (!cleanShipment) return null;

  const state = host.getState();
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session || session.deletedAt) return null;
  if (session.status === 'closed') {
    throw new Error('Reabre la sesión para vincular un envío.');
  }

  const existingMeta = state.sessionTransferMeta[session.id];
  const nextSnapshot = buildLinkedTransferSnapshot(session, existingMeta, {
    shipment: cleanShipment,
    reference: input.reference,
    manifestNumber: input.manifestNumber,
  });

  const { notes, scopeLabel } = buildLinkedSessionFields(session, {
    shipment: cleanShipment,
    reference: input.reference,
    manifestNumber: input.manifestNumber,
  });

  const snapshotChanged =
    existingMeta?.shipment !== nextSnapshot.shipment ||
    existingMeta?.reference !== nextSnapshot.reference ||
    existingMeta?.manifestNumber !== nextSnapshot.manifestNumber;
  const sessionChanged =
    notes !== session.notes || scopeLabel !== (session.scopeLabel ?? '');

  if (!snapshotChanged && !sessionChanged) {
    return session;
  }

  await host.mergeAndPersistSessionTransferMeta({ [session.id]: nextSnapshot });
  const updatedSession: CountSession = {
    ...session,
    notes,
    scopeLabel,
    updatedAt: Date.now(),
  };
  await host.persistSession(updatedSession);
  host.scheduleQuickPackageSync();
  return updatedSession;
}

export async function updateSkuReviewState(
  host: StoreHost,
  sessionId: string,
  sku: string,
  patch: { verified?: boolean; note?: string },
): Promise<void> {
  const currentAll = { ...host.getState().skuReviews };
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
  host.set({ skuReviews: currentAll });
}

export async function linkHallazgoToCatalogSku(
  host: StoreHost,
  sessionId: string,
  hallazgoSku: string,
  targetProduct: CatalogProduct,
): Promise<{ movedUnits: number; learnedCode: string | null }> {
  const state = host.getState();
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session || session.deletedAt) throw new Error('La sesión no existe.');
  if (session.status === 'closed') throw new Error('Reabre la sesión para vincular hallazgos.');
  const sessionEvents = state.events.filter(
    (event) => event.sessionId === sessionId && event.sku === hallazgoSku,
  );
  const counted = sessionEvents.reduce((sum, event) => sum + event.delta, 0);
  const rawBarcode =
    sessionEvents.find((event) => event.barcode)?.barcode ||
    hallazgoSku.replace(/^NC-/i, '').trim();
  if (rawBarcode) {
    await host.associateBarcode(targetProduct.sku, rawBarcode);
  }
  if (counted !== 0) {
    await host.addCount({
      sessionId,
      sku: hallazgoSku,
      skuName: `Hallazgo ${rawBarcode || hallazgoSku}`,
      barcode: rawBarcode,
      delta: -counted,
      kind: 'adjust',
      note: `Vinculado al SKU ${targetProduct.sku}`,
    });
    await host.addCount({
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

export async function recordCountEvent(
  host: StoreHost,
  input: CountInput,
): Promise<CountEvent | null> {
  const state = host.getState();
  const session = state.sessions.find((item) => item.id === input.sessionId);
  if (!session || session.deletedAt) throw new Error('La sesión no existe.');
  if (session.status === 'closed') throw new Error('La sesión está cerrada. Reábrela para contar.');
  const delta = Number(input.delta);
  if (!Number.isFinite(delta) || delta === 0) return null;
  if (Math.abs(delta) > 100_000) throw new Error('Cantidad fuera de rango.');
  if (delta < 0) {
    const current = computeSkuQty(state.events, input.sessionId, input.sku);
    if (current + delta < 0) {
      toast.warning(
        'Cantidad mínima alcanzada',
        `${input.skuName} ya está en ${current}. No se puede restar más.`,
      );
      return null;
    }
  }
  const config = state.config;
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
  await host.enqueueOutbox('count', event.id, event);
  host.set({ events: [...host.getState().events, event] });
  return event;
}

export async function setSessionSkuQuantity(
  host: StoreHost,
  sessionId: string,
  meta: { sku: string; skuName: string; barcode: string },
  target: number,
  note = 'Cantidad fijada manualmente',
): Promise<CountEvent | null> {
  if (!Number.isFinite(target) || target < 0) {
    toast.warning('Cantidad inválida', 'La cantidad física no puede ser negativa.');
    return null;
  }
  const current = computeSkuQty(host.getState().events, sessionId, meta.sku);
  const delta = target - current;
  if (delta === 0) return null;
  return host.addCount({
    sessionId,
    sku: meta.sku,
    skuName: meta.skuName,
    barcode: meta.barcode,
    delta,
    kind: 'adjust',
    note,
  });
}

export async function undoSessionLastEvent(
  host: StoreHost,
  sessionId: string,
): Promise<CountEvent | null> {
  const events = host.getState().events.filter((event) => event.sessionId === sessionId);
  if (events.length === 0) return null;
  const last = events.reduce((latest, event) =>
    event.createdAt >= latest.createdAt ? event : latest,
  );
  return host.addCount({
    sessionId,
    sku: last.sku,
    skuName: last.skuName,
    barcode: last.barcode,
    delta: -last.delta,
    kind: 'adjust',
    note: `Anula lectura ${last.id.slice(0, 10)}`,
  });
}

export async function reverseSessionEvent(
  host: StoreHost,
  sessionId: string,
  eventId: string,
): Promise<CountEvent | null> {
  const event = host
    .getState()
    .events.find((item) => item.id === eventId && item.sessionId === sessionId);
  if (!event) return null;
  return host.addCount({
    sessionId,
    sku: event.sku,
    skuName: event.skuName,
    barcode: event.barcode,
    delta: -event.delta,
    kind: 'adjust',
    note: `Anula lectura ${event.id.slice(0, 10)}`,
  });
}

export async function recordStockMovement(
  host: StoreHost,
  input: MovementInput,
): Promise<StockMovement | null> {
  const state = host.getState();
  const session = state.sessions.find((item) => item.id === input.sessionId);
  if (!session || session.deletedAt) throw new Error('La sesión no existe.');
  if (session.status === 'closed') throw new Error('La sesión está cerrada.');
  const delta = Number(input.delta);
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100_000) return null;
  const config = state.config;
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
  await host.enqueueOutbox('movement', movement.id, movement);
  host.set({ movements: [...host.getState().movements, movement] });
  return movement;
}

export async function updateSessionDetails(
  host: StoreHost,
  sessionId: string,
  patch: Partial<Pick<CountSession, 'name' | 'location' | 'notes' | 'mode' | 'status'>>,
): Promise<CountSession | null> {
  const state = host.getState();
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session) return null;
  if (patch.status !== undefined && !canCloseSession(state.config.role)) {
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
  await host.persistSession(next);
  return next;
}

export async function softDeleteSession(host: StoreHost, sessionId: string): Promise<void> {
  const state = host.getState();
  if (!canDeleteSession(state.config.role)) {
    throw new Error('Solo un administrador puede eliminar sesiones.');
  }
  const session = state.sessions.find((item) => item.id === sessionId);
  if (!session) return;
  const now = Date.now();
  await host.persistSession({ ...session, deletedAt: now, updatedAt: now });
}

export async function joinSessionByCode(
  host: StoreHost,
  rawCode: string,
): Promise<CountSession | null> {
  const code = normalizeJoinCode(rawCode);
  if (!code) return null;
  const state = host.getState();
  const local = state.sessions.find((session) => session.code === code && !session.deletedAt);
  if (local) return local;
  if (!state.config.apiUrl || state.config.demo) return null;
  try {
    await host.syncNow('join');
    const afterSync = host
      .getState()
      .sessions.find((session) => session.code === code && !session.deletedAt);
    if (afterSync) return afterSync;
    const remote = await fetchSessionByCode(
      { url: state.config.apiUrl, token: state.config.token },
      code,
    );
    if (!remote || remote.deletedAt) return null;
    const { transferMeta, ...cleanRemote } = remote;
    if (transferMeta) {
      await host.mergeAndPersistSessionTransferMeta({ [cleanRemote.id]: transferMeta });
    }
    await dbPut('sessions', cleanRemote);
    host.set({
      sessions: [
        ...host.getState().sessions.filter((s) => s.id !== cleanRemote.id),
        cleanRemote,
      ],
    });
    return cleanRemote;
  } catch (error) {
    toast.error('No se pudo unir a la sesión', getErrorMessage(error));
    return null;
  }
}

export async function archiveSessionToSheet(
  host: StoreHost,
  sessionId: string,
): Promise<{ rows: number; sheet: string }> {
  const { config, sessions, products, events, movements } = host.getState();
  if (!config.apiUrl || config.demo) {
    throw new Error('Conecta Google Sheets para archivar en la nube.');
  }
  const session = sessions.find((item) => item.id === sessionId);
  if (!session) throw new Error('Sesión no encontrada.');
  const reconciliation = buildReconciliation({
    session,
    products,
    events: events.filter((event) => event.sessionId === sessionId),
    movements: movements.filter((movement) => movement.sessionId === sessionId),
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
  host.set({ lastSyncAt: Date.now() });
  return result;
}
