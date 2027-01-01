import type { CountSession, ReconciliationRow, ReconStatus } from '../types';
import { normalizeCode } from './barcode';
import {
  findPreloadedTransfersForTokens,
  type ParsedStockTransfer,
  type StockTransferLine,
} from './stockTransferEmail';

export interface SessionTransferSnapshot {
  guideNumber: string;
  baseDocument: string;
  transferDate: string;
  originWarehouse: string;
  destinationStore: string;
  operator: string;
  status: string;
  shipment?: string;
  reference?: string;
  manifestNumber?: string;
  lines: StockTransferLine[];
  savedAt: number;
}

export type ThermalTicketDocType = 'guia' | 'factura' | 'inventario';
export type ThermalTicketQtyMode = 'counted' | 'guide';

export interface ThermalTicketHeaderLine {
  label: string;
  value: string;
}

export interface ThermalTicketItem {
  key: string;
  code: string;
  description: string;
  /** Cantidad principal impresa en td.cant (12pt 900). */
  quantity: number;
  expected: number;
  counted: number;
  diff: number;
  status: ReconStatus | 'guide';
  line?: string;
  lot?: string;
  expiry?: string;
  hasLotMeta: boolean;
}

export interface ThermalTicketData {
  docType: ThermalTicketDocType;
  qtyMode: ThermalTicketQtyMode;
  title: string;
  isTransfer: boolean;
  headerLines: ThermalTicketHeaderLine[];
  items: ThermalTicketItem[];
  totalExpected: number;
  totalCounted: number;
  totalDiff: number;
  skuCount: number;
}

/**
 * Reglas CSS exactas rescatadas del script POS 80mm de Google Apps Script,
 * encapsuladas bajo `.pos-80mm-ticket` para que la vista previa y la impresión
 * sean idénticas sin afectar al resto de la aplicación.
 */
export const THERMAL_POS_80MM_CSS = `
  .pos-80mm-ticket,
  .pos-80mm-ticket * {
    box-sizing: border-box;
  }
  .pos-80mm-ticket {
    font-family: Arial, Helvetica, sans-serif;
    width: 72mm;
    max-width: 80mm;
    margin: 0 auto;
    padding: 2mm 4.5mm 2mm 3.5mm;
    font-size: 8.5pt;
    font-weight: bold;
    color: #000000;
    background: #ffffff;
    line-height: 1.3;
  }
  .pos-80mm-ticket .header-pos {
    text-align: center;
    border-bottom: 1.5px dashed #000000;
    padding-bottom: 5px;
    margin-bottom: 6px;
  }
  .pos-80mm-ticket .header-pos h2 {
    font-size: 10pt;
    font-weight: 900;
    margin: 0 0 4px 0;
    text-transform: uppercase;
    letter-spacing: 0;
    line-height: 1.2;
    color: #000000;
  }
  .pos-80mm-ticket .info-block {
    font-size: 8.5pt;
    font-weight: bold;
    margin-bottom: 6px;
    border-bottom: 1.5px dashed #000000;
    padding-bottom: 5px;
    line-height: 1.3;
  }
  .pos-80mm-ticket .info-block div {
    margin: 2px 0;
  }
  .pos-80mm-ticket .info-block strong {
    font-weight: 900;
  }
  .pos-80mm-ticket table {
    width: 100%;
    border-collapse: collapse;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 8pt;
    font-weight: bold;
    table-layout: fixed;
  }
  .pos-80mm-ticket th {
    font-size: 8pt;
    font-weight: 900;
    border-bottom: 1.5px solid #000000;
    padding: 4px 1px;
    text-align: left;
    color: #000000;
  }
  .pos-80mm-ticket td {
    padding: 4px 1px;
    text-align: left;
    vertical-align: middle;
    border-bottom: 1px dashed #000000;
    line-height: 1.2;
    color: #000000;
  }
  .pos-80mm-ticket tr.fila-item td {
    border-bottom: none;
    padding-bottom: 1px;
  }
  .pos-80mm-ticket tr.fila-extra td {
    border-bottom: 1px dashed #000000;
    padding: 1px 1px 4px 1px;
    font-size: 7.5pt;
  }
  .pos-80mm-ticket .meta-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .pos-80mm-ticket .linea-badge {
    font-weight: 900;
    font-size: 7.5pt;
  }
  .pos-80mm-ticket .venc-badge {
    font-weight: 900;
    font-size: 8pt;
  }
  .pos-80mm-ticket .lote-badge {
    font-weight: bold;
    font-size: 7.5pt;
  }
  .pos-80mm-ticket .count-meta-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 4px;
    margin-top: 1px;
    font-size: 7.5pt;
    font-weight: 900;
  }
  .pos-80mm-ticket th.cod {
    width: 35%;
  }
  .pos-80mm-ticket td.cod {
    width: 35%;
    font-size: 7.2pt;
    white-space: nowrap;
    padding-right: 2px;
    overflow: hidden;
  }
  .pos-80mm-ticket td.desc,
  .pos-80mm-ticket th.desc {
    width: 49%;
    word-break: break-word;
    padding-right: 2px;
  }
  .pos-80mm-ticket th.cant {
    text-align: right;
    width: 16%;
    white-space: nowrap;
  }
  .pos-80mm-ticket td.cant {
    text-align: right;
    width: 16%;
    font-size: 12pt;
    font-weight: 900;
    white-space: nowrap;
  }
  .pos-80mm-ticket .summary-footer {
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1.5px dashed #000000;
    font-size: 8.5pt;
    font-weight: bold;
    line-height: 1.35;
  }
  .pos-80mm-ticket .summary-footer .sum-row {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }
  .pos-80mm-ticket .summary-footer strong {
    font-weight: 900;
  }
  .pos-80mm-ticket .sig-block {
    margin-top: 10px;
    padding-top: 6px;
    text-align: center;
    font-size: 8pt;
    font-weight: bold;
  }
  .pos-80mm-ticket .sig-line {
    margin-top: 18px;
    border-top: 1px solid #000000;
    padding-top: 3px;
    font-size: 7.5pt;
  }
`;

