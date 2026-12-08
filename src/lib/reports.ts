import type { CatalogProduct, CountEvent, CountSession, StockMovement } from '../types';
import { buildReconciliation } from './aggregation';
import { formatDateTime, safeFilename, toCsv } from './format';

export interface ReportData {
  sessions: CountSession[];
  products: CatalogProduct[];
  events: CountEvent[];
  movements: StockMovement[];
}

export function sessionReportCsv({ sessions, products, events, movements }: ReportData): string {
  const rows = sessions.map((session) => {
    const sessionEvents = events.filter((event) => event.sessionId === session.id);
    const sessionMovements = movements.filter((movement) => movement.sessionId === session.id);
    const summary = buildReconciliation({ session, products, events: sessionEvents, movements: sessionMovements }).summary;
    const lastAt = sessionEvents.reduce((max, event) => Math.max(max, event.createdAt), session.updatedAt);
    return [
      session.name, session.code, session.status === 'open' ? 'Abierta' : 'Cerrada', session.location,
      sessionEvents.length, sessionEvents.reduce((sum, event) => sum + event.delta, 0),
      new Set(sessionEvents.map((event) => event.sku)).size, summary.pendiente, summary.faltante,
      summary.sobrante, summary.hallazgo, sessionMovements.length, formatDateTime(lastAt),
    ];
  });
  return toCsv(
    ['Sesión', 'Código', 'Estado', 'Ubicación', 'Lecturas', 'Unidades', 'SKU', 'Pendientes', 'Faltantes', 'Sobrantes', 'Hallazgos', 'Movimientos', 'Última actividad'],
    rows,
  );
}

export function operatorReportCsv({ sessions, events, movements }: ReportData): string {
  const sessionIds = new Set(sessions.map((session) => session.id));
  const operators = new Map<string, { readings: number; units: number; sessions: Set<string>; movements: number }>();
  for (const event of events) {
    if (!sessionIds.has(event.sessionId)) continue;
    const name = event.userName || 'Operador';
    const current = operators.get(name) ?? { readings: 0, units: 0, sessions: new Set<string>(), movements: 0 };
    current.readings += 1;
    current.units += event.delta;
    current.sessions.add(event.sessionId);
    operators.set(name, current);
  }
  for (const movement of movements) {
    if (!sessionIds.has(movement.sessionId)) continue;
    const name = movement.userName || 'Operador';
    const current = operators.get(name) ?? { readings: 0, units: 0, sessions: new Set<string>(), movements: 0 };
    current.movements += 1;
    operators.set(name, current);
  }
  return toCsv(
    ['Operador', 'Lecturas', 'Unidades', 'Sesiones', 'Movimientos'],
    [...operators.entries()].sort((a, b) => b[1].readings - a[1].readings)
      .map(([name, item]) => [name, item.readings, item.units, item.sessions.size, item.movements]),
  );
}

export function dimensionReportCsv(dimension: 'location' | 'provider', { sessions, products, events, movements }: ReportData): string {
  const sessionIds = new Set(sessions.map((session) => session.id));
  const productsBySku = new Map(products.map((product) => [product.sku, product]));
  const groups = new Map<string, { readings: number; units: number; skus: Set<string>; sessions: Set<string>; movements: number }>();
  const label = dimension === 'location' ? 'Ubicación' : 'Proveedor';
  const getKey = (sku: string) => {
    const product = productsBySku.get(sku);
    const value = dimension === 'location' ? product?.location : product?.provider;
    return value?.trim() || `Sin ${dimension === 'location' ? 'ubicación' : 'proveedor'}`;
  };
  for (const event of events) {
    if (!sessionIds.has(event.sessionId)) continue;
    const key = getKey(event.sku);
    const current = groups.get(key) ?? { readings: 0, units: 0, skus: new Set<string>(), sessions: new Set<string>(), movements: 0 };
    current.readings += 1; current.units += event.delta; current.skus.add(event.sku); current.sessions.add(event.sessionId);
    groups.set(key, current);
  }
  for (const movement of movements) {
    if (!sessionIds.has(movement.sessionId)) continue;
    const key = getKey(movement.sku);
    const current = groups.get(key) ?? { readings: 0, units: 0, skus: new Set<string>(), sessions: new Set<string>(), movements: 0 };
    current.movements += 1;
    groups.set(key, current);
  }
  return toCsv(
    [label, 'Lecturas', 'Unidades contadas', 'SKU', 'Sesiones', 'Movimientos'],
    [...groups.entries()].sort((a, b) => b[1].units - a[1].units)
      .map(([name, item]) => [name, item.readings, item.units, item.skus.size, item.sessions.size, item.movements]),
  );
}

export function reportFilename(kind: 'sesiones' | 'operadores' | 'ubicaciones' | 'proveedores'): string {
  const date = safeFilename(new Date().toISOString().slice(0, 10));
  return `conteopro-reporte-${kind}-${date}.csv`;
}
