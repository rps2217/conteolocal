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
import {
  allocateCountAcrossGuides,
  type SessionTransferSnapshot,
} from './thermalCountTicket';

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

function uniqueExcelSheetName(raw: string, used: Set<string>): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim() || 'Guía';
  let base = cleaned.slice(0, 31);
  if (!used.has(base.toLowerCase())) {
    used.add(base.toLowerCase());
    return base;
  }
  for (let i = 2; i < 100; i += 1) {
    const suffix = ` (${i})`;
    const candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
  return base;
}

export async function exportReconciliationXlsx(
  session: CountSession,
  result: ReconciliationResult,
  reviews: Record<string, SkuReview> = {},
  options?: { snapshot?: SessionTransferSnapshot | null },
): Promise<void> {
  const XLSX = await import('xlsx');
  const { summary, rows } = result;
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  const isMultiGuide = Boolean(options?.snapshot?.guides && options.snapshot.guides.length > 1);
  const multiAlloc =
    isMultiGuide && options?.snapshot
      ? allocateCountAcrossGuides(options.snapshot, rows)
      : null;

  const summaryRows: Array<Array<string | number>> = [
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

  if (multiAlloc) {
    summaryRows.push(
      ['', ''],
      ['Resumen por guía', 'Doc. Base', 'Teórico', 'Contado', 'Diferencia', 'Cuadran', 'Faltantes', 'Sobrantes', 'Pendientes', 'Cobertura'],
    );
    for (const g of multiAlloc.guides) {
      summaryRows.push([
        g.guide.guideNumber ? `Guía ${g.guide.guideNumber}` : 'Guía',
        g.guide.baseDocument || '—',
        g.expectedUnits,
        g.countedUnits,
        g.diffUnits,
        g.okCount,
        g.faltanteCount,
        g.sobranteCount,
        g.pendienteCount,
        percent(g.coverage),
      ]);
    }
    if (multiAlloc.unassignedRows.length > 0) {
      const unassignedUnits = multiAlloc.unassignedRows.reduce((s, r) => s + r.counted, 0);
      summaryRows.push([
        'Sin guía (Hallazgos)',
        '—',
        0,
        unassignedUnits,
        unassignedUnits,
        0,
        0,
        0,
        0,
        '—',
      ]);
    }
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = multiAlloc
    ? [{ wch: 28 }, { wch: 16 }, { wch: 10 }, { wch: 10 }, { wch: 11 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 11 }, { wch: 11 }]
    : [{ wch: 30 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, uniqueExcelSheetName('Resumen', usedNames));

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

  const colWidths = [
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
  wsAll['!cols'] = colWidths;
  XLSX.utils.book_append_sheet(wb, wsAll, uniqueExcelSheetName('Cuadratura', usedNames));

  if (multiAlloc) {
    for (const g of multiAlloc.guides) {
      const label = g.guide.guideNumber
        ? `Guía ${g.guide.guideNumber}`
        : g.guide.baseDocument
          ? `Doc ${g.guide.baseDocument}`
          : 'Guía';
      const guideHeaderRows: Array<Array<string | number>> = [
        [`${label}${g.guide.baseDocument ? ` · Doc. Base ${g.guide.baseDocument}` : ''}`],
        [
          `Teórico: ${g.expectedUnits}`,
          `Contado: ${g.countedUnits}`,
          `Dif.: ${g.diffUnits}`,
          `Cobertura: ${percent(g.coverage)}`,
        ],
        [],
        tableHeader,
        ...g.rows.map(toSheetRow),
      ];
      const wsGuide = XLSX.utils.aoa_to_sheet(guideHeaderRows);
      wsGuide['!cols'] = colWidths;
      XLSX.utils.book_append_sheet(wb, wsGuide, uniqueExcelSheetName(label, usedNames));
    }
    if (multiAlloc.unassignedRows.length > 0) {
      const wsUnassigned = XLSX.utils.aoa_to_sheet([
        tableHeader,
        ...multiAlloc.unassignedRows.map(toSheetRow),
      ]);
      wsUnassigned['!cols'] = colWidths;
      XLSX.utils.book_append_sheet(wb, wsUnassigned, uniqueExcelSheetName('Sin guía', usedNames));
    }
  }

  const diffRows = rows.filter((row) => row.status !== 'ok');
  if (diffRows.length > 0) {
    const wsDiff = XLSX.utils.aoa_to_sheet([tableHeader, ...diffRows.map(toSheetRow)]);
    wsDiff['!cols'] = colWidths;
    XLSX.utils.book_append_sheet(wb, wsDiff, uniqueExcelSheetName('Diferencias', usedNames));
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

