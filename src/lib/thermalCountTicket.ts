import type { CountSession, ReconciliationRow, ReconStatus } from '../types';
import { normalizeCode } from './barcode';
import {
  findPreloadedTransfersForTokens,
  type ParsedStockTransfer,
  type StockTransferLine,
} from './stockTransferEmail';

export interface SessionTransferGuide {
  id: string;
  guideNumber: string;
  baseDocument: string;
  transferDate: string;
  originWarehouse: string;
  destinationStore: string;
  operator: string;
  status: string;
  lines: StockTransferLine[];
  /** Cantidad esperada por SKU / código normalizado dentro de esta guía. */
  expectedByCode: Record<string, number>;
  expectedTotal: number;
}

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
  /** Presente cuando la sesión agrupa 1 o más guías de transferencia (multi-guía si length >= 2). */
  guides?: SessionTransferGuide[];
  savedAt: number;
}

export interface GuideAllocationRef {
  guideId: string;
  guideNumber: string;
  baseDocument: string;
  expected: number;
  allocated: number;
  diff: number;
  status: ReconStatus;
}

export interface GuideAllocationSummary {
  guide: SessionTransferGuide;
  rows: ReconciliationRow[];
  expectedUnits: number;
  countedUnits: number;
  diffUnits: number;
  expectedSkus: number;
  okCount: number;
  faltanteCount: number;
  sobranteCount: number;
  pendienteCount: number;
  coverage: number;
}

