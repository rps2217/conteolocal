import {
  buildGmailAttachmentKey,
  type PersistedAttachmentAnalysis,
} from '../../lib/analyzedAttachments';
import type { GmailManifestEmailItem } from '../../lib/api';
import type { AttachmentAnalysisResult } from '../../store/types';

export interface EmailAnalysisState {
  status:
    | 'loaded'
    | 'already_loaded'
    | 'has_commune_only'
    | 'has_commune_unparsed'
    | 'other_stores'
    | 'no_commune'
    | 'scanned'
    | 'unrecognized'
    | 'error';
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  summary: string;
  rowsDetected: number;
  entriesAdded: number;
  alreadyLoaded: number;
  hasTargetCommuneInText: boolean;
  isLikelyScanned: boolean;
  pageTextSample: string;
  communeOnlyMatches: Array<{
    rowNumber?: number;
    recipient: string;
    commune: string;
    reference?: string;
    shipment?: string;
  }>;
  warnings: string[];
  pdfBlobUrl?: string;
  usedDriveOcr?: boolean;
  manifestNumber?: string;
  manifestDate?: string;
  ocrMatchedLines?: string[];
  ocrTableRowCount?: number;
  ocrTableSource?: 'html' | 'doc' | 'none';
  ocrMatchedRowCells?: string[][];
  ocrCandidateTrackingNumbers?: string[];
  ocrCandidateReferences?: string[];
  importedShipments?: Array<{ shipment: string; reference?: string; expectedPackages?: number }>;
  decodedBarcodesCount?: number;
  unreadableTrackingCount?: number;
}

