import type { CatalogProduct } from '../types';
import { parseBarcodeList } from './barcode';

export type ExcelCatalogResult = {
  products: CatalogProduct[];
  sheet: string;
  headers: string[];
  sourceRows: number;
  duplicateSkus: string[];
  emptyStockRows: number;
};

const SKU_ALIASES = ['codigo sku', 'sku', 'codigo', 'codigo interno', 'cod interno', 'cod'];
const NAME_ALIASES = ['descripcion', 'producto', 'nombre', 'nombre producto', 'detalle', 'articulo'];
const PROVIDER_ALIASES = ['proveedor', 'provider', 'laboratorio', 'fabricante'];
const STOCK_ALIASES = ['stock', 'stock actual', 'cantidad', 'cantidad actual', 'existencia', 'existencias', 'saldo', 'inventario'];
const BARCODE_ALIASES = [
  'codigo de barras',
  'codigo barras',
  'cod barras',
  'codigo barra',
  'barras',
  'barcode',
  'ean',
  'ean13',
  'upc',
  'cod barra',
  'codigo ean',
];

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function number(value: unknown): number {
  const raw = text(value).replace(/\s/g, '');
  if (!raw) return 0;
  const normalized = /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw.replace(',', '.');
  const result = Number(normalized);
  return Number.isFinite(result) ? result : 0;
}

function findColumn(headers: string[], aliases: string[]): number {
  return headers.findIndex((header) => aliases.includes(header));
}

function detectHeaderRow(rows: unknown[][]): {
  headerRowIndex: number;
  headerRow: unknown[];
  skuColumn: number;
  nameColumn: number;
  providerColumn: number;
  stockColumn: number;
  barcodeColumn: number;
} {
  let best = {
    score: -1,
    headerRowIndex: 0,
    headerRow: rows[0] ?? [],
    skuColumn: -1,
    nameColumn: -1,
    providerColumn: -1,
    stockColumn: -1,
    barcodeColumn: -1,
  };

  const limit = Math.min(rows.length, 25);
  for (let r = 0; r < limit; r += 1) {
    const row = rows[r] ?? [];
    const normalized = row.map(normalizeHeader);
    const skuColumn = findColumn(normalized, SKU_ALIASES);
    const nameColumn = findColumn(normalized, NAME_ALIASES);
    const providerColumn = findColumn(normalized, PROVIDER_ALIASES);
    const stockColumn = findColumn(normalized, STOCK_ALIASES);
    const barcodeColumn = findColumn(normalized, BARCODE_ALIASES);

    let score = 0;
    if (skuColumn >= 0) score += 4;
    if (nameColumn >= 0) score += 3;
    if (stockColumn >= 0) score += 2;
    if (barcodeColumn >= 0) score += 2;
    if (providerColumn >= 0) score += 1;

    if (score > best.score) {
      best = {
        score,
        headerRowIndex: r,
        headerRow: row,
        skuColumn,
        nameColumn,
        providerColumn,
        stockColumn,
        barcodeColumn,
      };
    }
  }

  return best;
}

export function parseCatalogRows(rows: unknown[][], sheetName = 'Excel'): ExcelCatalogResult {
  if (!rows.length) throw new Error('La hoja de Excel está vacía.');

  const {
    headerRowIndex,
    headerRow,
    skuColumn,
    nameColumn,
    providerColumn,
    stockColumn,
    barcodeColumn,
  } = detectHeaderRow(rows);

  if (skuColumn < 0) throw new Error('No encontré la columna «Código SKU».');
  if (nameColumn < 0) throw new Error('No encontré la columna «Descripción».');
  if (stockColumn < 0) throw new Error('No encontré la columna «Stock».');

  const products: CatalogProduct[] = [];
  const duplicateCounts = new Map<string, number>();
  let emptyStockRows = 0;

  for (const row of rows.slice(headerRowIndex + 1)) {
    const sku = text(row[skuColumn]);
    if (!sku) continue;
    const name = text(row[nameColumn]) || sku;
    const stockValue = text(row[stockColumn]);
    const stock = number(stockValue);
    if (!stockValue) emptyStockRows += 1;
    duplicateCounts.set(sku, (duplicateCounts.get(sku) ?? 0) + 1);
    const extraBarcodes =
      barcodeColumn >= 0 ? parseBarcodeList(text(row[barcodeColumn])) : [];
    const barcodes = [...new Set([sku, ...extraBarcodes])].filter(Boolean);
    products.push({
      sku,
      name,
      barcodes,
      expectedQty: stock,
      hasStock: true,
      provider: providerColumn >= 0 ? text(row[providerColumn]) || undefined : undefined,
    });
  }

  if (products.length === 0) throw new Error('No encontré productos con SKU en el archivo.');
  return {
    products,
    sheet: sheetName,
    headers: headerRow.map(text),
    sourceRows: rows.length - headerRowIndex - 1,
    duplicateSkus: [...duplicateCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([sku]) => sku),
    emptyStockRows,
  };
}

export async function parseExcelCatalog(file: File): Promise<ExcelCatalogResult> {
  // Excel se carga bajo demanda para no penalizar el arranque de la app
  // cuando el usuario sólo va a contar con el catálogo ya sincronizado.
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: 'array',
    raw: false,
    cellText: true,
  });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error('El archivo Excel no contiene hojas.');

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });
  return parseCatalogRows(rows, sheetName);
}
