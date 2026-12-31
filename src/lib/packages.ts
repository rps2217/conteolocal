import type { ManifestShipment, PackageScan } from '../types';
import { eanCheckDigit, normalizeCode } from './barcode';
import { safeFilename, toCsv } from './format';
import { extractOrderNumberFromDispatch, isOrderDispatchManifest } from './knopDispatchShared';

const WEEKDAYS_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

export type PackageLabelKind = 'carrier' | 'container' | 'order' | 'other';

export interface ParsedPackageBarcode {
  kind: PackageLabelKind;
  /** Código compacto sin separadores (26 dígitos Correos, 20 dígitos "00"+SSCC Knop, o 5-7 dígitos Orden). */
  raw: string;
  /** Formato legible para guardar y mostrar. */
  formatted: string;
  routing?: string;
  shipment?: string;
  packageNumber?: string;
  /** Código completo del contenedor GS1-128 SSCC (ej. "00277925500000359291"). */
  containerCode?: string;
  /** N° de Orden de Despacho de Knop Laboratorios (ej. "257077"). No es único por bulto. */
  orderNumber?: string;
}

/** Valida un SSCC-18 estándar GS1 (18 dígitos con dígito verificador módulo 10). */
export function isValidSscc18(digits: string): boolean {
  if (!/^\d{18}$/.test(digits)) return false;
  return eanCheckDigit(digits.slice(0, 17)) === Number(digits[17]);
}

export function formatContainerDisplay(containerCode: string): string {
  const clean = normalizeCode(containerCode);
  const match = clean.match(/^\(?00\)?[\s-]*(\d{18})$/);
  if (match) return `(00) ${match[1]}`;
  if (/^\d{18}$/.test(clean)) return `(00) ${clean}`;
  return clean;
}

export function formatContainerShort(containerCode: string): string {
  const clean = normalizeCode(containerCode).replace(/\D/g, '');
  if (clean.length >= 6) return `...${clean.slice(-6)}`;
  return clean || containerCode;
}

/** Normaliza un N° de Orden de Despacho (5 a 7 dígitos numéricos). */
export function normalizeOrderNumber(input: string): string | undefined {
  const clean = normalizeCode(input);
  if (/^\d{5,7}$/.test(clean)) return clean;
  return undefined;
}

/**
 * Desglosa automáticamente:
 * - Etiqueta CorreosChile de 26 dígitos (11 encaminamiento + 12 envío + 3 bulto)
 * - Etiqueta Farmacias Knop / Knop Laboratorios GS1-128 / SSCC-18: (00) + 18 dígitos (o 18 dígitos SSCC válidos)
 * - Etiqueta «Resumen final de Preparación» Knop Laboratorios: 5 a 7 dígitos (N° de Orden de Despacho)
 */
export function parsePackageBarcode(input: string): ParsedPackageBarcode {
  const clean = normalizeCode(input);
  if (!clean) {
    return { kind: 'other', raw: '', formatted: '' };
  }

  const segmented = clean.match(/^(\d{11})[\s+\-/]+(\d{12})[\s+\-/]+(\d{3})$/);
  if (segmented) {
    const [, routing, shipment, packageNumber] = segmented;
    return {
      kind: 'carrier',
      raw: `${routing}${shipment}${packageNumber}`,
      formatted: `${routing} + ${shipment} + ${packageNumber}`,
      routing,
      shipment,
      packageNumber,
    };
  }

  const compact26 = clean.match(/^(\d{11})(\d{12})(\d{3})$/);
  if (compact26) {
    const [, routing, shipment, packageNumber] = compact26;
    return {
      kind: 'carrier',
      raw: clean,
      formatted: `${routing} + ${shipment} + ${packageNumber}`,
      routing,
      shipment,
      packageNumber,
    };
  }

  const gs1Sscc = clean.match(/^\(?00\)?[\s-]*(\d{18})$/);
  if (gs1Sscc) {
    const sscc = gs1Sscc[1];
    const raw = `00${sscc}`;
    return {
      kind: 'container',
      raw,
      formatted: `(00) ${sscc}`,
      containerCode: raw,
    };
  }

  if (isValidSscc18(clean)) {
    const raw = `00${clean}`;
    return {
      kind: 'container',
      raw,
      formatted: `(00) ${clean}`,
      containerCode: raw,
    };
  }

  if (/^\d{5,7}$/.test(clean)) {
    return {
      kind: 'order',
      raw: clean,
      formatted: clean,
      orderNumber: clean,
    };
  }

  return {
    kind: 'other',
    raw: clean,
    formatted: clean,
  };
}

