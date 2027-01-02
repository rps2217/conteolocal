import { ChevronDown, ChevronUp, Copy, Download, Mail, Search } from 'lucide-react';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import {
  cleanSenderName,
  emailItemKey,
  formatFileSize,
  type EmailAnalysisState,
} from './manifestAnalysis';
import { cn } from '../../lib/cn';
import { formatDateTime, formatNumber } from '../../lib/format';
import type { GmailManifestEmailItem } from '../../lib/api';

interface ManifestGmailCandidatesProps {
  candidateEmails: GmailManifestEmailItem[];
  candidateHasMore: boolean;
  candidateNotice: string | null;
  hideAnalyzedEmails: boolean;
  analyzingKeys: Record<string, boolean>;
  expandedEmailKey: string | null;
  manualTrackingByKey: Record<string, string>;
  manualReferenceByKey: Record<string, string>;
  savingManualKey: string | null;
  activeCommuneFilter: string;
  syncingGmail: boolean;
  parsingPdf: boolean;
  getEffectiveAnalysis: (item: GmailManifestEmailItem) => EmailAnalysisState | undefined;
  onToggleHideAnalyzed: () => void;
  onCloseList: () => void;
  onToggleExpandedEmail: (key: string | null) => void;
  onAnalyzeEmail: (
    item: GmailManifestEmailItem,
    overrides?: { ignoreTargetFilter?: boolean; communeOnly?: boolean },
  ) => void;
  onCopyReference: (value: string) => void;
  onManualTrackingChange: (key: string, value: string) => void;
  onManualReferenceChange: (key: string, value: string) => void;
  onSaveManualTracking: (
    item: GmailManifestEmailItem,
    analysis: EmailAnalysisState,
    rawCode: string,
    rawRef: string,
  ) => void;
}

