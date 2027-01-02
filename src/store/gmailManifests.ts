import type { ManifestShipment, OutboxItem } from '../types';
import {
  fetchGmailAttachment,
  fetchGmailManifests,
  listGmailManifestEmails,
  runGmailDriveOcr,
  type GmailManifestEmailItem,
} from '../lib/api';
import { loadAnalyzedAttachments } from '../lib/analyzedAttachments';
import { dbGetAll, metaGet, metaSet } from '../lib/db';
import { parseDriveOcrResponse } from '../lib/manifestLocalOcr';
import { decodeBase64ToBytes, normalizeManifestMatchText } from '../lib/manifestText';
import {
  DEFAULT_GMAIL_MANIFEST_QUERY,
  DEFAULT_MANIFEST_SENDERS,
  buildGmailManifestQuery,
  parseManifestSenders,
} from '../lib/storage';
import { toast } from '../lib/toast';
import {
  getErrorMessage,
  type AttachmentAnalysisResult,
  type GmailCandidateListResult,
  type ManifestSyncResult,
  type StoreHost,
} from './types';

export interface GmailManifestController {
  isManifestSyncInFlight: () => boolean;
  syncManifestsFromGmail: StoreHost['syncManifestsFromGmail'];
  listGmailCandidateEmails: (options?: {
    q?: string;
    days?: number;
    limit?: number;
  }) => Promise<GmailCandidateListResult>;
  analyzeSingleGmailAttachment: (
    item: GmailManifestEmailItem,
    options?: {
      cachedBase64?: string;
      ignoreTargetFilter?: boolean;
      communeOnly?: boolean;
      autoDriveOcr?: boolean;
      onProgress?: (status: string) => void;
    },
  ) => Promise<AttachmentAnalysisResult>;
  syncManifestsNow: () => Promise<{
    ok: boolean;
    syncedToSheets: boolean;
    missingManifestsBackend: boolean;
    pendingManifests: number;
    message?: string;
  }>;
}