export function createSnapshotFromTransfer(
  transfer: ParsedStockTransfer,
  extras?: { shipment?: string; reference?: string; manifestNumber?: string },
): SessionTransferSnapshot {
  return {
    guideNumber: transfer.guideNumber || '',
    baseDocument: transfer.baseDocument || '',
    transferDate: transfer.transferDate || '',
    originWarehouse: transfer.originWarehouse || '',
    destinationStore: transfer.destinationStore || '',
    operator: transfer.operator || '',
    status: transfer.status || '',
    ...(extras?.shipment ? { shipment: extras.shipment } : {}),
    ...(extras?.reference ? { reference: extras.reference } : {}),
    ...(extras?.manifestNumber ? { manifestNumber: extras.manifestNumber } : {}),
    lines: (transfer.lines ?? []).map((line) => ({ ...line })),
    savedAt: Date.now(),
  };
}

function pickMatch(text: string, regex: RegExp): string {
  const m = text.match(regex);
  return m?.[1]?.trim() ?? '';
}

/** Recupera datos de cabecera de guía/doc. base desde el nombre, scopeLabel y notas de la sesión. */
export function extractTransferHeaderFromSession(
  session: CountSession,
): Partial<SessionTransferSnapshot> {
  const headText = [session.name, session.scopeLabel ?? ''].filter(Boolean).join(' · ');
  const fullText = [headText, session.notes ?? ''].filter(Boolean).join(' · ');

  const guideNumber = pickMatch(headText, /gu[ií]a\s+([A-Z0-9-]{3,20})/i);
  const baseDocument = pickMatch(headText, /doc(?:umento)?\.?\s*(?:base)?\s*:?\s*([A-Z0-9-]{3,20})/i);
  const shipment = pickMatch(fullText, /env[ií]o\s*:?\s*(\d{10,14})/i);
  const transferDate = pickMatch(
    fullText,
    /fecha\s+gu[ií]a\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(?:\s+\d{1,2}:\d{2})?)/i,
  );
  const operator = pickMatch(fullText, /operador\s+bodega\s*:?\s*([^·|]+)/i);
  const originWarehouse = pickMatch(fullText, /origen\s+bodega\s*:?\s*([^·|]+)/i);
  const destinationStore = pickMatch(fullText, /destino\s*:?\s*(?:local\s+)?([^·|]+)/i);
  const reference = pickMatch(fullText, /ref\.\s*:?\s*([^·|]+)/i);
  const manifestNumber = pickMatch(fullText, /manifiesto\s*:?\s*([^·|]+)/i);

  return {
    ...(guideNumber ? { guideNumber } : {}),
    ...(baseDocument ? { baseDocument } : {}),
    ...(transferDate ? { transferDate } : {}),
    ...(operator ? { operator } : {}),
    ...(originWarehouse ? { originWarehouse } : {}),
    ...(destinationStore ? { destinationStore } : {}),
    ...(shipment ? { shipment } : {}),
    ...(reference ? { reference } : {}),
    ...(manifestNumber ? { manifestNumber } : {}),
  };
}