/** Clave canónica para comparar duplicados sin importar separadores ni paréntesis. */
export function packageBarcodeKey(barcode: string): string {
  const parsed = parsePackageBarcode(barcode);
  return parsed.raw || normalizeCode(barcode);
}

export function packageMatchesScanKey(
  pkg: Pick<PackageScan, 'barcode' | 'containerCode'>,
  parsed: ParsedPackageBarcode,
): boolean {
  // Una Orden de Despacho puede repetirse en varios bultos del mismo pedido; no se bloquea como duplicado de bulto.
  if (!parsed.raw || parsed.kind === 'order') return false;
  if (packageBarcodeKey(pkg.barcode) === parsed.raw) return true;
  if (pkg.containerCode && packageBarcodeKey(pkg.containerCode) === parsed.raw) return true;
  return false;
}

export function resolvePackageParts(
  pkg: Pick<
    PackageScan,
    'barcode' | 'routing' | 'shipment' | 'packageNumber' | 'containerCode' | 'orderNumber'
  >,
): {
  routing?: string;
  shipment?: string;
  packageNumber?: string;
  containerCode?: string;
  orderNumber?: string;
} {
  const parsed = parsePackageBarcode(pkg.barcode);
  const containerRaw = pkg.containerCode || parsed.containerCode;
  const orderRaw = pkg.orderNumber || parsed.orderNumber;
  return {
    routing: pkg.routing || parsed.routing,
    shipment: pkg.shipment || parsed.shipment,
    packageNumber: pkg.packageNumber || parsed.packageNumber,
    containerCode: containerRaw ? packageBarcodeKey(containerRaw) : undefined,
    orderNumber: orderRaw ? normalizeOrderNumber(orderRaw) || normalizeCode(orderRaw) : undefined,
  };
}

export interface ShipmentSequenceSummary {
  shipment: string;
  routing?: string;
  scannedNumbers: number[];
  totalScans: number;
  highestScanned: number;
  declaredTotal?: number;
  expectedTotal: number;
  missingNumbers: number[];
  missingSummary: string;
  dates: string[];
  firstDate: string;
  lastDate: string;
  lastAt: number;
  manifestRecipient?: string;
  manifestCommune?: string;
  manifestReference?: string;
  manifestNumber?: string;
  manifestDate?: string;
  manifestProduct?: string;
  manifestExpectedPackages?: number;
  dispatchOrders?: string[];
  dispatchInvoices?: string[];
}

export function buildManifestByShipmentMap(
  manifests: ManifestShipment[],
): Map<string, ManifestShipment> {
  const byShipment = new Map<string, ManifestShipment>();
  for (const entry of manifests) {
    if (entry.deletedAt || !entry.shipment || isOrderDispatchManifest(entry)) continue;
    const prev = byShipment.get(entry.shipment);
    if (!prev || entry.importedAt >= prev.importedAt) {
      byShipment.set(entry.shipment, entry);
    }
  }
  return byShipment;
}

