import type {
  CatalogProduct,
  CountEvent,
  CountSession,
  ReconciliationResult,
  SkuReview,
  StockMovement,
} from '../types';
import { buildReconciliation } from './aggregation';
import { formatDateTime, percent, safeFilename, toCsv } from './format';

export interface ReportData {
  sessions: CountSession[];
  products: CatalogProduct[];
  events: CountEvent[];
  movements: StockMovement[];
}

const STATUS_TEXT: Record<string, string> = {
  ok: 'Cuadra',
  faltante: 'Faltante',
  sobrante: 'Sobrante',
  pendiente: 'Pendiente',
  hallazgo: 'Hallazgo',
};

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

export async function exportReconciliationXlsx(
  session: CountSession,
  result: ReconciliationResult,
  reviews: Record<string, SkuReview> = {},
): Promise<void> {
  const XLSX = await import('xlsx');
  const { summary, rows } = result;
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['ConteoPro · Reporte de Cuadratura', ''],
    ['Sesión', session.name],
    ['Código', session.code],
    ['Estado', session.status === 'closed' ? 'Cerrada' : 'Abierta'],
    ['Modalidad', session.mode === 'blind' ? 'A ciegas' : 'Guiado'],
    ['Ubicación', session.location || '—'],
    ['Alcance', session.scopeLabel || 'Todo el catálogo'],
    ['Creada por', session.createdBy],
    ['Fecha de exportación', formatDateTime(Date.now())],
    ['', ''],
    ['Contado (unidades)', summary.countedUnits],
    ['Teórico ajustado (unidades)', session.hasTheoretical ? summary.expectedUnits : 0],
    ['Diferencia total', session.hasTheoretical ? summary.diffUnits : 0],
    ['Cobertura', session.hasTheoretical ? percent(summary.coverage) : '—'],
    ['SKU que cuadran', summary.ok],
    ['SKU faltantes', summary.faltante],
    ['SKU sobrantes', summary.sobrante],
    ['SKU pendientes', summary.pendiente],
    ['Hallazgos no catalogados', summary.hallazgo],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 30 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumen');

  const tableHeader = [
    'SKU',
    'Producto',
    'Código de barras',
    'Proveedor',
    'Ubicación',
    'Teórico',
    'Movimientos',
    'Teórico ajustado',
    'Contado',
    'Diferencia',
    'Estado',
    'Verificado',
    'Observación',
    'Operarios',
    'Última lectura',
  ];

  const toSheetRow = (row: ReconciliationResult['rows'][number]) => {
    const rev = reviews[row.sku];
    return [
      row.sku,
      row.name,
      row.barcode,
      row.provider ?? '',
      row.location ?? '',
      session.hasTheoretical ? row.expected : '',
      row.movements,
      session.hasTheoretical ? row.effectiveExpected : '',
      row.counted,
      session.hasTheoretical ? row.diff : '',
      STATUS_TEXT[row.status] ?? row.status,
      rev?.verified ? 'Sí' : 'No',
      rev?.note ?? '',
      row.contributors.join(', '),
      row.lastAt ? formatDateTime(row.lastAt) : '',
    ];
  };

  const wsAll = XLSX.utils.aoa_to_sheet([tableHeader, ...rows.map(toSheetRow)]);
  wsAll['!cols'] = [
    { wch: 16 },
    { wch: 38 },
    { wch: 18 },
    { wch: 22 },
    { wch: 18 },
    { wch: 10 },
    { wch: 12 },
    { wch: 16 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 11 },
    { wch: 28 },
    { wch: 22 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsAll, 'Cuadratura');

  const diffRows = rows.filter((row) => row.status !== 'ok');
  if (diffRows.length > 0) {
    const wsDiff = XLSX.utils.aoa_to_sheet([tableHeader, ...diffRows.map(toSheetRow)]);
    wsDiff['!cols'] = wsAll['!cols'];
    XLSX.utils.book_append_sheet(wb, wsDiff, 'Diferencias');
  }

  XLSX.writeFile(wb, `${safeFilename(session.name)}-cuadratura.xlsx`);
}

export async function exportSessionsXlsx(data: ReportData): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const parseCsvRows = (csv: string) =>
    csv
      .replace(/^\ufeff/, '')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const cols: string[] = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i];
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else if (ch === '"') {
            inQuotes = !inQuotes;
          } else if (ch === ',' && !inQuotes) {
            cols.push(cur);
            cur = '';
          } else {
            cur += ch;
          }
        }
        cols.push(cur);
        return cols;
      });

  const sheets: Array<[string, string]> = [
    ['Sesiones', sessionReportCsv(data)],
    ['Operadores', operatorReportCsv(data)],
    ['Ubicaciones', dimensionReportCsv('location', data)],
    ['Proveedores', dimensionReportCsv('provider', data)],
  ];
  for (const [name, csv] of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(parseCsvRows(csv));
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const date = safeFilename(new Date().toISOString().slice(0, 10));
  XLSX.writeFile(wb, `conteopro-reportes-${date}.xlsx`);
}

