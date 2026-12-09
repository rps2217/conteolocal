import type { CatalogProduct } from '../types';

export type ExcelCatalogResult = {
  products: CatalogProduct[];
  sheet: string;
  headers: string[];
  sourceRows: number;
  duplicateSkus: string[];
  emptyStockRows: number;
};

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
  const normalized = /^\-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw.replace(',', '.');
  const result = Number(normalized);
  return Number.isFinite(result) ? result : 0;
}

function findColumn(headers: string[], aliases: string[]): number {
  return headers.findIndex((header) => aliases.includes(header));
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
  const headerRowIndex = rows.findIndex((row) => row.some((cell) => normalizeHeader(cell) === 'codigo sku'));
  const headerRow = headerRowIndex >= 0 ? rows[headerRowIndex] : rows[0] ?? [];
  const headers = headerRow.map(normalizeHeader);
  const skuColumn = findColumn(headers, ['codigo sku', 'sku', 'codigo', 'codigo interno']);
  const nameColumn = findColumn(headers, ['descripcion', 'producto', 'nombre', 'nombre producto']);
  const providerColumn = findColumn(headers, ['proveedor', 'provider', 'laboratorio', 'fabricante']);
  const stockColumn = findColumn(headers, ['stock', 'stock actual', 'cantidad', 'existencia', 'saldo']);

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
    products.push({
      sku,
      name,
      barcodes: [sku],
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