/**
 * Resuelve el encabezado y líneas originales (L:, Lote:, Vencimiento) de una sesión de transferencia.
 * Prioriza los datos guardados al crear la sesión; si no existen (sesión antigua o sincronizada
 * desde otro equipo), reconstruye el encabezado y cruza con las guías precargadas localmente.
 */
export function resolveSessionTransferSnapshot(
  session: CountSession,
  savedMeta?: Record<string, SessionTransferSnapshot>,
  preloadedTransfers?: Record<string, ParsedStockTransfer>,
): SessionTransferSnapshot | null {
  const saved = savedMeta?.[session.id];
  if (saved) return saved;

  const parsed = extractTransferHeaderFromSession(session);
  const tokens = [parsed.guideNumber, parsed.baseDocument, parsed.reference]
    .map((v) => String(v ?? '').trim())
    .filter((v) => v.length >= 4);

  if (tokens.length === 0 && !/transferencia/i.test(session.scopeLabel ?? '')) {
    return null;
  }

  const matched =
    tokens.length > 0 ? findPreloadedTransfersForTokens(preloadedTransfers, tokens)[0] : undefined;

  if (!matched && !parsed.guideNumber && !parsed.baseDocument) {
    return null;
  }

  return {
    guideNumber: parsed.guideNumber || matched?.guideNumber || '',
    baseDocument: parsed.baseDocument || matched?.baseDocument || '',
    transferDate: parsed.transferDate || matched?.transferDate || '',
    originWarehouse: parsed.originWarehouse || matched?.originWarehouse || '',
    destinationStore: parsed.destinationStore || matched?.destinationStore || '',
    operator: parsed.operator || matched?.operator || '',
    status: matched?.status || '',
    ...(parsed.shipment ? { shipment: parsed.shipment } : {}),
    ...(parsed.reference ? { reference: parsed.reference } : {}),
    ...(parsed.manifestNumber ? { manifestNumber: parsed.manifestNumber } : {}),
    lines: (matched?.lines ?? []).map((line) => ({ ...line })),
    savedAt: matched?.preloadedAt ?? session.createdAt,
  };
}

