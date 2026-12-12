import type {
  CatalogProduct,
  CountEvent,
  CountSession,
  MovementKind,
  ReconciliationResult,
  ReconciliationRow,
  ReconciliationSummary,
  ReconStatus,
  StockMovement,
} from '../types';

export interface SkuTotal {
  sku: string;
  name: string;
  barcode: string;
  qty: number;
  events: number;
  lastAt: number;
  contributors: string[];
}

export function aggregateEvents(events: CountEvent[]): Map<string, SkuTotal> {
  const totals = new Map<string, SkuTotal>();
  for (const event of events) {
    const current = totals.get(event.sku) ?? {
      sku: event.sku,
      name: event.skuName || event.sku,
      barcode: event.barcode,
      qty: 0,
      events: 0,
      lastAt: 0,
      contributors: [],
    };
    current.qty += Number.isFinite(event.delta) ? event.delta : 0;
    current.events += 1;
    current.lastAt = Math.max(current.lastAt, event.createdAt);
    if (event.skuName) current.name = event.skuName;
    if (event.barcode) current.barcode = event.barcode;
    if (!current.contributors.includes(event.userName)) {
      current.contributors.push(event.userName);
    }
    totals.set(event.sku, current);
  }
  return totals;
}

export function aggregateMovements(movements: StockMovement[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const movement of movements) {
    const delta = Number.isFinite(movement.delta) ? movement.delta : 0;
    totals.set(movement.sku, (totals.get(movement.sku) ?? 0) + delta);
  }
  return totals;
}

export function sessionUnits(events: CountEvent[]): number {
  return events.reduce((sum, event) => sum + (Number.isFinite(event.delta) ? event.delta : 0), 0);
}

export function sessionSkuCount(events: CountEvent[]): number {
  return new Set(events.map((event) => event.sku)).size;
}

const STATUS_ORDER: Record<ReconStatus, number> = {
  faltante: 0,
  sobrante: 1,
  pendiente: 2,
  hallazgo: 3,
  ok: 4,
};

export function buildReconciliation(input: {
  session: CountSession;
  products: CatalogProduct[];
  events: CountEvent[];
  movements: StockMovement[];
}): ReconciliationResult {
  const { session, products, events, movements } = input;
  const productBySku = new Map(products.map((product) => [product.sku, product]));
  const eventTotals = aggregateEvents(events);
  const movementTotals = aggregateMovements(movements);
  const snapshot = session.expected ?? {};
  const skus = new Set<string>([
    ...Object.keys(snapshot),
    ...movementTotals.keys(),
    ...eventTotals.keys(),
  ]);

  const rows: ReconciliationRow[] = [];
  let expectedSkuCount = 0;
  let coveredExpectedSkuCount = 0;

  for (const sku of skus) {
    const inSnapshot = Object.prototype.hasOwnProperty.call(snapshot, sku);
    const expected = Number(snapshot[sku] ?? 0) || 0;
    const movementQty = movementTotals.get(sku) ?? 0;
    const effectiveExpected = expected + movementQty;
    const counted = eventTotals.get(sku)?.qty ?? 0;
    if (!inSnapshot && counted === 0 && movementQty === 0) continue;
    // Filas de snapshot con 0 esperado y 0 contado no aportan a la cuadratura.
    if (inSnapshot && expected === 0 && movementQty === 0 && counted === 0) continue;

    const product = productBySku.get(sku);
    const totals = eventTotals.get(sku);
    const diff = counted - effectiveExpected;
    let status: ReconStatus;
    if (!session.hasTheoretical) {
      status = counted !== 0 ? 'ok' : 'pendiente';
    } else if (!inSnapshot) {
      // Un SKU fuera del snapshot pero presente en el catálogo es un sobrante
      // físico; si no está en el catálogo, es un hallazgo.
      status = !product && counted !== 0 ? 'hallazgo' : diff === 0 ? 'ok' : 'sobrante';
    } else if (counted === 0 && effectiveExpected > 0) {
      status = 'pendiente';
    } else if (diff === 0) {
      status = 'ok';
    } else if (diff < 0) {
      status = 'faltante';
    } else {
      status = 'sobrante';
    }

    if (session.hasTheoretical && effectiveExpected > 0) {
      expectedSkuCount += 1;
      if (counted > 0) coveredExpectedSkuCount += 1;
    }

    rows.push({
      sku,
      name: product?.name ?? totals?.name ?? sku,
      barcode: product?.barcodes[0] ?? totals?.barcode ?? '',
      provider: product?.provider,
      category: product?.category,
      location: product?.location,
      expected,
      movements: movementQty,
      effectiveExpected,
      counted,
      diff,
      status,
      inSnapshot,
      events: totals?.events ?? 0,
      contributors: totals?.contributors ?? [],
      lastAt: totals?.lastAt ?? 0,
    });
  }

  rows.sort((a, b) => {
    const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (byStatus !== 0) return byStatus;
    return a.name.localeCompare(b.name, 'es');
  });

  const summary: ReconciliationSummary = {
    expectedUnits: rows.reduce((sum, row) => sum + row.effectiveExpected, 0),
    countedUnits: rows.reduce((sum, row) => sum + row.counted, 0),
    diffUnits: rows.reduce((sum, row) => sum + row.diff, 0),
    skuCount: rows.length,
    countedSkus: rows.filter((row) => row.events > 0).length,
    ok: rows.filter((row) => row.status === 'ok').length,
    faltante: rows.filter((row) => row.status === 'faltante').length,
    sobrante: rows.filter((row) => row.status === 'sobrante').length,
    pendiente: rows.filter((row) => row.status === 'pendiente').length,
    hallazgo: rows.filter((row) => row.status === 'hallazgo').length,
    coverage:
      expectedSkuCount > 0
        ? coveredExpectedSkuCount / expectedSkuCount
        : rows.length > 0
          ? summaryFallbackCoverage(rows)
          : 0,
    expectedSkus: expectedSkuCount,
  };

  return { rows, summary };
}

function summaryFallbackCoverage(rows: ReconciliationRow[]): number {
  const counted = rows.filter((row) => row.events > 0).length;
  return counted / Math.max(rows.length, 1);
}

export function filterReconciliation(
  rows: ReconciliationRow[],
  filter: 'todos' | ReconStatus | 'diferencias' | 'sin_contar',
  query = '',
  facets?: { provider?: string; location?: string },
): ReconciliationRow[] {
  const term = query.trim().toLowerCase();
  const providerFilter = facets?.provider?.trim() || '';
  const locationFilter = facets?.location?.trim() || '';
  return rows.filter((row) => {
    if (filter === 'diferencias' && (row.status === 'ok' || row.status === 'pendiente')) {
      return false;
    }
    if (filter === 'sin_contar' && row.status !== 'pendiente') return false;
    if (filter !== 'todos' && filter !== 'diferencias' && filter !== 'sin_contar') {
      if (row.status !== filter) return false;
    }
    if (providerFilter && (row.provider ?? '') !== providerFilter) return false;
    if (locationFilter && (row.location ?? '') !== locationFilter) return false;
    if (!term) return true;
    return `${row.sku} ${row.name} ${row.barcode} ${row.provider ?? ''} ${row.location ?? ''}`
      .toLowerCase()
      .includes(term);
  });
}

export function movementLabel(kind: MovementKind): string {
  if (kind === 'venta') return 'Venta';
  if (kind === 'ingreso') return 'Ingreso';
  return 'Ajuste';
}

export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}