export function emailItemKey(item: GmailManifestEmailItem): string {
  return buildGmailAttachmentKey(item);
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function cleanSenderName(from: string): string {
  const angle = from.match(/<([^>]+)>/);
  return angle ? angle[1].trim() : from.trim();
}

export function persistedToEmailAnalysisState(
  stored: PersistedAttachmentAnalysis,
): EmailAnalysisState {
  return {
    status: stored.status,
    label: stored.label,
    tone: stored.tone,
    summary: stored.summary,
    rowsDetected: stored.rowsDetected,
    entriesAdded: stored.entriesAdded,
    alreadyLoaded: stored.alreadyLoaded,
    hasTargetCommuneInText: stored.hasTargetCommuneInText,
    isLikelyScanned: stored.isLikelyScanned,
    pageTextSample: '',
    communeOnlyMatches: [],
    warnings: [],
    usedDriveOcr: stored.usedDriveOcr,
    manifestNumber: stored.manifestNumber,
    manifestDate: stored.manifestDate,
    importedShipments: stored.importedShipments,
    decodedBarcodesCount: stored.decodedBarcodesCount,
    unreadableTrackingCount: stored.unreadableTrackingCount,
  };
}

export function buildEmailAnalysisState(
  res: AttachmentAnalysisResult,
  item: GmailManifestEmailItem,
  options: {
    activeCommuneFilter: string;
    activeRecipientFilter: string;
    pdfBlobUrl?: string;
  },
): EmailAnalysisState {
  const communeWord = options.activeCommuneFilter || 'ANTOFAGASTA';
  const ocrTag = res.usedDriveOcr ? 'Drive OCR: ' : '';
  const barcodeCount = res.decodedBarcodes?.length ?? 0;
  const barcodeNote =
    barcodeCount > 0 ? ` (${barcodeCount} código(s) de barras leídos)` : '';
  const { pdfBlobUrl } = options;

  let nextState: EmailAnalysisState;

  if (!res.ok) {
    nextState = {
      status: 'error',
      label: 'Error',
      tone: 'danger',
      summary: res.message || 'No se pudo descargar o leer este PDF.',
      rowsDetected: 0,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: false,
      isLikelyScanned: false,
      pageTextSample: '',
      communeOnlyMatches: [],
      warnings: [],
      pdfBlobUrl,
    };
  } else if (res.entriesAdded > 0) {
    nextState = {
      status: 'loaded',
      label: `${ocrTag}Cargados ${res.entriesAdded}`,
      tone: 'success',
      summary: `Se importaron ${res.entriesAdded} envío(s) del manifiesto ${res.manifestNumber || item.filename}${barcodeNote}${res.syncedToSheets ? ' y se respaldaron en Sheets' : ''}.`,
      rowsDetected: res.rowsDetected,
      entriesAdded: res.entriesAdded,
      alreadyLoaded: res.alreadyLoaded,
      hasTargetCommuneInText: res.hasTargetCommuneInText,
      isLikelyScanned: res.isLikelyScanned,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: res.communeOnlyMatches,
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.alreadyLoaded > 0) {
    nextState = {
      status: 'already_loaded',
      label: `${ocrTag}Ya cargado`,
      tone: 'info',
      summary: `Se encontraron ${res.alreadyLoaded} envío(s) coincidentes (${res.manifestNumber || item.filename})${barcodeNote}, pero ya estaban cargados.`,
      rowsDetected: res.rowsDetected,
      entriesAdded: 0,
      alreadyLoaded: res.alreadyLoaded,
      hasTargetCommuneInText: res.hasTargetCommuneInText,
      isLikelyScanned: res.isLikelyScanned,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: res.communeOnlyMatches,
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.communeOnlyMatches.length > 0) {
    nextState = {
      status: 'has_commune_only',
      label: `Hay ${res.communeOnlyMatches.length} en ${communeWord}`,
      tone: 'warning',
      summary: `Se detectaron ${res.communeOnlyMatches.length} fila(s) con comuna ${communeWord}${barcodeNote}, pero el destinatario no coincidió exactamente con «${options.activeRecipientFilter}».`,
      rowsDetected: res.rowsDetected,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: true,
      isLikelyScanned: res.isLikelyScanned,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: res.communeOnlyMatches,
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.isLikelyScanned) {
    nextState = {
      status: 'scanned',
      label: res.needsDriveOcrSetup ? 'Falta Drive API' : 'PDF escaneado',
      tone: 'warning',
      summary: res.needsDriveOcrSetup
        ? 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos y escaneos con Google Drive.'
        : 'Este PDF es una foto o escaneo sin texto seleccionable. Revisa la advertencia inferior o descárgalo para confirmarlo.',
      rowsDetected: 0,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: false,
      isLikelyScanned: true,
      pageTextSample: '',
      communeOnlyMatches: [],
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.rowsDetected === 0 && res.hasTargetCommuneInText) {
    nextState = {
      status: 'has_commune_unparsed',
      label: `Menciona ${communeWord}`,
      tone: 'warning',
      summary: res.usedDriveOcr
        ? `El OCR de Google Drive detectó «${communeWord}»${barcodeNote}, pero no se distinguió el número de seguimiento. Descarga el PDF para confirmarlo.`
        : `El texto del PDF sí contiene «${communeWord}», pero el formato de tabla no coincide con el estándar de CorreosChile. Descárgalo para revisarlo.`,
      rowsDetected: 0,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: true,
      isLikelyScanned: false,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: [],
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.rowsDetected === 0) {
    nextState = {
      status: res.hasTargetCommuneInText ? 'has_commune_unparsed' : 'unrecognized',
      label: res.hasTargetCommuneInText ? `Menciona ${communeWord}` : `Sin ${communeWord}`,
      tone: 'neutral',
      summary: res.usedDriveOcr
        ? `Revisado con OCR de Google Drive${barcodeNote}: no se encontró «${communeWord}» en este documento.`
        : `No es un manifiesto de CorreosChile o no menciona «${communeWord}».`,
      rowsDetected: 0,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: res.hasTargetCommuneInText,
      isLikelyScanned: false,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: [],
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else if (res.filteredOutRows > 0 && !res.hasTargetCommuneInText) {
    const samples = res.sampleUnmatched
      .slice(0, 3)
      .map((s) => (s.commune ? `${s.recipient} (${s.commune})` : s.recipient))
      .join(', ');
    nextState = {
      status: 'other_stores',
      label: `Sin ${communeWord}`,
      tone: 'neutral',
      summary: `Se leyeron ${res.rowsDetected} fila(s), pero ninguna corresponde a ${communeWord}.${samples ? ` Ejemplos: ${samples}.` : ''}`,
      rowsDetected: res.rowsDetected,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: false,
      isLikelyScanned: false,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: [],
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  } else {
    const warnText = res.warnings[0] ? ` ${res.warnings[0]}` : '';
    nextState = {
      status: res.hasTargetCommuneInText ? 'has_commune_unparsed' : 'no_commune',
      label:
        res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
          ? 'Sin seguimiento legible'
          : `Sin ${communeWord}`,
      tone:
        res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
          ? 'warning'
          : 'neutral',
      summary:
        res.matchedRows > 0 || (res.unreadableTrackingCount ?? 0) > 0
          ? `Se detectó la fila de tu local/comuna${barcodeNote}, pero no se pudo leer el número de seguimiento.${warnText}`
          : `No se encontraron filas coincidentes en las ${res.rowsDetected} filas leídas.${warnText}`,
      rowsDetected: res.rowsDetected,
      entriesAdded: 0,
      alreadyLoaded: 0,
      hasTargetCommuneInText: res.hasTargetCommuneInText,
      isLikelyScanned: false,
      pageTextSample: res.pageTextSample,
      communeOnlyMatches: [],
      warnings: res.warnings,
      pdfBlobUrl,
      usedDriveOcr: res.usedDriveOcr,
      ocrMatchedLines: res.ocrMatchedLines,
      decodedBarcodesCount: barcodeCount,
      unreadableTrackingCount: res.unreadableTrackingCount,
    };
  }

  if (res.ok) {
    nextState = {
      ...nextState,
      manifestNumber: res.manifestNumber,
      manifestDate: res.manifestDate,
      ocrTableRowCount: res.ocrTableRowCount,
      ocrTableSource: res.ocrTableSource,
      ocrMatchedRowCells: res.ocrMatchedRowCells,
      ocrCandidateTrackingNumbers: res.ocrCandidateTrackingNumbers,
      ocrCandidateReferences: res.ocrCandidateReferences,
      importedShipments: res.importedShipments,
    };
  }

  return nextState;
}
