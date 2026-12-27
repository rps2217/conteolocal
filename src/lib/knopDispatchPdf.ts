import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { ManifestShipment } from '../types';

if (typeof window !== 'undefined' && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
}

export const DISPATCH_PRODUCT_MARKER = 'AVISO_DESPACHO';
export const DISPATCH_MANIFEST_PREFIX = 'ORD-';
export const DISPATCH_ID_PREFIX = 'ord_';

export interface ParsedKnopDispatch {
  isDispatchPdf: boolean;
  orderNumber: string;
  erpCode: string;
  dispatchDate: string;
  invoices: string[];
  recipient: string;
  commune: string;
  containerCodes: string[];
  textSample: string;
}

export function isOrderDispatchManifest(
  entry: Pick<ManifestShipment, 'id' | 'manifestNumber' | 'product' | 'shipment'>,
): boolean {
  return (
    entry.product === DISPATCH_PRODUCT_MARKER ||
    entry.manifestNumber?.startsWith(DISPATCH_MANIFEST_PREFIX) ||
    entry.shipment?.startsWith(DISPATCH_MANIFEST_PREFIX) ||
    entry.id?.startsWith(DISPATCH_ID_PREFIX)
  );
}

export function extractOrderNumberFromDispatch(
  entry: Pick<ManifestShipment, 'id' | 'manifestNumber' | 'shipment'>,
): string {
  const candidates = [entry.shipment, entry.manifestNumber, entry.id];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.replace(/^(?:ORD-|ord_)/i, '').trim();
    if (/^\d{4,10}$/.test(cleaned)) return cleaned;
  }
  return '';
}