export interface MultiGuideAllocationResult {
  guides: GuideAllocationSummary[];
  bySku: Map<string, GuideAllocationRef[]>;
  unassignedRows: ReconciliationRow[];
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

function normalizeLookupKey(raw: string | undefined): string {
  return normalizeCode(raw ?? '').replace(/\s+/g, '');
}

function buildTransferGuideRecord(
  transfer: ParsedStockTransfer,
  idx: number,
  codeToSku?: Record<string, string>,
): SessionTransferGuide {
  const expectedByCode: Record<string, number> = {};
  let expectedTotal = 0;

  for (const item of transfer.items ?? []) {
    const cleanCode = normalizeLookupKey(item.code);
    if (!cleanCode || !Number.isFinite(item.quantity) || item.quantity <= 0) continue;
    const mapped = codeToSku?.[cleanCode];
    const key = mapped ? normalizeLookupKey(mapped) : cleanCode;
    expectedByCode[key] = (expectedByCode[key] ?? 0) + item.quantity;
    expectedTotal += item.quantity;
  }

  const baseId =
    [transfer.guideNumber, transfer.baseDocument].filter(Boolean).join('-') ||
    transfer.messageId ||
    `guide-${idx + 1}`;

  return {
    id: `${baseId}-${idx}`,
    guideNumber: transfer.guideNumber || '',
    baseDocument: transfer.baseDocument || '',
    transferDate: transfer.transferDate || '',
    originWarehouse: transfer.originWarehouse || '',
    destinationStore: transfer.destinationStore || '',
    operator: transfer.operator || '',
    status: transfer.status || '',
    lines: (transfer.lines ?? []).map((line) => ({ ...line })),
    expectedByCode,
    expectedTotal,
  };
}

export function createSnapshotFromTransfers(
  transfers: ParsedStockTransfer[],
  extras?: {
    shipment?: string;
    reference?: string;
    manifestNumber?: string;
    codeToSku?: Record<string, string>;
  },
): SessionTransferSnapshot {
  const list = transfers.length > 0 ? transfers : [];
  const first = list[0];
  const guides = list.map((transfer, idx) =>
    buildTransferGuideRecord(transfer, idx, extras?.codeToSku),
  );
  const isMulti = guides.length > 1;

  return {
    guideNumber: isMulti
      ? guides.map((g) => g.guideNumber).filter(Boolean).join(' + ')
      : first?.guideNumber || '',
    baseDocument: isMulti
      ? guides.map((g) => g.baseDocument).filter(Boolean).join(' + ')
      : first?.baseDocument || '',
    transferDate: first?.transferDate || '',
    originWarehouse: first?.originWarehouse || '',
    destinationStore: first?.destinationStore || '',
    operator: first?.operator || '',
    status: first?.status || '',
    ...(extras?.shipment ? { shipment: extras.shipment } : {}),
    ...(extras?.reference ? { reference: extras.reference } : {}),
    ...(extras?.manifestNumber ? { manifestNumber: extras.manifestNumber } : {}),
    lines: list.flatMap((t) => (t.lines ?? []).map((line) => ({ ...line }))),
    guides,
    savedAt: Date.now(),
  };
}

export function createSnapshotFromTransfer(
  transfer: ParsedStockTransfer,
  extras?: {
    shipment?: string;
    reference?: string;
    manifestNumber?: string;
    codeToSku?: Record<string, string>;
  },
): SessionTransferSnapshot {
  return createSnapshotFromTransfers([transfer], extras);
}

/**
 * Reparte de forma determinista y exacta lo contado entre 2+ guías de una misma sesión.
 * - SKU exclusivo de 1 guía: 100 % va a esa guía.
 * - SKU compartido entre varias guías: llena cada guía en orden hasta su esperado
 *   (fill-to-expected) y el sobrante (si existe) se asigna a la última guía que lo contiene,
 *   de modo que la suma repartida siempre coincide con el conteo físico exacto.
 * - SKU que no pertenece a ninguna guía: va a `unassignedRows` (hallazgos).
 */
export function allocateCountAcrossGuides(
  snapshot: SessionTransferSnapshot,
  rows: ReconciliationRow[],
): MultiGuideAllocationResult {
  const guideList = snapshot.guides ?? [];
  const rowsByGuide = new Map<string, ReconciliationRow[]>(guideList.map((g) => [g.id, []]));
  const bySku = new Map<string, GuideAllocationRef[]>();
  const unassignedRows: ReconciliationRow[] = [];

  for (const row of rows) {
    const skuKey = normalizeLookupKey(row.sku);
    const barcodeKey = normalizeLookupKey(row.barcode);

    const matches: Array<{ guide: SessionTransferGuide; expected: number }> = [];
    for (const guide of guideList) {
      const exp =
        (skuKey ? guide.expectedByCode[skuKey] : undefined) ??
        (barcodeKey && barcodeKey !== skuKey ? guide.expectedByCode[barcodeKey] : undefined) ??
        0;
      if (exp > 0) {
        matches.push({ guide, expected: exp });
      }
    }

    if (matches.length === 0) {
      unassignedRows.push(row);
      continue;
    }

    let remaining = Math.max(0, row.counted);
    const refs: GuideAllocationRef[] = [];

    for (let i = 0; i < matches.length; i += 1) {
      const { guide, expected } = matches[i];
      const isLast = i === matches.length - 1;
      const allocated = isLast ? remaining : Math.min(remaining, expected);
      remaining -= allocated;

      const diff = allocated - expected;
      const status: ReconStatus =
        allocated === 0 && expected > 0
          ? 'pendiente'
          : diff === 0
            ? 'ok'
            : diff < 0
              ? 'faltante'
              : 'sobrante';

      const scopedRow: ReconciliationRow = {
        ...row,
        expected,
        movements: 0,
        effectiveExpected: expected,
        counted: allocated,
        diff,
        status,
        inSnapshot: true,
      };

      rowsByGuide.get(guide.id)!.push(scopedRow);
      refs.push({
        guideId: guide.id,
        guideNumber: guide.guideNumber,
        baseDocument: guide.baseDocument,
        expected,
        allocated,
        diff,
        status,
      });
    }

    bySku.set(row.sku, refs);
  }

  const guides: GuideAllocationSummary[] = guideList.map((guide) => {
    const guideRows = rowsByGuide.get(guide.id) ?? [];
    let expectedUnits = 0;
    let countedUnits = 0;
    let okCount = 0;
    let faltanteCount = 0;
    let sobranteCount = 0;
    let pendienteCount = 0;

    for (const r of guideRows) {
      expectedUnits += r.effectiveExpected;
      countedUnits += r.counted;
      if (r.status === 'ok') okCount += 1;
      else if (r.status === 'faltante') faltanteCount += 1;
      else if (r.status === 'sobrante') sobranteCount += 1;
      else if (r.status === 'pendiente') pendienteCount += 1;
    }

    const expectedSkus = guideRows.length;
    const coverage = expectedSkus > 0 ? (expectedSkus - pendienteCount) / expectedSkus : 0;

    return {
      guide,
      rows: guideRows,
      expectedUnits,
      countedUnits,
      diffUnits: countedUnits - expectedUnits,
      expectedSkus,
      okCount,
      faltanteCount,
      sobranteCount,
      pendienteCount,
      coverage,
    };
  });

  return { guides, bySku, unassignedRows };
}

export function formatGuideAllocationHint(refs: GuideAllocationRef[] | undefined): string {
  if (!refs || refs.length === 0) return '';
  return refs
    .map((ref) => {
      const tag = ref.guideNumber ? `G. ${ref.guideNumber}` : ref.baseDocument ? `Doc. ${ref.baseDocument}` : 'Guía';
      if (ref.status === 'ok') return `${tag} OK`;
      if (ref.status === 'sobrante') return `${tag} (${ref.allocated}/${ref.expected}, +${ref.diff})`;
      return `${tag} (${ref.allocated}/${ref.expected})`;
    })
    .join(' · ');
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

export const MAX_TRANSFER_META_CHARS = 40_000;

function trimString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeTransferLine(raw: unknown): StockTransferLine | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const code = trimString(rec.code);
  const quantity = Number(rec.quantity);
  if (!code || !Number.isFinite(quantity) || quantity <= 0) return null;
  const lineVal = trimString(rec.line);
  const origin = trimString(rec.origin);
  const lot = trimString(rec.lot);
  const expiry = trimString(rec.expiry);
  const line: StockTransferLine = {
    code,
    description: trimString(rec.description),
    quantity,
    ...(lineVal ? { line: lineVal } : {}),
    ...(origin ? { origin } : {}),
    ...(lot ? { lot } : {}),
    ...(expiry ? { expiry } : {}),
  };
  return line;
}

function normalizeTransferGuide(raw: unknown, idx: number): SessionTransferGuide | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const expectedByCode: Record<string, number> = {};
  let expectedTotal = 0;
  if (rec.expectedByCode && typeof rec.expectedByCode === 'object') {
    for (const [k, v] of Object.entries(rec.expectedByCode as Record<string, unknown>)) {
      const key = normalizeLookupKey(k);
      const qty = Number(v);
      if (!key || !Number.isFinite(qty) || qty <= 0) continue;
      expectedByCode[key] = qty;
      expectedTotal += qty;
    }
  }
  const lines = Array.isArray(rec.lines)
    ? rec.lines
        .map((line) => normalizeTransferLine(line))
        .filter((line): line is StockTransferLine => line !== null)
    : [];
  const guideNumber = trimString(rec.guideNumber);
  const baseDocument = trimString(rec.baseDocument);
  const id = trimString(rec.id) || [guideNumber, baseDocument].filter(Boolean).join('-') || `guide-${idx + 1}`;
  if (!id && !guideNumber && !baseDocument && Object.keys(expectedByCode).length === 0) return null;
  const rawTotal = Number(rec.expectedTotal);
  return {
    id,
    guideNumber,
    baseDocument,
    transferDate: trimString(rec.transferDate),
    originWarehouse: trimString(rec.originWarehouse),
    destinationStore: trimString(rec.destinationStore),
    operator: trimString(rec.operator),
    status: trimString(rec.status),
    lines,
    expectedByCode,
    expectedTotal: Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : expectedTotal,
  };
}