export function createGmailManifestController(host: StoreHost): GmailManifestController {
  let manifestSyncInFlight: Promise<ManifestSyncResult> | null = null;

  const syncManifestsFromGmail: StoreHost['syncManifestsFromGmail'] = async (options = {}) => {
    const emptyDiag = {
      ocrFilesScanned: 0,
      totalRowsDetected: 0,
      matchedRows: 0,
      alreadyLoadedRows: 0,
      filteredOutRows: 0,
      unrecognizedFiles: [] as string[],
      sampleUnmatched: [] as string[],
      reviewedFiles: [] as string[],
    };
    const { config, online, manifests } = host.getState();
    if (!config.gmailManifestsEnabled) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'La lectura de manifiestos desde Gmail está desactivada en este equipo.',
      };
    }
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!bridgeUrl) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message:
          'Falta pegar la URL de GmailBridge.gs en Ajustes → Configuración avanzada y administrador.',
      };
    }
    if (config.demo) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'Sal del modo demo para consultar Gmail.',
      };
    }
    if (!online) {
      return {
        ok: false,
        files: 0,
        entries: 0,
        skippedProcessed: 0,
        hasMore: false,
        warnings: [],
        ...emptyDiag,
        message: 'Sin conexión a internet.',
      };
    }

    const senders = parseManifestSenders(
      config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );
    const effectiveQuery =
      options.q?.trim() ||
      config.gmailManifestQuery?.trim() ||
      buildGmailManifestQuery(senders, Boolean(config.manifestRequireWord)) ||
      DEFAULT_GMAIL_MANIFEST_QUERY;
    const lookbackDays = options.days ?? 60;
    const recipientFilter = options.ignoreTargetFilter ? '' : config.manifestFilterRecipient;
    const communeFilter = options.ignoreTargetFilter ? '' : config.manifestFilterCommune;
    const communeOnly = Boolean(options.communeOnly) && !options.ignoreTargetFilter;
    const filterSig = `${normalizeManifestMatchText(recipientFilter)}|${normalizeManifestMatchText(communeFilter)}|${communeOnly ? 'C' : 'R'}|${effectiveQuery}|v6`;
    const storedProcessed = await metaGet<{ filterSig?: string; ids?: string[] } | string[]>(
      'gmailProcessedMessageIds',
      { filterSig, ids: [] },
    );
    let cachedProcessedIds = Array.isArray(storedProcessed)
      ? storedProcessed
      : storedProcessed.filterSig === filterSig
        ? (storedProcessed.ids ?? [])
        : [];

    const includeProcessed = Boolean(options.includeProcessed);
    const manualResolvedIds: string[] = [];
    if (!includeProcessed) {
      const manualHistory = loadAnalyzedAttachments();
      const finalStatuses = new Set([
        'loaded',
        'already_loaded',
        'no_commune',
        'other_stores',
        'unrecognized',
      ]);
      for (const entry of Object.values(manualHistory)) {
        if (entry.messageId && finalStatuses.has(entry.status)) {
          manualResolvedIds.push(entry.messageId);
        }
      }
    }
    // En "Releer últimos" empezamos con excludeSet vacío para ir paginando TODOS los correos
    // del rango seleccionado sin repetir el mismo lote en cada vuelta.
    const excludeSet = new Set<string>(
      includeProcessed
        ? []
        : [
            ...cachedProcessedIds,
            ...manualResolvedIds,
            ...manifests
              .filter((item) => !item.deletedAt && item.gmailMessageId)
              .map((item) => item.gmailMessageId as string),
          ],
    );

    // Evita corridas simultáneas de descarga/OCR entre syncNow y el flujo automático.
    if (!includeProcessed && manifestSyncInFlight) {
      return manifestSyncInFlight;
    }

    const runSync = async (): Promise<ManifestSyncResult> => {
      try {
        const maxBatches = Math.max(1, options.maxBatches ?? 15);
        const batchLimit = 5;
        let totalFiles = 0;
        let ocrFilesScanned = 0;
        let totalImported = 0;
        let skippedProcessed = 0;
        let finalHasMore = false;
        let totalRowsDetected = 0;
        let matchedRows = 0;
        let totalDecodedEntries = 0;
        let filteredOutRows = 0;
        const unrecognizedFiles: string[] = [];
        const sampleUnmatchedSet = new Set<string>();
        const reviewedFiles: string[] = [];
        const warnings: string[] = [];

        let driveOcrUnavailable = false;
        let driveOcrErrorMsg = '';
        for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
          options.onProgress?.(
            batchIdx === 0
              ? 'Buscando PDFs en Gmail…'
              : `Buscando siguiente lote de PDFs en Gmail…`,
          );
          const batch = await fetchGmailManifests(
            { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
            {
              q: effectiveQuery,
              days: lookbackDays,
              limit: batchLimit,
              includeProcessed: false,
              excludeMessageIds: [...excludeSet],
            },
          );
          if (batchIdx === 0) {
            skippedProcessed = batch.skippedProcessed;
          }
          totalFiles += batch.attachments.length;
          finalHasMore = batch.hasMore;

          if (batch.attachments.length === 0) {
            finalHasMore = false;
            break;
          }

          const parsedEntries: ManifestShipment[] = [];
          const attemptedIds = new Set<string>();
          const failedIds = new Set<string>();

          for (const att of batch.attachments) {
            if (att.filename && reviewedFiles.length < 8) {
              reviewedFiles.push(att.filename);
            }
            if (att.messageId) {
              attemptedIds.add(att.messageId);
              excludeSet.add(att.messageId);
            }
            try {
              options.onProgress?.(`Revisando ${att.filename}…`);
              const bytes = decodeBase64ToBytes(att.base64);
              const { parseCorreosManifestPdf } = await import('../lib/manifestPdf');
              const parsed = await parseCorreosManifestPdf(bytes, {
                source: 'gmail',
                gmailMessageId: att.messageId,
                filename: att.filename,
                importedAt: Date.now(),
                recipientFilter,
                communeFilter,
                communeOnly,
              });
              totalRowsDetected += parsed.rowsDetected;
              matchedRows += parsed.matchedRows;
              filteredOutRows += parsed.filteredOutRows;
              for (const sample of parsed.sampleUnmatched) {
                if (sampleUnmatchedSet.size < 4) {
                  sampleUnmatchedSet.add(
                    sample.commune ? `${sample.recipient} (${sample.commune})` : sample.recipient,
                  );
                }
              }

              if (parsed.rowsDetected === 0 || parsed.isLikelyScanned) {
                if (driveOcrUnavailable) {
                  if (att.messageId) failedIds.add(att.messageId);
                  if (att.filename && unrecognizedFiles.length < 5) {
                    unrecognizedFiles.push(att.filename);
                  }
                } else {
                  try {
                    options.onProgress?.(`Leyendo escaneo ${att.filename} con Google Drive…`);
                    const driveRes = await runGmailDriveOcr(
                      { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
                      {
                        messageId: att.messageId,
                        attachmentIndex: att.attachmentIndex ?? 0,
                        filename: att.filename,
                      },
                    );
                    ocrFilesScanned += 1;
                    const ocr = parseDriveOcrResponse(driveRes.ocrLines, {
                      filename: att.filename,
                      subject: driveRes.subject || att.subject,
                      emailDateMs: driveRes.dateMs || att.dateMs,
                      source: 'gmail',
                      gmailMessageId: att.messageId,
                      recipientFilter,
                      communeFilter,
                      communeOnly,
                      ignoreTargetFilter: options.ignoreTargetFilter,
                      tableRows: driveRes.ocrTableRows,
                      tableSource: driveRes.ocrTableSource,
                    });
                    parsedEntries.push(...ocr.entries);
                    const ocrRows =
                      ocr.entries.length + ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount;
                    totalRowsDetected += ocrRows;
                    matchedRows += ocr.entries.length;
                    if (ocr.entries.length === 0 && ocr.hasTargetCommune) {
                      if (ocr.unreadableTrackingCount > 0) {
                        warnings.push(
                          `${att.filename}: Drive OCR detectó ${communeFilter || 'ANTOFAGASTA'}, pero ${ocr.unreadableTrackingCount} fila(s) no tuvieron seguimiento legible.`,
                        );
                      } else if (ocr.communeOnlyMatches.length > 0) {
                        warnings.push(
                          `${att.filename}: Drive OCR detectó ${ocr.communeOnlyMatches.length} fila(s) en ${communeFilter || 'ANTOFAGASTA'} con otro destinatario.`,
                        );
                      } else {
                        warnings.push(
                          `${att.filename}: Drive OCR leyó «${communeFilter || 'ANTOFAGASTA'}», pero no se distinguió el código de seguimiento.`,
                        );
                      }
                    } else if (ocr.entries.length === 0 && !ocr.hasTargetCommune) {
                      if (att.filename && unrecognizedFiles.length < 5) {
                        unrecognizedFiles.push(att.filename);
                      }
                    }
                  } catch (ocrErr) {
                    const errMsg = getErrorMessage(ocrErr);
                    if (att.messageId) failedIds.add(att.messageId);
                    if (att.filename && unrecognizedFiles.length < 5) {
                      unrecognizedFiles.push(att.filename);
                    }
                    if (/no soportada|unsupported|gmail_ocr|Drive API/i.test(errMsg)) {
                      driveOcrUnavailable = true;
                      driveOcrErrorMsg = /Drive API/i.test(errMsg)
                        ? errMsg
                        : 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos/escaneos.';
                      warnings.push(driveOcrErrorMsg);
                    } else {
                      warnings.push(`${att.filename} (OCR Drive): ${errMsg}`);
                    }
                  }
                }
              } else {
                parsedEntries.push(...parsed.entries);
                warnings.push(...parsed.warnings);
              }
            } catch (err) {
              if (att.messageId) failedIds.add(att.messageId);
              warnings.push(`${att.filename}: ${getErrorMessage(err)}`);
            }
          }

          totalDecodedEntries += parsedEntries.length;
          const importedCount = await host.importManifestEntries(parsedEntries);
          totalImported += importedCount;

          const cleanInspectedIds = [...attemptedIds].filter((id) => !failedIds.has(id));
          if (cleanInspectedIds.length > 0) {
            cachedProcessedIds = [...new Set([...cachedProcessedIds, ...cleanInspectedIds])].slice(
              -500,
            );
            await metaSet('gmailProcessedMessageIds', { filterSig, ids: cachedProcessedIds });
          }

          if (!batch.hasMore) {
            break;
          }
        }

        const alreadyLoadedRows = Math.max(0, totalDecodedEntries - totalImported);
        let missingManifestsBackend = false;
        let pendingManifests = 0;
        if (totalImported > 0 && !host.getSyncing() && config.apiUrl) {
          try {
            const flushRes = await host.flushOutbox(true);
            missingManifestsBackend = flushRes.missingManifestsBackend;
            pendingManifests = flushRes.pendingManifests;
          } catch (flushErr) {
            warnings.push(`Sheets: ${getErrorMessage(flushErr)}`);
            const allOutbox = await dbGetAll<OutboxItem>('outbox');
            pendingManifests = allOutbox.filter((item) => item.kind === 'manifest').length;
          }
        } else {
          const allOutbox = await dbGetAll<OutboxItem>('outbox');
          pendingManifests = allOutbox.filter((item) => item.kind === 'manifest').length;
        }
        await metaSet('gmailManifestCheckedAt', Date.now());
        return {
          ok: true,
          files: totalFiles,
          ocrFilesScanned,
          entries: totalImported,
          skippedProcessed,
          hasMore: finalHasMore,
          warnings,
          totalRowsDetected,
          matchedRows,
          alreadyLoadedRows,
          filteredOutRows,
          unrecognizedFiles,
          sampleUnmatched: [...sampleUnmatchedSet],
          reviewedFiles,
          syncedToSheets: Boolean(config.apiUrl && !config.demo && pendingManifests === 0),
          missingManifestsBackend,
          pendingManifests,
        };
      } catch (error) {
        const message = getErrorMessage(error);
        if (!options.silent) {
          toast.error('No se pudieron leer manifiestos de Gmail', message);
        }
        return {
          ok: false,
          files: 0,
          entries: 0,
          skippedProcessed: 0,
          hasMore: false,
          warnings: [],
          ...emptyDiag,
          message,
        };
      }
    };

    const promise = runSync();
    if (!includeProcessed) {
      manifestSyncInFlight = promise;
      try {
        return await promise;
      } finally {
        if (manifestSyncInFlight === promise) {
          manifestSyncInFlight = null;
        }
      }
    }
    return promise;
  };

  const listGmailCandidateEmails: GmailManifestController['listGmailCandidateEmails'] = async (
    options = {},
  ) => {
    const { config, online } = host.getState();
    if (!config.gmailManifestsEnabled) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message: 'La lectura de manifiestos desde Gmail está desactivada en este equipo.',
      };
    }
    const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
    if (!bridgeUrl) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message:
          'Falta pegar la URL de GmailBridge.gs en Ajustes → Configuración avanzada y administrador.',
      };
    }
    if (config.demo || !online) {
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message: config.demo ? 'Sal del modo demo para consultar Gmail.' : 'Sin conexión a internet.',
      };
    }

    const senders = parseManifestSenders(
      config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS,
    );
    const effectiveQuery =
      options.q?.trim() ||
      config.gmailManifestQuery?.trim() ||
      buildGmailManifestQuery(senders, Boolean(config.manifestRequireWord)) ||
      DEFAULT_GMAIL_MANIFEST_QUERY;
    const lookbackDays = options.days ?? 60;
    const limit = options.limit ?? 60;
    const connection = { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() };

    try {
      const res = await listGmailManifestEmails(connection, {
        q: effectiveQuery,
        days: lookbackDays,
        limit,
      });
      return {
        ok: true,
        items: res.items,
        cachedBase64ByKey: {},
        hasMore: res.hasMore,
        usedFallback: false,
      };
    } catch (error) {
      const message = getErrorMessage(error);
      // Compatibilidad automática si el Apps Script remoto aún es v1.0.1–v1.0.3 (sin gmail_list)
      if (/no soportada|unsupported|gmail_list/i.test(message)) {
        try {
          const items: GmailManifestEmailItem[] = [];
          const cachedBase64ByKey: Record<string, string> = {};
          const excludeSet = new Set<string>();
          let hasMore = false;
          for (let batchIdx = 0; batchIdx < 6; batchIdx += 1) {
            const batch = await fetchGmailManifests(connection, {
              q: effectiveQuery,
              days: lookbackDays,
              limit: 5,
              includeProcessed: false,
              excludeMessageIds: [...excludeSet],
            });
            hasMore = batch.hasMore;
            if (batch.attachments.length === 0) {
              hasMore = false;
              break;
            }
            for (let i = 0; i < batch.attachments.length; i += 1) {
              const att = batch.attachments[i];
              excludeSet.add(att.messageId);
              const attIdx = att.attachmentIndex ?? i;
              const key = `${att.messageId}:${attIdx}:${att.filename}`;
              cachedBase64ByKey[key] = att.base64;
              items.push({
                messageId: att.messageId,
                threadId: att.threadId,
                subject: att.subject,
                from: att.from,
                dateMs: att.dateMs,
                filename: att.filename,
                attachmentIndex: attIdx,
                size: att.size,
              });
            }
            if (!batch.hasMore || items.length >= 30) break;
          }
          items.sort((a, b) => b.dateMs - a.dateMs);
          return {
            ok: true,
            items,
            cachedBase64ByKey,
            hasMore,
            usedFallback: true,
            message:
              'Mostrando correos usando el modo compatible (actualiza GmailBridge.gs a v1.2.0 para listar correos al instante y activar OCR de Google Drive con tablas HTML).',
          };
        } catch (fallbackErr) {
          return {
            ok: false,
            items: [],
            cachedBase64ByKey: {},
            hasMore: false,
            usedFallback: true,
            message: getErrorMessage(fallbackErr),
          };
        }
      }
      return {
        ok: false,
        items: [],
        cachedBase64ByKey: {},
        hasMore: false,
        usedFallback: false,
        message,
      };
    }
  };

  const analyzeSingleGmailAttachment: GmailManifestController['analyzeSingleGmailAttachment'] =
    async (item, options = {}) => {
      const { config, online } = host.getState();
      const bridgeUrl = (config.gmailBridgeUrl ?? '').trim();
      if (!options.cachedBase64 && (!bridgeUrl || !online || config.demo)) {
        return {
          ok: false,
          entriesAdded: 0,
          alreadyLoaded: 0,
          rowsDetected: 0,
          matchedRows: 0,
          filteredOutRows: 0,
          hasTargetCommuneInText: false,
          isLikelyScanned: false,
          pageTextSample: '',
          sampleUnmatched: [],
          communeOnlyMatches: [],
          warnings: [],
          syncedToSheets: false,
          missingManifestsBackend: false,
          message: !online
            ? 'Sin conexión a internet.'
            : 'Falta configurar GmailBridge.gs para descargar este PDF.',
        };
      }

      try {
        let base64 = options.cachedBase64;
        if (!base64) {
          options.onProgress?.(`Descargando ${item.filename}…`);
          const downloaded = await fetchGmailAttachment(
            { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
            {
              messageId: item.messageId,
              attachmentIndex: item.attachmentIndex,
              filename: item.filename,
            },
          );
          base64 = downloaded.base64;
        }

        const recipientFilter = options.ignoreTargetFilter ? '' : config.manifestFilterRecipient;
        const communeFilter = options.ignoreTargetFilter ? '' : config.manifestFilterCommune;
        const communeOnly = Boolean(options.communeOnly) && !options.ignoreTargetFilter;

        const bytes = decodeBase64ToBytes(base64);
        const { parseCorreosManifestPdf } = await import('../lib/manifestPdf');
        const parsed = await parseCorreosManifestPdf(bytes, {
          source: 'gmail',
          gmailMessageId: item.messageId,
          filename: item.filename,
          importedAt: Date.now(),
          recipientFilter,
          communeFilter,
          communeOnly,
        });

        let finalEntries = parsed.entries;
        let manifestNumber = parsed.meta.manifestNumber;
        let manifestDate = parsed.meta.manifestDate;
        let rowsDetected = parsed.rowsDetected;
        let matchedRows = parsed.matchedRows;
        let hasTargetCommuneInText = parsed.hasTargetCommuneInText;
        let isLikelyScanned = parsed.isLikelyScanned;
        let pageTextSample = parsed.pageTextSample;
        let communeOnlyMatches: Array<{
          rowNumber?: number;
          recipient: string;
          commune: string;
          reference?: string;
          shipment?: string;
        }> = [...parsed.communeOnlyMatches];
        const warnings = [...parsed.warnings];
        let usedDriveOcr = false;
        let needsDriveOcrSetup = false;
        let ocrMatchedLines: string[] = [];
        let ocrTableRowCount = 0;
        let ocrTableSource: 'html' | 'doc' | 'none' = 'none';
        let ocrMatchedRowCells: string[][] = [];
        let ocrCandidateTrackingNumbers: string[] = [];
        let ocrCandidateReferences: string[] = [];
        let decodedBarcodes: string[] = [];
        let unreadableTrackingCount = 0;

        if (
          options.autoDriveOcr !== false &&
          (parsed.isLikelyScanned || parsed.rowsDetected === 0)
        ) {
          if (!bridgeUrl || !online || config.demo) {
            warnings.push(
              'Conecta GmailBridge.gs con internet para leer este PDF escaneado mediante OCR de Google Drive.',
            );
          } else {
            try {
              options.onProgress?.(`Leyendo ${item.filename} con OCR de Google Drive…`);
              const driveRes = await runGmailDriveOcr(
                { url: bridgeUrl, token: (config.gmailBridgeToken ?? '').trim() },
                {
                  messageId: item.messageId,
                  attachmentIndex: item.attachmentIndex,
                  filename: item.filename,
                },
              );
              const ocr = parseDriveOcrResponse(driveRes.ocrLines, {
                filename: item.filename,
                subject: driveRes.subject || item.subject,
                emailDateMs: driveRes.dateMs || item.dateMs,
                source: 'gmail',
                gmailMessageId: item.messageId,
                recipientFilter,
                communeFilter,
                communeOnly,
                ignoreTargetFilter: options.ignoreTargetFilter,
                tableRows: driveRes.ocrTableRows,
                tableSource: driveRes.ocrTableSource,
              });
              usedDriveOcr = true;
              isLikelyScanned = false;
              ocrMatchedLines = ocr.matchedLines;
              ocrTableRowCount = ocr.tableRowCount;
              ocrTableSource = ocr.tableSource;
              ocrMatchedRowCells = ocr.matchedRowCells;
              ocrCandidateTrackingNumbers = ocr.candidateTrackingNumbers;
              ocrCandidateReferences = ocr.candidateReferences;
              decodedBarcodes = ocr.decodedBarcodes;
              unreadableTrackingCount = ocr.unreadableTrackingCount;
              hasTargetCommuneInText = hasTargetCommuneInText || ocr.hasTargetCommune;
              if (!pageTextSample && ocr.ocrTextSample) pageTextSample = ocr.ocrTextSample;
              if (ocr.manifestNumber) manifestNumber = ocr.manifestNumber;
              if (ocr.manifestDate) manifestDate = ocr.manifestDate;
              if (ocr.entries.length > 0) {
                finalEntries = ocr.entries;
                matchedRows = Math.max(matchedRows, ocr.entries.length);
                rowsDetected = Math.max(
                  rowsDetected,
                  ocr.entries.length + ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount,
                );
              } else {
                rowsDetected = Math.max(
                  rowsDetected,
                  ocr.communeOnlyMatches.length + ocr.unreadableTrackingCount,
                );
              }
              if (ocr.communeOnlyMatches.length > 0) {
                communeOnlyMatches = [...communeOnlyMatches, ...ocr.communeOnlyMatches].slice(0, 12);
              }
              if (ocr.unreadableTrackingCount > 0 && ocr.entries.length === 0) {
                warnings.push(
                  `Drive OCR detectó ${ocr.unreadableTrackingCount} fila(s) con ${communeFilter || 'ANTOFAGASTA'}, pero no se distinguió el número de seguimiento.`,
                );
              }
            } catch (ocrErr) {
              const errMsg = getErrorMessage(ocrErr);
              if (/no soportada|unsupported|gmail_ocr|Drive API/i.test(errMsg)) {
                needsDriveOcrSetup = true;
                warnings.push(
                  /Drive API/i.test(errMsg)
                    ? errMsg
                    : 'Actualiza GmailBridge.gs a v1.2.0 y activa el servicio Drive API en Apps Script para leer fotos/escaneos.',
                );
              } else {
                warnings.push(`OCR Google Drive: ${errMsg}`);
              }
            }
          }
        }

        const entriesAdded = await host.importManifestEntries(finalEntries);
        const alreadyLoaded = Math.max(0, finalEntries.length - entriesAdded);

        let syncedToSheets = false;
        let missingManifestsBackend = false;
        if (entriesAdded > 0 && !host.getSyncing() && config.apiUrl && !config.demo && online) {
          try {
            const flushRes = await host.flushOutbox(true);
            missingManifestsBackend = flushRes.missingManifestsBackend;
            syncedToSheets = flushRes.pendingManifests === 0;
          } catch (flushErr) {
            warnings.push(`Sheets: ${getErrorMessage(flushErr)}`);
          }
        }

        return {
          ok: true,
          base64,
          manifestNumber,
          manifestDate,
          entriesAdded,
          alreadyLoaded,
          rowsDetected,
          matchedRows,
          filteredOutRows: parsed.filteredOutRows,
          hasTargetCommuneInText,
          isLikelyScanned,
          pageTextSample,
          sampleUnmatched: parsed.sampleUnmatched,
          communeOnlyMatches,
          warnings,
          syncedToSheets,
          missingManifestsBackend,
          usedDriveOcr,
          needsDriveOcrSetup,
          ocrMatchedLines,
          ocrTableRowCount,
          ocrTableSource,
          ocrMatchedRowCells,
          ocrCandidateTrackingNumbers,
          ocrCandidateReferences,
          importedShipments: finalEntries.map((entry) => ({
            shipment: entry.shipment,
            ...(entry.reference ? { reference: entry.reference } : {}),
            expectedPackages: Math.max(1, entry.expectedPackages || 1),
          })),
          decodedBarcodes,
          unreadableTrackingCount,
        };
      } catch (error) {
        return {
          ok: false,
          entriesAdded: 0,
          alreadyLoaded: 0,
          rowsDetected: 0,
          matchedRows: 0,
          filteredOutRows: 0,
          hasTargetCommuneInText: false,
          isLikelyScanned: false,
          pageTextSample: '',
          sampleUnmatched: [],
          communeOnlyMatches: [],
          warnings: [],
          syncedToSheets: false,
          missingManifestsBackend: false,
          message: getErrorMessage(error),
        };
      }
    };

  const syncManifestsNow: GmailManifestController['syncManifestsNow'] = async () => {
    const { config, online, manifests } = host.getState();
    const countPending = async () =>
      (await dbGetAll<OutboxItem>('outbox')).filter((item) => item.kind === 'manifest').length;

    if (config.demo || !config.apiUrl || !online) {
      const pendingManifests = await countPending();
      return {
        ok: false,
        syncedToSheets: false,
        missingManifestsBackend: false,
        pendingManifests,
        message: config.demo
          ? 'Modo demo activo.'
          : !config.apiUrl
            ? 'Sin URL de Google Sheets.'
            : 'Sin conexión a internet.',
      };
    }

    try {
      const flushRes = await host.flushOutbox(true);
      await host.pullRemote(manifests.length === 0);
      const pendingManifests = await countPending();
      return {
        ok: true,
        syncedToSheets: pendingManifests === 0,
        missingManifestsBackend: flushRes.missingManifestsBackend,
        pendingManifests,
      };
    } catch (error) {
      return {
        ok: false,
        syncedToSheets: false,
        missingManifestsBackend: false,
        pendingManifests: await countPending(),
        message: getErrorMessage(error),
      };
    }
  };

  return {
    isManifestSyncInFlight: () => manifestSyncInFlight !== null,
    syncManifestsFromGmail,
    listGmailCandidateEmails,
    analyzeSingleGmailAttachment,
    syncManifestsNow,
  };
}
