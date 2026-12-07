import type { CatalogProduct } from '../types';

/** Limpia un código leído: quita controles, espacios de borde y prefijos GS1. */
export function normalizeCode(raw: string): string {
  let value = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (value.startsWith(']C1')) value = value.slice(3).trim();
  return value;
}

/** Variantes razonables para tolerar planillas con ceros a la izquierda. */
export function codeVariants(raw: string): string[] {
  const base = normalizeCode(raw);
  if (!base) return [];
  const compact = base.replace(/\s+/g, '');
  const upper = base.toUpperCase();
  const noZeros = base.replace(/^0+/, '');
  const candidates = [base, compact, upper, upper.replace(/\s+/g, ''), noZeros];
  if (/^\d+$/.test(base)) {
    candidates.push(base.replace(/^0+/, ''), base.padStart(13, '0'), base.padStart(12, '0'));
  }
  return [...new Set(candidates.filter(Boolean))];
}

export function eanCheckDigit(base: string): number {
  const digits = base.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = Number(digits[digits.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** Valida EAN-8/12/13/14 y UPC-A (se valida como EAN-13 con cero inicial). */
export function isValidEan(raw: string): boolean {
  const code = normalizeCode(raw);
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  const base = code.slice(0, -1);
  return eanCheckDigit(base) === Number(code.slice(-1));
}

export function parseBarcodeList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => parseBarcodeList(item));
  }
  const text = String(raw ?? '').trim();
  if (!text) return [];
  return [
    ...new Set(
      text
        .split(/[,;|/\n\r\t]+|\s{2,}/)
        .map((part) => normalizeCode(part))
        .filter((part) => part.length > 0 && part.length <= 64),
    ),
  ];
}

export interface CatalogIndex {
  byBarcode: Map<string, CatalogProduct>;
  bySku: Map<string, CatalogProduct>;
}

export function buildCatalogIndex(products: CatalogProduct[]): CatalogIndex {
  const byBarcode = new Map<string, CatalogProduct>();
  const bySku = new Map<string, CatalogProduct>();
  for (const product of products) {
    for (const variant of codeVariants(product.sku)) {
      if (!bySku.has(variant.toUpperCase())) bySku.set(variant.toUpperCase(), product);
    }
    for (const barcode of product.barcodes) {
      for (const variant of codeVariants(barcode)) {
        if (!byBarcode.has(variant)) byBarcode.set(variant, product);
        if (!byBarcode.has(variant.toUpperCase())) {
          byBarcode.set(variant.toUpperCase(), product);
        }
      }
    }
  }
  return { byBarcode, bySku };
}

export function findProductByCode(
  index: CatalogIndex,
  raw: string,
): CatalogProduct | undefined {
  for (const variant of codeVariants(raw)) {
    const hit = index.byBarcode.get(variant) ?? index.byBarcode.get(variant.toUpperCase());
    if (hit) return hit;
  }
  for (const variant of codeVariants(raw)) {
    const hit = index.bySku.get(variant.toUpperCase());
    if (hit) return hit;
  }
  return undefined;
}

export function searchProducts(
  products: CatalogProduct[],
  query: string,
  limit = 40,
): CatalogProduct[] {
  const term = query.trim().toLowerCase();
  if (!term) return products.slice(0, limit);
  const tokens = term.split(/\s+/).filter(Boolean);
  const scored: Array<{ product: CatalogProduct; score: number }> = [];
  for (const product of products) {
    const haystack = `${product.sku} ${product.name} ${product.barcodes.join(' ')} ${
      product.category ?? ''
    } ${product.location ?? ''}`.toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    let score = 0;
    if (product.sku.toLowerCase() === term) score += 100;
    if (product.name.toLowerCase().startsWith(term)) score += 40;
    if (product.barcodes.some((code) => code.toLowerCase() === term)) score += 80;
    score += Math.max(0, 20 - product.name.length / 10);
    scored.push({ product, score });
  }
  scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return scored.slice(0, limit).map((entry) => entry.product);
}
