import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { ThermalPrintPortal } from './ThermalPrintPortal';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import {
  THERMAL_POS_80MM_CSS,
  allocateCountAcrossGuides,
  buildThermalCountTicketData,
  detectThermalDocType,
  resolveSessionTransferSnapshot,
  type ThermalTicketData,
  type ThermalTicketDocType,
  type ThermalTicketQtyMode,
} from '../lib/thermalCountTicket';
import { shallowEqual, store, useAppSelector } from '../store/appStore';
import type { CountSession, ReconciliationRow } from '../types';

interface ThermalCountTicketModalProps {
  open: boolean;
  onClose: () => void;
  session: CountSession;
  rows: ReconciliationRow[];
  initialGuideId?: string;
}

function diffBadgeText(status: string, expected: number, diff: number): string {
  if (status === 'hallazgo') return 'HALLAZGO';
  if (status === 'pendiente') return `Guía:${formatNumber(expected)} · PEND`;
  if (diff === 0) return `Guía:${formatNumber(expected)} · OK`;
  return `Guía:${formatNumber(expected)} · Dif:${diff > 0 ? `+${diff}` : diff}`;
}

function ThermalPosTicketBody({
  data,
  session,
  showLotMeta,
  showCountSummary,
  showSignature,
}: {
  data: ThermalTicketData;
  session: CountSession;
  showLotMeta: boolean;
  showCountSummary: boolean;
  showSignature: boolean;
}) {
  const isCountMode = data.qtyMode === 'counted';

  return (
    <div className="pos-80mm-ticket">
      <div className="header-pos">
        <h2>{data.title}</h2>
      </div>

      <div className="info-block">
        {data.headerLines.map((line) => (
          <div key={line.label}>
            <strong>{line.label}:</strong> {line.value}
          </div>
        ))}
        {isCountMode && data.docType !== 'inventario' ? (
          <div>
            <strong>Conteo:</strong> #{session.code} (
            {session.status === 'closed' ? 'Cerrado' : 'Abierto'})
          </div>
        ) : null}
      </div>

      <div className="table-container">
        {data.items.length === 0 ? (
          <p style={{ margin: '6px 0', textAlign: 'center', fontSize: '8pt' }}>
            No hay productos para mostrar con este filtro.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th className="cod">Código</th>
                <th className="desc">Descripción</th>
                <th className="cant">Cant</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const renderLotRow = showLotMeta && data.docType === 'guia' && item.hasLotMeta;
                const renderCountRow =
                  isCountMode && session.hasTheoretical && item.status !== 'guide';
                const hasExtraRow = renderLotRow || renderCountRow;

                if (!hasExtraRow) {
                  return (
                    <tr key={item.key}>
                      <td className="cod">{item.code}</td>
                      <td className="desc">{item.description}</td>
                      <td className="cant">{formatNumber(item.quantity)}</td>
                    </tr>
                  );
                }

                return [
                  <tr key={`${item.key}-main`} className="fila-item">
                    <td className="cod">{item.code}</td>
                    <td className="desc">{item.description}</td>
                    <td className="cant">{formatNumber(item.quantity)}</td>
                  </tr>,
                  <tr key={`${item.key}-extra`} className="fila-extra">
                    <td colSpan={3}>
                      {renderLotRow ? (
                        <div className="meta-row">
                          <span className="linea-badge">L:{item.line ?? '-'}</span>
                          <span className="venc-badge">VENC: {item.expiry || 'N/A'}</span>
                          <span className="lote-badge">Lote: {item.lot || 'N/A'}</span>
                        </div>
                      ) : null}
                      {renderCountRow ? (
                        <div className="count-meta-row">
                          <span>
                            {item.diff === 0
                              ? 'OK'
                              : item.status === 'pendiente'
                                ? 'SIN CONTAR'
                                : item.status === 'hallazgo'
                                  ? 'HALLAZGO'
                                  : item.diff < 0
                                    ? 'FALTANTE'
                                    : 'SOBRANTE'}
                          </span>
                          <span>{diffBadgeText(item.status, item.expected, item.diff)}</span>
                        </div>
                      ) : null}
                    </td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        )}
      </div>

      {showCountSummary && isCountMode ? (
        <div className="summary-footer">
          <div className="sum-row">
            <span>Ítems en ticket:</span>
            <strong>{formatNumber(data.skuCount)}</strong>
          </div>
          {session.hasTheoretical ? (
            <div className="sum-row">
              <span>Unid. Guía / Contado:</span>
              <strong>
                {formatNumber(data.totalExpected)} / {formatNumber(data.totalCounted)}
              </strong>
            </div>
          ) : (
            <div className="sum-row">
              <span>Total contado:</span>
              <strong>{formatNumber(data.totalCounted)}</strong>
            </div>
          )}
          {session.hasTheoretical ? (
            <div className="sum-row">
              <span>Diferencia total:</span>
              <strong>
                {data.totalDiff > 0 ? `+${formatNumber(data.totalDiff)}` : formatNumber(data.totalDiff)}
              </strong>
            </div>
          ) : null}
        </div>
      ) : null}

      {showSignature ? (
        <div className="sig-block">
          <div className="sig-line">Firma / V°B° Recepción</div>
        </div>
      ) : null}
    </div>
  );
}

