import type { ManifestShipment } from '../types';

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
