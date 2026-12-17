import type { PackageScan } from '../types';
import { normalizeCode } from './barcode';
import { safeFilename, toCsv } from './format';

const WEEKDAYS_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

export interface ParsedPackageBarcode {
  /** Código compacto sin separadores (26 dígitos para etiquetas estándar). */
  raw: string;
  /** Formato legible para guardar y mostrar: "encaminamiento + envío + bulto" cuando aplica. */
  formatted: string;
  routing?: string;
  shipment?: string;
  packageNumber?: string;
}

/**
 * Desglosa etiquetas logísticas de 26 dígitos (11 encaminamiento + 12 envío + 3 bulto),
 * tolerando lecturas directas del escáner o separadas por '+', '-' o espacios.
 */
export function parsePackageBarcode(input: string): ParsedPackageBarcode {
  const clean = normalizeCode(input);
  if (!clean) {
    return { raw: '', formatted: '' };
  }

  const segmented = clean.match(/^(\d{11})[\s+\-/]+(\d{12})[\s+\-/]+(\d{3})$/);
  if (segmented) {
    const [, routing, shipment, packageNumber] = segmented;
    return {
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
      raw: clean,
      formatted: `${routing} + ${shipment} + ${packageNumber}`,
      routing,
      shipment,
      packageNumber,
    };
  }

  return {
    raw: clean,
    formatted: clean,
  };
}

/** Clave canónica para comparar duplicados sin importar si el código tiene separadores o no. */
export function packageBarcodeKey(barcode: string): string {
  const parsed = parsePackageBarcode(barcode);
  return parsed.raw || normalizeCode(barcode);
}

export function resolvePackageParts(pkg: Pick<PackageScan, 'barcode' | 'routing' | 'shipment' | 'packageNumber'>): {
  routing?: string;
  shipment?: string;
  packageNumber?: string;
} {
  if (pkg.routing && pkg.shipment && pkg.packageNumber) {
    return {
      routing: pkg.routing,
      shipment: pkg.shipment,
      packageNumber: pkg.packageNumber,
    };
  }
  const parsed = parsePackageBarcode(pkg.barcode);
  return {
    routing: pkg.routing || parsed.routing,
    shipment: pkg.shipment || parsed.shipment,
    packageNumber: pkg.packageNumber || parsed.packageNumber,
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
  lastAt: number;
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
): ShipmentSequenceSummary[] {
  const byShipment = new Map<
    string,
    {
      shipment: string;
      routing?: string;
      nums: Set<number>;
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

    const existing = byShipment.get(parts.shipment);
    if (existing) {
      existing.nums.add(num);
      existing.totalScans += 1;
      if (num > existing.highestScanned) existing.highestScanned = num;
      if (item.createdAt > existing.lastAt) existing.lastAt = item.createdAt;
      if (!existing.routing && parts.routing) existing.routing = parts.routing;
    } else {
      byShipment.set(parts.shipment, {
        shipment: parts.shipment,
        routing: parts.routing,
        nums: new Set([num]),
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
    const expectedTotal = Math.max(group.highestScanned, declaredTotal ?? 0);
    const missingNumbers: number[] = [];
    for (let n = 1; n <= expectedTotal; n += 1) {
      if (!group.nums.has(n)) missingNumbers.push(n);
    }
    const scannedNumbers = [...group.nums].sort((a, b) => a - b);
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
      lastAt: group.lastAt,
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

export function packageReportCsv(packages: PackageScan[]): string {
  const rows = packages
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((item) => {
      const parts = resolvePackageParts(item);
      const formatted = parsePackageBarcode(item.barcode).formatted || item.barcode;
      return [
        new Date(item.createdAt).toISOString(),
        item.dateLabel,
        item.dayLabel,
        item.timeLabel,
        formatted,
        parts.routing ?? '',
        parts.shipment ?? '',
        parts.packageNumber ?? '',
      ];
    });
  return toCsv(
    ['Timestamp', 'Fecha', 'Día', 'Hora', 'Código', 'Encaminamiento', 'N° Envío', 'N° Bulto'],
    rows,
  );
}

export function packageReportFilename(dateFilter: string): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const scope = dateFilter === 'all' ? 'historico' : safeFilename(dateFilter || stamp);
  return `bultos-cerrados-${scope}.csv`;
}