/** Parsea de forma segura un SessionTransferSnapshot desde JSON o un objeto plano. */
export function parseSessionTransferSnapshot(raw: unknown): SessionTransferSnapshot | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  const lines = Array.isArray(rec.lines)
    ? rec.lines
        .map((line) => normalizeTransferLine(line))
        .filter((line): line is StockTransferLine => line !== null)
    : [];
  const guides = Array.isArray(rec.guides)
    ? rec.guides
        .map((guide, idx) => normalizeTransferGuide(guide, idx))
        .filter((guide): guide is SessionTransferGuide => guide !== null)
    : undefined;
  const guideNumber = trimString(rec.guideNumber);
  const baseDocument = trimString(rec.baseDocument);
  const shipment = trimString(rec.shipment);
  const reference = trimString(rec.reference);
  const manifestNumber = trimString(rec.manifestNumber);
  if (
    !guideNumber &&
    !baseDocument &&
    !shipment &&
    lines.length === 0 &&
    (!guides || guides.length === 0)
  ) {
    return null;
  }
  const savedAtNum = Number(rec.savedAt);
  return {
    guideNumber,
    baseDocument,
    transferDate: trimString(rec.transferDate),
    originWarehouse: trimString(rec.originWarehouse),
    destinationStore: trimString(rec.destinationStore),
    operator: trimString(rec.operator),
    status: trimString(rec.status),
    ...(shipment ? { shipment } : {}),
    ...(reference ? { reference } : {}),
    ...(manifestNumber ? { manifestNumber } : {}),
    lines,
    ...(guides && guides.length > 0 ? { guides } : {}),
    savedAt: Number.isFinite(savedAtNum) && savedAtNum > 0 ? savedAtNum : 0,
  };
}