export function extractInvoiceNumbers(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const sectionMatches = text.matchAll(
    /FACTURA\/?S?\s*:?\s*([\s\S]{1,120}?)(?:\(\s*Total|IDENTIFICACI[OÓ]N|PEDIDO|CODIGO\s+ERP|ORIGEN\s+DE\s+ENV|RAZ[OÓ]N\s+SOCIAL|FECHA|$)/gi,
  );
  for (const match of sectionMatches) {
    const segment = match[1] ?? '';
    for (const numMatch of segment.matchAll(/\b(\d{4,12})\b/g)) {
      const inv = numMatch[1];
      if (!seen.has(inv)) {
        seen.add(inv);
        out.push(inv);
      }
    }
  }
  return out;
}

function normalizeDateDdMmYyyy(raw: string): string {
  const m = raw.match(/(\d{1,2})[/-](\d{1,2})[/-](20\d{2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}-${m[3]}`;
}

function extractCommuneFromAddress(address: string): string {
  const trimmed = address.trim();
  if (!trimmed) return '';
  const commaParts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
  if (commaParts.length >= 2) {
    return commaParts[commaParts.length - 1].toUpperCase();
  }
  return '';
}

export function parseKnopDispatchText(
  fullText: string,
  subjectFallback = '',
): ParsedKnopDispatch {
  const compact = fullText.replace(/\s+/g, ' ').trim();
  const isDispatchPdf =
    /AVISO\s+DE\s+DESPACHO/i.test(compact) ||
    (/FACTURA\/?S?\s*:/i.test(compact) && /LABORATORIOS\s+KNOP|CONTENEDOR\s*:/i.test(compact));

  const orderMatch =
    compact.match(/AVISO\s+DE\s+DESPACHO\s*:?\s*(\d{4,10})/i) ||
    compact.match(/orden\s+Nro\.?\s*(\d{4,10})/i) ||
    subjectFallback.match(/orden\s+Nro\.?\s*(\d{4,10})/i) ||
    subjectFallback.match(/\b(\d{5,8})\b/);

  const erpMatch =
    compact.match(/C[OÓ]DIGO\s+ERP\s*:?\s*(\d{4,12})/i) ||
    subjectFallback.match(/ERP\s*:?\s*(\d{4,12})/i);

  const dateMatch = compact.match(/FECHA\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]20\d{2})/i);
  const invoices = extractInvoiceNumbers(compact);

  const recipientMatch = compact.match(
    /RAZ[OÓ]N\s+SOCIAL\s*:?\s*([\s\S]{2,60}?)(?=\s+CUIT\s*:|\s+DIRECCI[OÓ]N|\s+TRANSPORTE|$)/i,
  );
  const addressMatch = compact.match(
    /DIRECCI[OÓ]N\s+ENTREGA\s*:?\s*([\s\S]{2,120}?)(?=\s+TRANSPORTE\s*:|\s+CHOFER\s*:|\s+OBSERVACIONES|$)/i,
  );

  const containerCodes = new Set<string>();
  const containerSectionMatch = compact.match(
    /CONTENEDOR\s*:?\s*([\s\S]{6,80}?)(?=\s+PRECINTO\s*:|\s+PESO\s*:|\s+C[OÓ]DIGO\s+PRODUCTO|$)/i,
  );
  if (containerSectionMatch) {
    for (const cm of containerSectionMatch[1].matchAll(/\b(\d{18,20})\b/g)) {
      containerCodes.add(cm[1]);
    }
  }

  return {
    isDispatchPdf,
    orderNumber: orderMatch ? orderMatch[1].trim() : '',
    erpCode: erpMatch ? erpMatch[1].trim() : '',
    dispatchDate: dateMatch ? normalizeDateDdMmYyyy(dateMatch[1]) : '',
    invoices,
    recipient: recipientMatch ? recipientMatch[1].trim() : '',
    commune: addressMatch ? extractCommuneFromAddress(addressMatch[1]) : '',
    containerCodes: [...containerCodes],
    textSample: compact.slice(0, 260),
  };
}

/**
 * Lee un PDF "Aviso de despacho de la orden Nro. ..." de Laboratorios Knop
 * (texto seleccionable) y extrae orden, factura/s, contenedor SSCC, fecha y local.
 */
export async function parseKnopDispatchPdf(
  input: Uint8Array | ArrayBuffer,
  options: { subject?: string } = {},
): Promise<ParsedKnopDispatch> {
  const safeBytes = input instanceof Uint8Array ? input.slice() : new Uint8Array(input.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data: safeBytes, useSystemFonts: true });
  const doc = await loadingTask.promise;
  try {
    const pagesToRead = Math.min(doc.numPages, 2);
    const chunks: string[] = [];
    for (let pageNum = 1; pageNum <= pagesToRead; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const tc = await page.getTextContent();
      const pageText = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter((s) => s.trim().length > 0)
        .join(' ');
      if (pageText) chunks.push(pageText);
      // En estos avisos la cabecera con Orden y FACTURA/S siempre viene en la página 1.
      if (pageNum === 1) {
        const firstPass = parseKnopDispatchText(pageText, options.subject);
        if (firstPass.isDispatchPdf && firstPass.orderNumber && firstPass.invoices.length > 0) {
          return firstPass;
        }
      }
    }
    return parseKnopDispatchText(chunks.join(' '), options.subject);
  } finally {
    await loadingTask.destroy();
  }
}

export function buildDispatchManifestEntry(
  parsed: ParsedKnopDispatch,
  options: {
    source: ManifestShipment['source'];
    gmailMessageId?: string;
    importedAt?: number;
  },
): ManifestShipment | null {
  if (!parsed.orderNumber) return null;
  return {
    id: `${DISPATCH_ID_PREFIX}${parsed.orderNumber}`,
    manifestNumber: `${DISPATCH_MANIFEST_PREFIX}${parsed.orderNumber}`,
    manifestDate: parsed.dispatchDate,
    ...(parsed.erpCode ? { account: parsed.erpCode } : {}),
    ...(parsed.containerCodes[0] ? { communeOrigin: parsed.containerCodes[0] } : {}),
    product: DISPATCH_PRODUCT_MARKER,
    recipient: parsed.recipient || 'FK LOCAL 121',
    ...(parsed.commune ? { commune: parsed.commune } : {}),
    ...(parsed.invoices.length > 0 ? { reference: parsed.invoices.join(', ') } : {}),
    shipment: `${DISPATCH_MANIFEST_PREFIX}${parsed.orderNumber}`,
    expectedPackages: 1,
    source: options.source,
    ...(options.gmailMessageId ? { gmailMessageId: options.gmailMessageId } : {}),
    importedAt: options.importedAt ?? Date.now(),
  };
}