export function buildDispatchByOrderMap(
  manifests: ManifestShipment[],
): Map<string, ManifestShipment> {
  const byOrder = new Map<string, ManifestShipment>();
  for (const entry of manifests) {
    if (entry.deletedAt || !isOrderDispatchManifest(entry)) continue;
    const orderNumber = extractOrderNumberFromDispatch(entry);
    if (!orderNumber) continue;
    const prev = byOrder.get(orderNumber);
    if (!prev || entry.importedAt >= prev.importedAt) {
      byOrder.set(orderNumber, entry);
    }
  }
  return byOrder;
}

export function buildDispatchByContainerMap(
  manifests: ManifestShipment[],
): Map<string, ManifestShipment> {
  const byContainer = new Map<string, ManifestShipment>();
  for (const entry of manifests) {
    if (entry.deletedAt || !isOrderDispatchManifest(entry)) continue;
    const raw = (entry.communeOrigin ?? '').replace(/\D+/g, '');
    if (raw.length < 18) continue;
    const keys = raw.startsWith('00') && raw.length === 20 ? [raw, raw.slice(2)] : [raw, `00${raw}`];
    for (const key of keys) {
      const prev = byContainer.get(key);
      if (!prev || entry.importedAt >= prev.importedAt) {
        byContainer.set(key, entry);
      }
    }
  }
  return byContainer;
}

export function findDispatchForPackage(
  parts: { orderNumber?: string; containerCode?: string },
  dispatchByOrder: Map<string, ManifestShipment>,
  dispatchByContainer?: Map<string, ManifestShipment>,
): ManifestShipment | undefined {
  if (parts.orderNumber) {
    const cleanOrder = parts.orderNumber.replace(/\D+/g, '');
    const match = dispatchByOrder.get(cleanOrder);
    if (match) return match;
  }
  if (parts.containerCode && dispatchByContainer) {
    const cleanContainer = parts.containerCode.replace(/\D+/g, '');
    const match = dispatchByContainer.get(cleanContainer);
    if (match) return match;
  }
  return undefined;
}

/**
 * Desglosa un número de referencia quitando guiones, slash y separadores
 * para obtener términos limpios de búsqueda en Gmail.
 * Ejemplos:
 * - "RT2496/1299991"  -> ["RT2496", "1299991"]
 * - "597871-599980/2" -> ["597871", "599980"]  (omite sufijo "/2")
 * - "600083"          -> ["600083"]
 */
export function extractReferenceSearchTokens(reference?: string): string[] {
  if (!reference) return [];
  const rawParts = reference
    .trim()
    .split(/[\/\\,;|\-\s]+/)
    .map((part) => part.replace(/[^A-Za-z0-9]/g, '').toUpperCase())
    .filter(Boolean);

  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of rawParts) {
    // Exigir al menos 4 caracteres y algún dígito para no buscar sufijos como "/2" ni palabras sueltas.
    if (part.length < 4 || !/\d/.test(part)) continue;
    if (!seen.has(part)) {
      seen.add(part);
      tokens.push(part);
    }
  }
  return tokens;
}