/**
 * Compacta un snapshot de transferencia para sincronizarlo de forma segura en una celda de Google Sheets
 * (muy por debajo del límite de 50.000 caracteres). Prioriza preservar `guides` + `expectedByCode`
 * antes de recortar `lines` en guías excepcionalmente grandes.
 */
export function compactSessionTransferSnapshot(
  snapshot: SessionTransferSnapshot | null | undefined,
  maxChars = MAX_TRANSFER_META_CHARS,
): SessionTransferSnapshot | null {
  if (!snapshot) return null;
  const parsed = parseSessionTransferSnapshot(snapshot);
  if (!parsed) return null;

  const fits = (candidate: SessionTransferSnapshot) => JSON.stringify(candidate).length <= maxChars;
  if (fits(parsed)) return parsed;

  // Paso 1: si es multi-guía, las líneas ya viven dentro de `guides`, no duplicarlas en la raíz.
  const withoutRootDupLines: SessionTransferSnapshot =
    parsed.guides && parsed.guides.length > 0 ? { ...parsed, lines: [] } : parsed;
  if (fits(withoutRootDupLines)) return withoutRootDupLines;

  // Paso 2: recortar descripciones largas en líneas conservando código, cantidad, L:, VENC: y Lote:.
  const shortenLine = (line: StockTransferLine): StockTransferLine => ({
    ...line,
    description: line.description.slice(0, 48),
  });
  const shortened: SessionTransferSnapshot = {
    ...withoutRootDupLines,
    lines: withoutRootDupLines.lines.map(shortenLine),
    ...(withoutRootDupLines.guides
      ? {
          guides: withoutRootDupLines.guides.map((g) => ({
            ...g,
            lines: g.lines.map(shortenLine),
          })),
        }
      : {}),
  };
  if (fits(shortened)) return shortened;

  // Paso 3: último recurso — conservar cabecera y mapa de asignación por guía sin detalle de líneas.
  const headerOnly: SessionTransferSnapshot = {
    ...shortened,
    lines: [],
    ...(shortened.guides
      ? {
          guides: shortened.guides.map((g) => ({
            ...g,
            lines: [],
          })),
        }
      : {}),
  };
  return fits(headerOnly) ? headerOnly : null;
}

function snapshotLineCount(snapshot: SessionTransferSnapshot): number {
  const rootCount = snapshot.lines?.length ?? 0;
  const guideCount = (snapshot.guides ?? []).reduce((sum, g) => sum + (g.lines?.length ?? 0), 0);
  return Math.max(rootCount, guideCount);
}