export function ManifestGmailCandidates({
  candidateEmails,
  candidateHasMore,
  candidateNotice,
  hideAnalyzedEmails,
  analyzingKeys,
  expandedEmailKey,
  manualTrackingByKey,
  manualReferenceByKey,
  savingManualKey,
  activeCommuneFilter,
  syncingGmail,
  parsingPdf,
  getEffectiveAnalysis,
  onToggleHideAnalyzed,
  onCloseList,
  onToggleExpandedEmail,
  onAnalyzeEmail,
  onCopyReference,
  onManualTrackingChange,
  onManualReferenceChange,
  onSaveManualTracking,
}: ManifestGmailCandidatesProps) {
  const analyzedCount = candidateEmails.filter((item) =>
    Boolean(getEffectiveAnalysis(item)),
  ).length;
  const visibleCandidateEmails = hideAnalyzedEmails
    ? candidateEmails.filter((item) => !getEffectiveAnalysis(item))
    : candidateEmails;

  return (
    <div className="space-y-2 rounded-2xl border border-brand/25 bg-surface-2/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink">
            <Mail className="h-3.5 w-3.5 text-brand" />
            Correos detectados ({formatNumber(candidateEmails.length)})
          </h3>
          <span className="text-[11px] text-muted">
            Más reciente primero · {formatNumber(analyzedCount)} analizados
            {candidateHasMore ? ' · Hay más correos antiguos' : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {analyzedCount > 0 ? (
            <Button
              size="sm"
              variant={hideAnalyzedEmails ? 'secondary' : 'ghost'}
              onClick={onToggleHideAnalyzed}
            >
              {hideAnalyzedEmails
                ? `Mostrar todos (${formatNumber(candidateEmails.length)})`
                : `Ocultar analizados (${formatNumber(analyzedCount)})`}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={onCloseList}>
            Ocultar lista
          </Button>
        </div>
      </div>

      {candidateNotice ? (
        <p className="rounded-xl border border-warning/30 bg-warning-soft/70 px-3 py-2 text-[11px] leading-relaxed text-warning">
          {candidateNotice}
        </p>
      ) : null}

      {candidateEmails.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted">
          No hay correos con archivos PDF adjuntos en el rango seleccionado.
        </p>
      ) : visibleCandidateEmails.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted">
          Todos los correos detectados ({formatNumber(candidateEmails.length)}) ya fueron
          analizados.
        </p>
      ) : (
        <div className="max-h-[340px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
          {visibleCandidateEmails.map((item) => {
            const key = emailItemKey(item);
            const isAnalyzing = Boolean(analyzingKeys[key]);
            const analysis = getEffectiveAnalysis(item);
            const isExpanded = expandedEmailKey === key;
            const sizeLabel = formatFileSize(item.size);
            return (
              <div key={key} className="p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-bold text-ink">
                        {item.filename}
                      </span>
                      {sizeLabel ? (
                        <span className="text-[11px] text-muted">{sizeLabel}</span>
                      ) : null}
                      {analysis ? (
                        <Badge tone={analysis.tone}>{analysis.label}</Badge>
                      ) : (
                        <Badge tone="neutral">Sin analizar</Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-ink/90">
                      {item.subject || '(Sin asunto)'}
                    </p>
                    <p className="text-[11px] text-muted">
                      {formatDateTime(item.dateMs)} · {cleanSenderName(item.from)}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant={analysis ? 'secondary' : 'primary'}
                      loading={isAnalyzing}
                      disabled={syncingGmail || parsingPdf}
                      onClick={() => onAnalyzeEmail(item)}
                      icon={<Search className="h-3.5 w-3.5" />}
                    >
                      {analysis ? 'Reanalizar' : 'Analizar'}
                    </Button>
                    {analysis?.pdfBlobUrl ? (
                      <a
                        href={analysis.pdfBlobUrl}
                        download={item.filename}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-line bg-surface-2 px-2.5 text-xs font-semibold text-ink transition hover:bg-surface"
                        title="Descargar este PDF para revisarlo"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">PDF</span>
                      </a>
                    ) : null}
                    {analysis ? (
                      <button
                        type="button"
                        onClick={() => onToggleExpandedEmail(isExpanded ? null : key)}
                        className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink"
                        aria-label="Ver detalle del análisis"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>

                {analysis && isExpanded ? (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-line/80 bg-surface-2/60 p-2.5 text-[11px] leading-relaxed">
                    <p className="font-medium text-ink">{analysis.summary}</p>
                    <div className="flex flex-wrap gap-2 text-muted">
                      <span>
                        Filas tabla: <strong className="text-ink">{analysis.rowsDetected}</strong>
                      </span>
                      <span>
                        ¿Contiene «{activeCommuneFilter || 'ANTOFAGASTA'}»?:{' '}
                        <strong
                          className={
                            analysis.hasTargetCommuneInText ? 'text-success' : 'text-muted'
                          }
                        >
                          {analysis.hasTargetCommuneInText ? 'Sí' : 'No'}
                        </strong>
                      </span>
                      {analysis.usedDriveOcr ? (
                        <span>
                          Lectura: <strong className="text-ink">OCR Google Drive</strong>
                        </span>
                      ) : null}
                      {analysis.ocrTableRowCount && analysis.ocrTableRowCount > 0 ? (
                        <span>
                          {analysis.ocrTableSource === 'html' ? 'Tabla HTML' : 'Tabla Docs'}:{' '}
                          <strong className="text-success">
                            {analysis.ocrTableRowCount} filas
                          </strong>
                        </span>
                      ) : analysis.usedDriveOcr ? (
                        <span>
                          Tabla: <strong className="text-warning">no detectada</strong>
                        </span>
                      ) : null}
                      {analysis.decodedBarcodesCount ? (
                        <span>
                          Códigos de barras leídos:{' '}
                          <strong className="text-success">
                            {analysis.decodedBarcodesCount}
                          </strong>
                        </span>
                      ) : null}
                    </div>
                    {analysis.ocrMatchedRowCells && analysis.ocrMatchedRowCells.length > 0 ? (
                      <div className="space-y-1.5 rounded-lg border border-line bg-surface px-2.5 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                          Celdas de la fila {activeCommuneFilter || 'ANTOFAGASTA'} (
                          {analysis.ocrTableSource === 'html' ? 'HTML' : 'Docs'})
                        </p>
                        <div className="space-y-1">
                          {analysis.ocrMatchedRowCells.slice(0, 5).map((cells, rIdx) => (
                            <div
                              key={`${key}-rowcells-${rIdx}`}
                              className="flex flex-wrap gap-1"
                            >
                              {cells.map((cell, cIdx) => (
                                <span
                                  key={`${key}-rowcells-${rIdx}-${cIdx}`}
                                  className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink"
                                >
                                  {cell}
                                </span>
                              ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : analysis.ocrMatchedLines && analysis.ocrMatchedLines.length > 0 ? (
                      <div className="space-y-1 rounded-lg border border-line bg-surface px-2.5 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                          Líneas con {activeCommuneFilter || 'ANTOFAGASTA'} detectadas
                        </p>
                        <ul className="space-y-0.5 font-mono text-[10px] text-ink">
                          {analysis.ocrMatchedLines.slice(0, 5).map((line, idx) => (
                            <li key={`${key}-ocr-${idx}`} className="truncate">
                              {line}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {analysis.warnings.length > 0 ? (
                      <p className="rounded-lg border border-warning/30 bg-warning-soft/60 px-2 py-1 text-warning">
                        {analysis.warnings[0]}
                      </p>
                    ) : null}
                    {analysis.communeOnlyMatches.length > 0 ? (
                      <div className="space-y-1.5 rounded-lg border border-warning/30 bg-warning-soft/50 p-2">
                        <p className="font-semibold text-warning">
                          Filas encontradas en {activeCommuneFilter || 'ANTOFAGASTA'}:
                        </p>
                        <ul className="space-y-0.5 text-ink">
                          {analysis.communeOnlyMatches.slice(0, 5).map((m, idx) => (
                            <li key={`${key}-cm-${idx}`}>
                              Fila {m.rowNumber ?? '?'}: <strong>{m.recipient}</strong>
                              {m.reference ? ` · Ref ${m.reference}` : ''}
                            </li>
                          ))}
                        </ul>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={isAnalyzing}
                          onClick={() =>
                            onAnalyzeEmail(item, {
                              ignoreTargetFilter: false,
                              communeOnly: true,
                            })
                          }
                        >
                          Importar filas de {activeCommuneFilter || 'ANTOFAGASTA'}
                        </Button>
                      </div>
                    ) : null}
                    {analysis.importedShipments && analysis.importedShipments.length > 0 ? (
                      <div className="space-y-1.5 rounded-lg border border-success/30 bg-success-soft/40 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-success">
                          Envíos capturados (Seguimiento y Referencia)
                        </p>
                        <div className="space-y-1">
                          {analysis.importedShipments.slice(0, 6).map((row) => (
                            <div
                              key={`${key}-imp-${row.shipment}`}
                              className="space-y-1.5 rounded-lg border border-line/70 bg-surface px-2.5 py-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                                  <span className="text-ink">
                                    <span className="text-muted">Seg:</span>{' '}
                                    <strong>{row.shipment}</strong>
                                  </span>
                                  <span className="text-ink">
                                    <span className="text-muted">Ref:</span>{' '}
                                    <strong>{row.reference || '—'}</strong>
                                  </span>
                                  <span className="text-ink">
                                    <span className="text-muted">Bultos:</span>{' '}
                                    <strong>{row.expectedPackages ?? 1}</strong>
                                  </span>
                                </div>
                                {row.reference ? (
                                  <button
                                    type="button"
                                    onClick={() => onCopyReference(row.reference!)}
                                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-ink transition hover:border-brand/50 hover:text-brand"
                                    title="Copiar referencia para buscar la guía en Gmail"
                                  >
                                    <Copy className="h-3 w-3" />
                                    Copiar ref
                                  </button>
                                ) : null}
                              </div>
                              {row.reference ? (
                                <ReferenceGmailLinks reference={row.reference} />
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {analysis.hasTargetCommuneInText &&
                    analysis.entriesAdded === 0 &&
                    analysis.alreadyLoaded === 0 ? (
                      <div className="space-y-2 rounded-lg border border-brand/25 bg-surface p-2.5">
                        {analysis.ocrCandidateTrackingNumbers &&
                        analysis.ocrCandidateTrackingNumbers.length > 0 ? (
                          <div className="space-y-1">
                            <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                              Posibles números de seguimiento leídos por Drive (toca para elegir)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {analysis.ocrCandidateTrackingNumbers.slice(0, 12).map((num) => (
                                <button
                                  key={`${key}-cand-${num}`}
                                  type="button"
                                  onClick={() => onManualTrackingChange(key, num)}
                                  className={cn(
                                    'rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition',
                                    manualTrackingByKey[key] === num
                                      ? 'border-brand bg-brand-soft text-brand'
                                      : 'border-line bg-surface-2 text-ink hover:border-brand/50',
                                  )}
                                >
                                  {num}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                        {analysis.ocrCandidateReferences &&
                        analysis.ocrCandidateReferences.length > 0 ? (
                          <div className="space-y-1">
                            <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                              Posibles referencias leídas por Drive (toca para elegir)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {analysis.ocrCandidateReferences.slice(0, 12).map((ref) => (
                                <button
                                  key={`${key}-ref-${ref}`}
                                  type="button"
                                  onClick={() => onManualReferenceChange(key, ref)}
                                  className={cn(
                                    'rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition',
                                    manualReferenceByKey[key] === ref
                                      ? 'border-brand bg-brand-soft text-brand'
                                      : 'border-line bg-surface-2 text-ink hover:border-brand/50',
                                  )}
                                >
                                  {ref}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={manualTrackingByKey[key] ?? ''}
                            onChange={(event) => onManualTrackingChange(key, event.target.value)}
                            placeholder="N° seguimiento (ej. 770003901851)"
                            className="min-h-9 min-w-[180px] flex-1 rounded-xl border border-line bg-surface-2 px-3 font-mono text-xs text-ink outline-none focus:border-brand"
                          />
                          <input
                            type="text"
                            value={manualReferenceByKey[key] ?? ''}
                            onChange={(event) => onManualReferenceChange(key, event.target.value)}
                            placeholder="Referencia / Guía (ej. F2316/1299528)"
                            autoCapitalize="characters"
                            className="min-h-9 min-w-[180px] flex-1 rounded-xl border border-line bg-surface-2 px-3 font-mono text-xs text-ink outline-none focus:border-brand"
                          />
                          <Button
                            size="sm"
                            variant="primary"
                            loading={savingManualKey === key}
                            disabled={(manualTrackingByKey[key] ?? '').replace(/\D+/g, '').length < 8}
                            onClick={() =>
                              onSaveManualTracking(
                                item,
                                analysis,
                                manualTrackingByKey[key] ?? '',
                                manualReferenceByKey[key] ?? '',
                              )
                            }
                          >
                            Guardar
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {analysis.pageTextSample ? (
                      <p className="line-clamp-2 font-mono text-[10px] text-muted">
                        Vista previa: {analysis.pageTextSample}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