/** URL directa de búsqueda en Gmail para un término o consulta (sin window.open). */
export function buildGmailSearchUrl(term: string): string {
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(term.trim())}`;
}

export interface ShipmentGmailToken {
  key: string;
  label: string;
  query: string;
  title: string;
}

/**
 * Arma términos de búsqueda directa en Gmail a partir de lo ya pisteado
 * (envío, orden Knop y/o contenedor SSCC) cuando aún no hay referencia o factura.
 */
export function buildShipmentGmailLookupTokens(input: {
  shipment?: string;
  orders?: string[];
  containers?: string[];
  includeShipment?: boolean;
  includeOrders?: boolean;
  includeContainers?: boolean;
}): ShipmentGmailToken[] {
  const tokens: ShipmentGmailToken[] = [];
  const seenQueries = new Set<string>();

  const add = (token: ShipmentGmailToken): boolean => {
    const normalized = token.query.trim();
    if (!normalized || seenQueries.has(normalized)) return false;
    seenQueries.add(normalized);
    tokens.push({ ...token, query: normalized });
    return true;
  };

  if (input.includeShipment !== false && input.shipment) {
    const cleanShipment = input.shipment.replace(/\s+/g, '').trim();
    if (cleanShipment.length >= 4) {
      add({
        key: `ship:${cleanShipment}`,
        label: `Envío ${cleanShipment}`,
        query: cleanShipment,
        title: `Buscar envío ${cleanShipment} en Gmail`,
      });
    }
  }

  if (input.includeOrders !== false && input.orders?.length) {
    for (const rawOrder of input.orders) {
      const cleanOrder = rawOrder.replace(/\D+/g, '').trim();
      if (cleanOrder.length < 4) continue;
      add({
        key: `ord:${cleanOrder}`,
        label: `Ord. ${cleanOrder}`,
        query: cleanOrder,
        title: `Buscar orden ${cleanOrder} en Gmail`,
      });
    }
  }

  if (input.includeContainers !== false && input.containers?.length) {
    let addedContainers = 0;
    for (const rawContainer of input.containers) {
      if (addedContainers >= 2) break;
      let clean = rawContainer.replace(/\D+/g, '').trim();
      if (clean.length === 20 && clean.startsWith('00')) {
        clean = clean.slice(2);
      }
      if (clean.length < 18) continue;
      if (
        add({
          key: `cont:${clean}`,
          label: `Cont. …${clean.slice(-6)}`,
          query: clean,
          title: `Buscar contenedor SSCC ${clean} en Gmail`,
        })
      ) {
        addedContainers += 1;
      }
    }
  }

  return tokens;
}

/** URL de seguimiento en línea oficial de CorreosChile */
export const CORREOS_CHILE_TRACKING_URL = 'https://www.correos.cl/seguimiento-en-linea';

/** URL con parámetro para consultar directamente en CorreosChile (si su buscador web lo toma de inmediato) */
export function buildCorreosTrackingUrl(code?: string): string {
  if (!code) return CORREOS_CHILE_TRACKING_URL;
  const clean = code.trim().replace(/[\s+()-]+/g, '');
  return `${CORREOS_CHILE_TRACKING_URL}?codigos=${encodeURIComponent(clean)}`;
}

/**
 * Recompone el código continuo de 26 dígitos de Correos de Chile
 * (11 dígitos de encaminamiento + 12 dígitos de envío + 3 dígitos de bulto)
 * sin separadores, espacios ni signos más, listo para pegarse en el rastreo en línea.
 * Ejemplo: "14012715267770004039665001"
 */
export function resolveFullCarrierBarcode(
  pkg: Pick<PackageScan, 'barcode' | 'routing' | 'shipment' | 'packageNumber'>,
  fallbackRouting?: string,
): string {
  const parts = resolvePackageParts(pkg);
  const routing = (parts.routing || fallbackRouting || '').replace(/\D+/g, '');
  const shipment = (parts.shipment || '').replace(/\D+/g, '');
  const packageNumber = (parts.packageNumber || '').replace(/\D+/g, '').padStart(3, '0');

  if (routing.length === 11 && shipment.length === 12 && packageNumber.length === 3) {
    return `${routing}${shipment}${packageNumber}`;
  }

  const rawDigits = (pkg.barcode || '').replace(/\D+/g, '');
  if (rawDigits.length === 26) {
    return rawDigits;
  }

  if (shipment.length === 12) {
    if (routing.length === 11) {
      return `${routing}${shipment}${packageNumber}`;
    }
    return shipment;
  }

  return rawDigits || (pkg.barcode ? pkg.barcode.replace(/[\s+()-]+/g, '') : '');
}

/**
 * Obtiene el código continuo de 26 dígitos para un bulto faltante dentro de un envío conocido
 * combinando el encaminamiento del envío, el número de envío y el número de bulto (ej. "003").
 */
export function resolveMissingPackageBarcode(
  entry: Pick<ShipmentSequenceSummary, 'shipment' | 'routing'>,
  packageNum: number,
): string {
  const routing = (entry.routing || '').replace(/\D+/g, '');
  const shipment = (entry.shipment || '').replace(/\D+/g, '');
  const pkgNum = formatPackageNumber(packageNum);
  if (routing.length === 11 && shipment.length === 12) {
    return `${routing}${shipment}${pkgNum}`;
  }
  if (shipment.length === 12) {
    return shipment;
  }
  return `${entry.shipment}${pkgNum}`;
}

export function formatPackageNumber(num: number): string {
  return String(Math.max(0, Math.floor(num))).padStart(3, '0');
}

/** Comprime secuencias consecutivas de faltantes, ej. [1..11] -> "001–011", [3,7,8,14] -> "003, 007–008, 014". */
export function formatMissingPackageRanges(missingNumbers: number[], maxSegments = 5): string {
  if (missingNumbers.length === 0) return '';
  const sorted = [...new Set(missingNumbers.filter((n) => Number.isFinite(n) && n >= 1))].sort(
    (a, b) => a - b,
  );
  if (sorted.length === 0) return '';

  const segments: Array<{ start: number; end: number; count: number }> = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      segments.push({ start, end, count: end - start + 1 });
      start = sorted[i];
      end = sorted[i];
    }
  }
  segments.push({ start, end, count: end - start + 1 });

  const shown = segments.slice(0, maxSegments);
  const shownText = shown
    .map((seg) =>
      seg.start === seg.end
        ? formatPackageNumber(seg.start)
        : `${formatPackageNumber(seg.start)}–${formatPackageNumber(seg.end)}`,
    )
    .join(', ');

  if (segments.length <= maxSegments) return shownText;
  const hiddenCount = segments.slice(maxSegments).reduce((sum, seg) => sum + seg.count, 0);
  return `${shownText} y ${hiddenCount} más`;
}

export function summarizePackageShipments(
  packages: PackageScan[],
  expectedByShipment?: Record<string, number>,
  manifests?: ManifestShipment[],
): ShipmentSequenceSummary[] {
  const manifestMap = manifests?.length ? buildManifestByShipmentMap(manifests) : undefined;
  const dispatchByOrder = manifests?.length ? buildDispatchByOrderMap(manifests) : undefined;
  const dispatchByContainer = manifests?.length
    ? buildDispatchByContainerMap(manifests)
    : undefined;
  const byShipment = new Map<
    string,
    {
      shipment: string;
      routing?: string;
      nums: Set<number>;
      dates: Set<string>;
      orders: Set<string>;
      invoices: Set<string>;
      totalScans: number;
      highestScanned: number;
      lastAt: number;
    }
  >();

  for (const item of packages) {
    if (item.deletedAt) continue;
    const parts = resolvePackageParts(item);
    if (!parts.shipment || !parts.packageNumber) continue;
    const num = Number.parseInt(parts.packageNumber, 10);
    if (!Number.isFinite(num) || num < 1) continue;

    const dispatch = dispatchByOrder
      ? findDispatchForPackage(parts, dispatchByOrder, dispatchByContainer)
      : undefined;
    const dispatchOrder = parts.orderNumber || (dispatch ? extractOrderNumberFromDispatch(dispatch) : '');
    const dispatchInvoiceList = dispatch?.reference
      ? dispatch.reference
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const existing = byShipment.get(parts.shipment);
    if (existing) {
      existing.nums.add(num);
      if (item.dateLabel) existing.dates.add(item.dateLabel);
      if (dispatchOrder) existing.orders.add(dispatchOrder);
      for (const inv of dispatchInvoiceList) existing.invoices.add(inv);
      existing.totalScans += 1;
      if (num > existing.highestScanned) existing.highestScanned = num;
      if (item.createdAt > existing.lastAt) existing.lastAt = item.createdAt;
      if (!existing.routing && parts.routing) existing.routing = parts.routing;
    } else {
      const dates = new Set<string>();
      if (item.dateLabel) dates.add(item.dateLabel);
      const orders = new Set<string>();
      if (dispatchOrder) orders.add(dispatchOrder);
      const invoices = new Set<string>(dispatchInvoiceList);
      byShipment.set(parts.shipment, {
        shipment: parts.shipment,
        routing: parts.routing,
        nums: new Set([num]),
        dates,
        orders,
        invoices,
        totalScans: 1,
        highestScanned: num,
        lastAt: item.createdAt,
      });
    }
  }

  const summaries: ShipmentSequenceSummary[] = [];
  for (const group of byShipment.values()) {
    const rawDeclared = expectedByShipment?.[group.shipment];
    const declaredTotal =
      typeof rawDeclared === 'number' && Number.isFinite(rawDeclared) && rawDeclared >= 1
        ? Math.min(999, Math.floor(rawDeclared))
        : undefined;
    const manifest = manifestMap?.get(group.shipment);
    const manifestExpectedPackages =
      manifest &&
      Number.isFinite(manifest.expectedPackages) &&
      manifest.expectedPackages >= 1
        ? Math.min(999, Math.floor(manifest.expectedPackages))
        : undefined;
    const targetFromRule = declaredTotal ?? manifestExpectedPackages ?? 0;
    const expectedTotal = Math.max(group.highestScanned, targetFromRule);
    const missingNumbers: number[] = [];
    for (let n = 1; n <= expectedTotal; n += 1) {
      if (!group.nums.has(n)) missingNumbers.push(n);
    }
    const scannedNumbers = [...group.nums].sort((a, b) => a - b);
    const dates = [...group.dates].sort((a, b) => a.localeCompare(b));
    const dispatchOrders = [...group.orders];
    const dispatchInvoices = [...group.invoices];
    summaries.push({
      shipment: group.shipment,
      routing: group.routing,
      scannedNumbers,
      totalScans: group.totalScans,
      highestScanned: group.highestScanned,
      declaredTotal,
      expectedTotal,
      missingNumbers,
      missingSummary: formatMissingPackageRanges(missingNumbers),
      dates,
      firstDate: dates[0] ?? '',
      lastDate: dates[dates.length - 1] ?? '',
      lastAt: group.lastAt,
      ...(dispatchOrders.length > 0 ? { dispatchOrders } : {}),
      ...(dispatchInvoices.length > 0 ? { dispatchInvoices } : {}),
      ...(manifest
        ? {
            manifestRecipient: manifest.recipient,
            manifestCommune: manifest.commune,
            manifestReference: manifest.reference,
            manifestNumber: manifest.manifestNumber,
            manifestDate: manifest.manifestDate,
            manifestProduct: manifest.product,
            manifestExpectedPackages,
          }
        : {}),
    });
  }

  return summaries.sort((a, b) => {
    const aMissing = a.missingNumbers.length > 0 ? 1 : 0;
    const bMissing = b.missingNumbers.length > 0 ? 1 : 0;
    if (aMissing !== bMissing) return bMissing - aMissing;
    return b.lastAt - a.lastAt;
  });
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatPackageDateParts(createdAt: number): {
  dateLabel: string;
  dayLabel: string;
  timeLabel: string;
} {
  const date = new Date(Number.isFinite(createdAt) ? createdAt : Date.now());
  const dateLabel = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  const dayLabel = WEEKDAYS_ES[date.getDay()] ?? 'Día';
  const timeLabel = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  return { dateLabel, dayLabel, timeLabel };
}

export function todayDateLabel(): string {
  return formatPackageDateParts(Date.now()).dateLabel;
}

export function formatPackageDayHeading(dateLabel: string): string {
  const match = dateLabel.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateLabel;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  const today = todayDateLabel();
  const formatted = new Intl.DateTimeFormat('es-CL', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return dateLabel === today ? `Hoy (${formatted})` : formatted;
}

export function packageReportCsv(
  packages: PackageScan[],
  manifests?: ManifestShipment[],
): string {
  const manifestMap = manifests?.length ? buildManifestByShipmentMap(manifests) : undefined;
  const rows = packages
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((item) => {
      const parts = resolvePackageParts(item);
      const formatted = parsePackageBarcode(item.barcode).formatted || item.barcode;
      const manifest = parts.shipment ? manifestMap?.get(parts.shipment) : undefined;
      return [
        new Date(item.createdAt).toISOString(),
        item.dateLabel,
        item.dayLabel,
        item.timeLabel,
        formatted,
        parts.routing ?? '',
        parts.shipment ?? '',
        parts.packageNumber ?? '',
        parts.containerCode ?? '',
        parts.orderNumber ?? '',
        manifest?.recipient ?? '',
        manifest?.commune ?? '',
        manifest?.reference ?? '',
        manifest?.manifestNumber ?? '',
      ];
    });
  return toCsv(
    [
      'Timestamp',
      'Fecha',
      'Día',
      'Hora',
      'Código',
      'Encaminamiento',
      'N° Envío',
      'N° Bulto',
      'Contenedor SSCC',
      'Orden',
      'Destinatario',
      'Comuna',
      'Referencia',
      'Manifiesto',
    ],
    rows,
  );
}

export function packageReportFilename(dateFilter: string): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const scope = dateFilter === 'all' ? 'historico' : safeFilename(dateFilter || stamp);
  return `bultos-cerrados-${scope}.csv`;
}

export interface ShipmentPrintItem {
  id: string;
  packageNumber: string;
  routing?: string;
  containerCode?: string;
  orderNumber?: string;
  dateLabel: string;
  dayLabel: string;
  timeLabel: string;
  createdAt: number;
  formattedBarcode: string;
  repeatedNumber: boolean;
}

export interface ShipmentPrintDetail {
  summary: ShipmentSequenceSummary;
  fullMissingSummary: string;
  items: ShipmentPrintItem[];
}

export function buildShipmentPrintDetails(
  packages: PackageScan[],
  summaries: ShipmentSequenceSummary[],
  selectedShipments: string[],
): ShipmentPrintDetail[] {
  const selectedSet = new Set(selectedShipments);
  const targetSummaries =
    selectedSet.size > 0
      ? summaries.filter((entry) => selectedSet.has(entry.shipment))
      : summaries;

  return targetSummaries.map((summary) => {
    const rawItems = packages
      .filter((item) => !item.deletedAt && resolvePackageParts(item).shipment === summary.shipment)
      .sort((a, b) => {
        const partsA = resolvePackageParts(a);
        const partsB = resolvePackageParts(b);
        const numA = Number.parseInt(partsA.packageNumber ?? '0', 10);
        const numB = Number.parseInt(partsB.packageNumber ?? '0', 10);
        if (numA !== numB) return numA - numB;
        return a.createdAt - b.createdAt;
      });

    const seenNumbers = new Set<string>();
    const items: ShipmentPrintItem[] = rawItems.map((item) => {
      const parts = resolvePackageParts(item);
      const pkgNum = parts.packageNumber ?? '—';
      const repeatedNumber = pkgNum !== '—' && seenNumbers.has(pkgNum);
      if (pkgNum !== '—') seenNumbers.add(pkgNum);
      return {
        id: item.id,
        packageNumber: pkgNum,
        routing: parts.routing,
        containerCode: parts.containerCode,
        orderNumber: parts.orderNumber,
        dateLabel: item.dateLabel,
        dayLabel: item.dayLabel,
        timeLabel: item.timeLabel,
        createdAt: item.createdAt,
        formattedBarcode: parsePackageBarcode(item.barcode).formatted || item.barcode,
        repeatedNumber,
      };
    });

    return {
      summary,
      fullMissingSummary: formatMissingPackageRanges(summary.missingNumbers, 999),
      items,
    };
  });
}