/**
 * Fusiona un snapshot entrante con el existente local sin perder líneas de lote/vencimiento
 * ni la estructura multi-guía cuando una versión remota viene compactada.
 */
export function mergeSessionTransferSnapshot(
  local: SessionTransferSnapshot | undefined,
  incoming: SessionTransferSnapshot,
): SessionTransferSnapshot {
  if (!local) return incoming;
  const localLines = snapshotLineCount(local);
  const incomingLines = snapshotLineCount(incoming);
  const localGuides = local.guides?.length ?? 0;
  const incomingGuides = incoming.guides?.length ?? 0;

  let base: SessionTransferSnapshot;
  if (incomingGuides > localGuides) base = incoming;
  else if (localGuides > incomingGuides) base = local;
  else if (incomingLines > localLines) base = incoming;
  else if (localLines > incomingLines) base = local;
  else base = (incoming.savedAt ?? 0) >= (local.savedAt ?? 0) ? incoming : local;

  const newer = (incoming.savedAt ?? 0) >= (local.savedAt ?? 0) ? incoming : local;
  const older = newer === incoming ? local : incoming;
  const shipment = newer.shipment || older.shipment;
  const reference = newer.reference || older.reference;
  const manifestNumber = newer.manifestNumber || older.manifestNumber;
  const savedAt = Math.max(local.savedAt ?? 0, incoming.savedAt ?? 0, base.savedAt ?? 0);

  if (
    shipment === base.shipment &&
    reference === base.reference &&
    manifestNumber === base.manifestNumber &&
    savedAt === base.savedAt
  ) {
    return base;
  }

  return {
    ...base,
    ...(shipment ? { shipment } : {}),
    ...(reference ? { reference } : {}),
    ...(manifestNumber ? { manifestNumber } : {}),
    savedAt,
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
  selectedGuideId?: string;
  docType?: ThermalTicketDocType;
  qtyMode?: ThermalTicketQtyMode;
  onlyDifferences?: boolean;
}): ThermalTicketData {
  const { session, snapshot } = options;
  const isMultiGuide = Boolean(snapshot?.guides && snapshot.guides.length > 1);
  const selectedGuide =
    isMultiGuide && snapshot?.guides
      ? snapshot.guides.find((g) => g.id === options.selectedGuideId) ?? snapshot.guides[0]
      : null;

  const effectiveRows =
    selectedGuide && snapshot
      ? allocateCountAcrossGuides(snapshot, options.rows).guides.find(
          (g) => g.guide.id === selectedGuide.id,
        )?.rows ?? []
      : options.rows;

  const activeHeader = selectedGuide ?? snapshot;
  const activeLines = selectedGuide ? selectedGuide.lines : snapshot?.lines ?? [];

  const docType = options.docType ?? detectThermalDocType(session, snapshot);
  const hasGuideLines = activeLines.length > 0;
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
      { label: 'N° Guía', value: activeHeader?.guideNumber || 'N/A' },
      { label: 'Doc. Base', value: activeHeader?.baseDocument || 'N/A' },
      { label: 'Fecha', value: activeHeader?.transferDate || dateFallback },
      { label: 'Op. Bodega', value: activeHeader?.operator || 'N/A' },
    );
  } else if (docType === 'factura') {
    headerLines.push(
      {
        label: 'N° Folio',
        value: activeHeader?.guideNumber || activeHeader?.baseDocument || session.code || 'N/A',
      },
      { label: 'Fecha', value: activeHeader?.transferDate || dateFallback },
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
  activeLines.forEach((line, idx) => {
    const code = normalizeCode(line.code).replace(/\s+/g, '');
    if (!code) return;
    const list = linesByCode.get(code);
    if (list) list.push(line);
    else {
      linesByCode.set(code, [line]);
      lineOrderByCode.set(code, idx);
    }
  });

  const items: ThermalTicketItem[] = [];
  let totalExpected = 0;
  let totalCounted = 0;

  if (qtyMode === 'guide' && activeLines.length > 0) {
    activeLines.forEach((line, idx) => {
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
    const orderedRows = [...effectiveRows].sort((a, b) => {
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