export function formatShortDateCL(ts: number): string {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export function detectThermalDocType(
  session: CountSession,
  snapshot: SessionTransferSnapshot | null,
): ThermalTicketDocType {
  if (snapshot) return 'guia';
  const haystack = `${session.name} ${session.scopeLabel ?? ''}`.toLowerCase();
  if (haystack.includes('factura') || haystack.includes('fac-')) return 'factura';
  return 'inventario';
}

export function buildThermalCountTicketData(options: {
  session: CountSession;
  rows: ReconciliationRow[];
  snapshot: SessionTransferSnapshot | null;
  docType?: ThermalTicketDocType;
  qtyMode?: ThermalTicketQtyMode;
  onlyDifferences?: boolean;
}): ThermalTicketData {
  const { session, rows, snapshot } = options;
  const docType = options.docType ?? detectThermalDocType(session, snapshot);
  const hasGuideLines = Boolean(snapshot && snapshot.lines.length > 0);
  const qtyMode: ThermalTicketQtyMode =
    options.qtyMode === 'guide' && hasGuideLines ? 'guide' : 'counted';

  const title =
    docType === 'guia'
      ? 'TRANSFERENCIA DE STOCK'
      : docType === 'factura'
        ? 'FACTURA PROVEEDOR'
        : 'CONTEO DE INVENTARIO';

  const dateFallback = formatShortDateCL(session.closedAt ?? session.updatedAt ?? session.createdAt);
  const headerLines: ThermalTicketHeaderLine[] = [];

  if (docType === 'guia') {
    headerLines.push(
      { label: 'N° Guía', value: snapshot?.guideNumber || 'N/A' },
      { label: 'Doc. Base', value: snapshot?.baseDocument || 'N/A' },
      { label: 'Fecha', value: snapshot?.transferDate || dateFallback },
      { label: 'Op. Bodega', value: snapshot?.operator || 'N/A' },
    );
  } else if (docType === 'factura') {
    headerLines.push(
      {
        label: 'N° Folio',
        value: snapshot?.guideNumber || snapshot?.baseDocument || session.code || 'N/A',
      },
      { label: 'Fecha', value: snapshot?.transferDate || dateFallback },
    );
  } else {
    headerLines.push(
      { label: 'Sesión', value: session.name },
      { label: 'Código', value: `#${session.code}` },
      { label: 'Fecha', value: dateFallback },
    );
    if (session.location) {
      headerLines.push({ label: 'Ubicación', value: session.location });
    }
    if (session.createdBy) {
      headerLines.push({ label: 'Responsable', value: session.createdBy });
    }
  }

  // Índice rápido de líneas originales de la guía por código normalizado
  const linesByCode = new Map<string, StockTransferLine[]>();
  const lineOrderByCode = new Map<string, number>();
  if (snapshot?.lines) {
    snapshot.lines.forEach((line, idx) => {
      const code = normalizeCode(line.code).replace(/\s+/g, '');
      if (!code) return;
      const list = linesByCode.get(code);
      if (list) list.push(line);
      else {
        linesByCode.set(code, [line]);
        lineOrderByCode.set(code, idx);
      }
    });
  }

  const items: ThermalTicketItem[] = [];
  let totalExpected = 0;
  let totalCounted = 0;

  if (qtyMode === 'guide' && snapshot && snapshot.lines.length > 0) {
    snapshot.lines.forEach((line, idx) => {
      const code = normalizeCode(line.code).replace(/\s+/g, '');
      totalExpected += line.quantity;
      totalCounted += line.quantity;
      items.push({
        key: `g-${idx}-${code}`,
        code,
        description: line.description || `Producto ${code}`,
        quantity: line.quantity,
        expected: line.quantity,
        counted: line.quantity,
        diff: 0,
        status: 'guide',
        line: line.line ?? String(idx),
        lot: line.lot,
        expiry: line.expiry,
        hasLotMeta: Boolean(line.line || line.lot || line.expiry),
      });
    });
  } else {
    const orderedRows = [...rows].sort((a, b) => {
      const keyA = normalizeCode(a.barcode || a.sku).replace(/\s+/g, '');
      const keyB = normalizeCode(b.barcode || b.sku).replace(/\s+/g, '');
      const skuA = normalizeCode(a.sku).replace(/\s+/g, '');
      const skuB = normalizeCode(b.sku).replace(/\s+/g, '');
      const ordA = lineOrderByCode.get(keyA) ?? lineOrderByCode.get(skuA) ?? Number.MAX_SAFE_INTEGER;
      const ordB = lineOrderByCode.get(keyB) ?? lineOrderByCode.get(skuB) ?? Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;
      return a.name.localeCompare(b.name, 'es');
    });

    for (const row of orderedRows) {
      totalExpected += row.effectiveExpected;
      totalCounted += row.counted;
      if (options.onlyDifferences && row.status === 'ok') continue;

      const codeKey = normalizeCode(row.barcode || row.sku).replace(/\s+/g, '');
      const skuKey = normalizeCode(row.sku).replace(/\s+/g, '');
      const matchedLines = linesByCode.get(codeKey) ?? linesByCode.get(skuKey) ?? [];
      const firstLine = matchedLines[0];

      const lotText =
        matchedLines.length > 1
          ? [...new Set(matchedLines.map((l) => l.lot).filter(Boolean))].join('/')
          : firstLine?.lot;
      const expiryText =
        matchedLines.length > 1
          ? [...new Set(matchedLines.map((l) => l.expiry).filter(Boolean))].join('/')
          : firstLine?.expiry;
      const lineText =
        matchedLines.length > 1
          ? matchedLines.map((l) => l.line).filter(Boolean).join(',')
          : firstLine?.line;

      items.push({
        key: `r-${row.sku}`,
        code: row.barcode || row.sku,
        description: row.name,
        quantity: row.counted,
        expected: row.effectiveExpected,
        counted: row.counted,
        diff: row.diff,
        status: row.status,
        line: lineText,
        lot: lotText,
        expiry: expiryText,
        hasLotMeta: Boolean(lineText || lotText || expiryText),
      });
    }
  }

  return {
    docType,
    qtyMode,
    title,
    isTransfer: Boolean(snapshot),
    headerLines,
    items,
    totalExpected,
    totalCounted,
    totalDiff: totalCounted - totalExpected,
    skuCount: items.length,
  };
}
