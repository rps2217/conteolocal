import type { ManifestShipment } from '../types';

export const ANALYZED_ATTACHMENTS_STORAGE_KEY = 'conteopro:analyzed-gmail-attachments:v1';
export const MAX_ANALYZED_ATTACHMENTS = 500;

export type PersistedAnalysisStatus =
  | 'loaded'
  | 'already_loaded'
  | 'has_commune_only'
  | 'has_commune_unparsed'
  | 'other_stores'
  | 'no_commune'
  | 'scanned'
  | 'unrecognized';

export interface PersistedAttachmentAnalysis {
  key: string;
  messageId: string;
  attachmentIndex: number;
  filename: string;
  status: PersistedAnalysisStatus;
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  summary: string;
  rowsDetected: number;
  entriesAdded: number;
  alreadyLoaded: number;
  hasTargetCommuneInText: boolean;
  isLikelyScanned: boolean;
  manifestNumber?: string;
  manifestDate?: string;
  importedShipments?: Array<{ shipment: string; reference?: string; expectedPackages?: number }>;
  usedDriveOcr?: boolean;
  decodedBarcodesCount?: number;
  unreadableTrackingCount?: number;
  analyzedAt: number;
}

export interface GmailAttachmentIdentity {
  messageId: string;
  attachmentIndex: number;
  filename: string;
}

export function buildGmailAttachmentKey(item: GmailAttachmentIdentity): string {
  return `${item.messageId}:${item.attachmentIndex}:${item.filename}`;
}

export function trimAnalyzedAttachments(
  map: Record<string, PersistedAttachmentAnalysis>,
  maxEntries = MAX_ANALYZED_ATTACHMENTS,
): Record<string, PersistedAttachmentAnalysis> {
  const entries = Object.entries(map);
  if (entries.length <= maxEntries) return map;
  entries.sort((a, b) => (b[1].analyzedAt || 0) - (a[1].analyzedAt || 0));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

export function loadAnalyzedAttachments(): Record<string, PersistedAttachmentAnalysis> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(ANALYZED_ATTACHMENTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, PersistedAttachmentAnalysis>;
  } catch {
    return {};
  }
}

export function saveAnalyzedAttachment(
  current: Record<string, PersistedAttachmentAnalysis>,
  entry: PersistedAttachmentAnalysis,
): Record<string, PersistedAttachmentAnalysis> {
  const next = trimAnalyzedAttachments({
    ...current,
    [entry.key]: entry,
  });
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ANALYZED_ATTACHMENTS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Si localStorage está lleno o bloqueado, se mantiene al menos en memoria.
  }
  return next;
}

export function buildImportedManifestIndex(
  manifests: ManifestShipment[],
): Map<string, ManifestShipment[]> {
  const byMessageId = new Map<string, ManifestShipment[]>();
  for (const mf of manifests) {
    if (mf.deletedAt || !mf.gmailMessageId) continue;
    const list = byMessageId.get(mf.gmailMessageId);
    if (list) list.push(mf);
    else byMessageId.set(mf.gmailMessageId, [mf]);
  }
  return byMessageId;
}

export function buildImportedFallbackAnalysis(
  item: GmailAttachmentIdentity,
  entries: ManifestShipment[],
): PersistedAttachmentAnalysis | null {
  if (!entries || entries.length === 0) return null;
  const first = entries[0];
  const manifestNumbers = [...new Set(entries.map((e) => e.manifestNumber).filter(Boolean))];
  const shipments = entries
    .filter((e) => e.shipment)
    .map((e) => ({
      shipment: e.shipment,
      ...(e.reference ? { reference: e.reference } : {}),
      ...(e.expectedPackages ? { expectedPackages: e.expectedPackages } : {}),
    }));

  const countLabel =
    shipments.length === 1 ? '1 envío guardado' : `${shipments.length} envíos guardados`;

  return {
    key: buildGmailAttachmentKey(item),
    messageId: item.messageId,
    attachmentIndex: item.attachmentIndex,
    filename: item.filename,
    status: 'already_loaded',
    label: 'Ya importado',
    tone: 'success',
    summary: `Ya existe en tus manifiestos guardados (${countLabel}${manifestNumbers.length ? ` · ${manifestNumbers.join(', ')}` : ''}).`,
    rowsDetected: shipments.length,
    entriesAdded: 0,
    alreadyLoaded: shipments.length,
    hasTargetCommuneInText: true,
    isLikelyScanned: false,
    manifestNumber: first.manifestNumber,
    manifestDate: first.manifestDate,
    importedShipments: shipments,
    analyzedAt: Math.max(...entries.map((e) => e.importedAt || 0)),
  };
}

export function resolveAttachmentAnalysis(
  item: GmailAttachmentIdentity,
  persistedMap: Record<string, PersistedAttachmentAnalysis>,
  importedByMessageId: Map<string, ManifestShipment[]>,
): PersistedAttachmentAnalysis | null {
  const key = buildGmailAttachmentKey(item);
  const persisted = persistedMap[key];
  if (persisted) return persisted;
  const imported = importedByMessageId.get(item.messageId);
  if (imported && imported.length > 0) {
    return buildImportedFallbackAnalysis(item, imported);
  }
  return null;
}