export function ThermalCountTicketModal({
  open,
  onClose,
  session,
  rows,
  initialGuideId,
}: ThermalCountTicketModalProps) {
  const state = useAppSelector(
    (s) => ({
      config: s.config,
      online: s.online,
      sessionTransferMeta: s.sessionTransferMeta,
      preloadedTransfers: s.preloadedTransfers,
    }),
    shallowEqual,
  );
  const canRecoverFromGmail = Boolean(
    state.config.gmailManifestsEnabled &&
      (state.config.gmailBridgeUrl ?? '').trim() &&
      !state.config.demo &&
      state.online,
  );

  const snapshot = useMemo(
    () =>
      resolveSessionTransferSnapshot(
        session,
        state.sessionTransferMeta,
        state.preloadedTransfers,
      ),
    [session, state.preloadedTransfers, state.sessionTransferMeta],
  );

  const isMultiGuide = Boolean(snapshot?.guides && snapshot.guides.length > 1);
  const multiGuideAlloc = useMemo(() => {
    if (!isMultiGuide || !snapshot) return null;
    return allocateCountAcrossGuides(snapshot, rows);
  }, [isMultiGuide, rows, snapshot]);

  const detectedType = useMemo(
    () => detectThermalDocType(session, snapshot),
    [session, snapshot],
  );

  const [selectedGuideId, setSelectedGuideId] = useState<string>('');
  const [docType, setDocType] = useState<ThermalTicketDocType>(detectedType);
  const [qtyMode, setQtyMode] = useState<ThermalTicketQtyMode>('counted');
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [showLotMeta, setShowLotMeta] = useState(true);
  const [showCountSummary, setShowCountSummary] = useState(true);
  const [showSignature, setShowSignature] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDocType(detectedType);
    setQtyMode('counted');
    setOnlyDifferences(false);
    setShowLotMeta(true);
    setShowCountSummary(true);
    setShowSignature(false);
    if (snapshot?.guides && snapshot.guides.length > 1) {
      const validInitial =
        initialGuideId && snapshot.guides.some((g) => g.id === initialGuideId)
          ? initialGuideId
          : snapshot.guides[0].id;
      setSelectedGuideId(validInitial);
    } else {
      setSelectedGuideId('');
    }
  }, [detectedType, initialGuideId, open, session.id, snapshot]);

  const activeGuide = useMemo(() => {
    if (!isMultiGuide || !snapshot?.guides) return null;
    return snapshot.guides.find((g) => g.id === selectedGuideId) ?? snapshot.guides[0];
  }, [isMultiGuide, selectedGuideId, snapshot]);

  const hasGuideLines = Boolean(
    activeGuide ? activeGuide.lines.length > 0 : snapshot && snapshot.lines.length > 0,
  );

  const [hydrating, setHydrating] = useState(false);
  const [hydrateMessage, setHydrateMessage] = useState<string | null>(null);
  const autoHydratedSessionRef = useRef<string | null>(null);

  const handleRecoverFromGmail = useCallback(
    async (silent = false) => {
      if (hydrating || !canRecoverFromGmail) return;
      setHydrating(true);
      setHydrateMessage(null);
      try {
        const res = await store.hydrateSessionTransferFromGmail(session);
        if (res.ok && res.found > 0) {
          toast.success(
            'Detalle recuperado desde Gmail',
            `${res.found} guía${res.found === 1 ? '' : 's'} vinculada${res.found === 1 ? '' : 's'} con L:, VENC: y Lote.`,
          );
        } else if (!silent && res.message) {
          setHydrateMessage(res.message);
        } else if (silent && res.message) {
          setHydrateMessage(res.message);
        }
      } finally {
        setHydrating(false);
      }
    },
    [canRecoverFromGmail, hydrating, session],
  );

  useEffect(() => {
    if (!open) {
      autoHydratedSessionRef.current = null;
      setHydrateMessage(null);
      return;
    }
    if (
      docType === 'guia' &&
      !hasGuideLines &&
      canRecoverFromGmail &&
      autoHydratedSessionRef.current !== session.id
    ) {
      autoHydratedSessionRef.current = session.id;
      void handleRecoverFromGmail(true);
    }
  }, [canRecoverFromGmail, docType, handleRecoverFromGmail, hasGuideLines, open, session.id]);

  const ticketData = useMemo(
    () =>
      buildThermalCountTicketData({
        session,
        rows,
        snapshot,
        selectedGuideId: isMultiGuide ? activeGuide?.id : undefined,
        docType,
        qtyMode,
        onlyDifferences,
      }),
    [activeGuide?.id, docType, isMultiGuide, onlyDifferences, qtyMode, rows, session, snapshot],
  );

  const handlePrint = () => {
    window.print();
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        title="Ticket POS (80 mm)"
        subtitle="Formato térmico idéntico al script de correo: Arial negrita, 72/80 mm, código · descripción · cantidad y L:/VENC:/Lote."
        icon={<Printer className="h-5 w-5" />}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {formatNumber(ticketData.items.length)} ítems · {formatNumber(ticketData.totalCounted)} un.
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose}>
                Cerrar
              </Button>
              <Button onClick={handlePrint} icon={<Printer className="h-4 w-4" />}>
                Imprimir en POS (80mm)
              </Button>
            </div>
          </div>
        }
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,250px)_1fr]">
          {/* Opciones compactas */}
          <div className="space-y-3.5">
            {isMultiGuide && multiGuideAlloc ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">
                  Guía a imprimir
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {multiGuideAlloc.guides.map((item) => {
                    const active = item.guide.id === activeGuide?.id;
                    return (
                      <button
                        key={item.guide.id}
                        type="button"
                        onClick={() => setSelectedGuideId(item.guide.id)}
                        className={cn(
                          'rounded-xl border px-3 py-2 text-left transition',
                          active
                            ? 'border-brand/50 bg-brand-soft text-brand-strong dark:text-brand'
                            : 'border-line bg-surface text-ink hover:bg-surface-2',
                        )}
                      >
                        <p className="text-xs font-bold">
                          {item.guide.guideNumber ? `Guía ${item.guide.guideNumber}` : 'Guía'}
                          {item.guide.baseDocument ? ` · Doc. ${item.guide.baseDocument}` : ''}
                        </p>
                        <p className="tabular mt-0.5 text-[11px] opacity-80">
                          {formatNumber(item.countedUnits)} / {formatNumber(item.expectedUnits)} un.
                          {item.diffUnits === 0 && item.expectedUnits > 0
                            ? ' · Cuadra'
                            : ` · Dif. ${item.diffUnits > 0 ? `+${item.diffUnits}` : item.diffUnits}`}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted">
                Encabezado del ticket
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  [
                    { value: 'guia', label: 'Transferencia de Stock' },
                    { value: 'factura', label: 'Factura Proveedor' },
                    { value: 'inventario', label: 'Conteo de Inventario' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDocType(opt.value)}
                    className={cn(
                      'rounded-xl border px-3 py-2 text-left text-xs font-semibold transition',
                      docType === opt.value
                        ? 'border-brand/50 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface text-ink hover:bg-surface-2',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {hasGuideLines ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">
                  Cantidad en columna Cant
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQtyMode('counted')}
                    className={cn(
                      'rounded-xl border px-2.5 py-2 text-center text-xs font-semibold transition',
                      qtyMode === 'counted'
                        ? 'border-brand/50 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface text-ink hover:bg-surface-2',
                    )}
                  >
                    Conteo
                  </button>
                  <button
                    type="button"
                    onClick={() => setQtyMode('guide')}
                    className={cn(
                      'rounded-xl border px-2.5 py-2 text-center text-xs font-semibold transition',
                      qtyMode === 'guide'
                        ? 'border-brand/50 bg-brand-soft text-brand-strong dark:text-brand'
                        : 'border-line bg-surface text-ink hover:bg-surface-2',
                    )}
                  >
                    Guía exacta
                  </button>
                </div>
              </div>
            ) : null}

            <div className="space-y-2 rounded-xl border border-line bg-surface-2/55 p-3 text-xs">
              {docType === 'guia' && hasGuideLines ? (
                <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={showLotMeta}
                    onChange={(e) => setShowLotMeta(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-brand)]"
                  />
                  Mostrar L:, VENC: y Lote
                </label>
              ) : null}
              {qtyMode === 'counted' ? (
                <>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={onlyDifferences}
                      onChange={(e) => setOnlyDifferences(e.target.checked)}
                      className="h-4 w-4 accent-[var(--color-brand)]"
                    />
                    Solo diferencias / pendientes
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={showCountSummary}
                      onChange={(e) => setShowCountSummary(e.target.checked)}
                      className="h-4 w-4 accent-[var(--color-brand)]"
                    />
                    Resumen final de totales
                  </label>
                </>
              ) : null}
              <label className="flex cursor-pointer items-center gap-2 font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={showSignature}
                  onChange={(e) => setShowSignature(e.target.checked)}
                  className="h-4 w-4 accent-[var(--color-brand)]"
                />
                Línea de firma recepción
              </label>
            </div>

            {!hasGuideLines && docType === 'guia' ? (
              <div className="space-y-2 rounded-xl bg-info-soft px-3 py-2.5 text-[11px] leading-relaxed text-info">
                <p>
                  Este conteo no tiene líneas originales de guía guardadas (L:, VENC:, Lote). Igual se
                  imprime con el mismo ancho, tipografía y tabla de 80 mm.
                </p>
                {canRecoverFromGmail ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleRecoverFromGmail(false)}
                    loading={hydrating}
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    className="w-full"
                  >
                    {hydrating ? 'Buscando guía en Gmail…' : 'Recuperar desde Gmail'}
                  </Button>
                ) : null}
                {hydrateMessage ? (
                  <p className="text-[11px] opacity-85">{hydrateMessage}</p>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Vista previa real en papel térmico blanco */}
          <div className="flex max-h-[60vh] justify-center overflow-auto rounded-2xl border border-line bg-surface-2 p-3 sm:p-4">
            <div className="h-fit rounded-sm border border-neutral-300 bg-white shadow-sm">
              <ThermalPosTicketBody
                data={ticketData}
                session={session}
                showLotMeta={showLotMeta}
                showCountSummary={showCountSummary}
                showSignature={showSignature}
              />
            </div>
          </div>
        </div>
      </Modal>

      <ThermalPrintPortal
        open={open}
        styleId="thermal-count-80mm-print-style"
        sheetId="thermal-count-ticket-sheet"
        extraCss={THERMAL_POS_80MM_CSS}
        extraPrintCss={`
        #thermal-count-ticket-sheet .pos-80mm-ticket {
          margin: 0 !important;
          padding: 1mm 4.5mm 4mm 3.5mm !important;
          width: 72mm !important;
          max-width: 80mm !important;
        }`}
        sheetPadding="0"
      >
        <ThermalPosTicketBody
          data={ticketData}
          session={session}
          showLotMeta={showLotMeta}
          showCountSummary={showCountSummary}
          showSignature={showSignature}
        />
      </ThermalPrintPortal>
    </>
  );
}
