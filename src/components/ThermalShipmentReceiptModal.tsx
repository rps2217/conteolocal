import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Printer } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';
import {
  buildShipmentPrintDetails,
  formatContainerDisplay,
  formatPackageDateParts,
  formatPackageNumber,
  type ShipmentPrintDetail,
  type ShipmentSequenceSummary,
} from '../lib/packages';
import type { PackageScan } from '../types';

interface ThermalShipmentReceiptModalProps {
  open: boolean;
  onClose: () => void;
  packages: PackageScan[];
  summaries: ShipmentSequenceSummary[];
  selectedShipments: string[];
  onChangeSelected: (next: string[]) => void;
  operatorName?: string;
  deviceName?: string;
}

function ThermalReceiptContent({
  details,
  printedAt,
  operatorName,
  deviceName,
  includeItems,
  includeLinks,
  includeSignature,
}: {
  details: ShipmentPrintDetail[];
  printedAt: { dateLabel: string; timeLabel: string };
  operatorName?: string;
  deviceName?: string;
  includeItems: boolean;
  includeLinks: boolean;
  includeSignature: boolean;
}) {
  const totalScans = details.reduce((sum, entry) => sum + entry.items.length, 0);
  const totalMissing = details.reduce(
    (sum, entry) => sum + entry.summary.missingNumbers.length,
    0,
  );
  const totalExpected = details.reduce((sum, entry) => sum + entry.summary.expectedTotal, 0);

  return (
    <div
      className="mx-auto w-full font-mono text-[11px] leading-[1.35] text-black"
      style={{ color: '#000000' }}
    >
      <div className="border-b border-dashed border-black pb-2 text-center">
        <p className="text-[13px] font-bold tracking-tight uppercase">
          CONTEOPRO · BULTOS CERRADOS
        </p>
        <p className="text-[11px] font-bold uppercase">DETALLE DE ENVÍOS (80 mm)</p>
        <p className="mt-1 text-[10px]">
          Emisión: {printedAt.dateLabel} {printedAt.timeLabel.slice(0, 5)}
        </p>
        {operatorName || deviceName ? (
          <p className="text-[10px]">
            {[operatorName, deviceName].filter(Boolean).join(' · ')}
          </p>
        ) : null}
      </div>

      <div className="border-b border-dashed border-black py-1.5 text-[10px]">
        <div className="flex justify-between">
          <span>Envíos seleccionados:</span>
          <strong className="tabular">{formatNumber(details.length)}</strong>
        </div>
        <div className="flex justify-between">
          <span>Bultos leídos / esperados:</span>
          <strong className="tabular">
            {formatNumber(totalScans)} / {formatNumber(totalExpected)}
          </strong>
        </div>
        <div className="flex justify-between">
          <span>Bultos faltantes:</span>
          <strong className="tabular">{formatNumber(totalMissing)}</strong>
        </div>
      </div>

      <div className="divide-y divide-dashed divide-black">
        {details.map(({ summary, fullMissingSummary, items }) => {
          const hasMissing = summary.missingNumbers.length > 0;
          const spansMultiDay = summary.dates.length > 1;
          return (
            <section key={summary.shipment} className="py-2">
              <div style={{ breakInside: 'avoid' }}>
                <p className="text-[12px] font-bold">ENVÍO: {summary.shipment}</p>
                {summary.manifestRecipient ? (
                  <p className="text-[10px] font-bold uppercase">
                    Dest.: {summary.manifestRecipient}
                  </p>
                ) : null}
                {summary.manifestCommune || summary.manifestReference ? (
                  <p className="text-[10px]">
                    {[
                      summary.manifestCommune ? `Comuna: ${summary.manifestCommune}` : '',
                      summary.manifestReference ? `Ref.: ${summary.manifestReference}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ) : null}
                {summary.manifestNumber ? (
                  <p className="text-[9px]">Manifiesto: {summary.manifestNumber}</p>
                ) : null}
                {summary.routing ? (
                  <p className="text-[10px]">Encam.: {summary.routing}</p>
                ) : null}
                <div className="mt-1 border border-black px-1.5 py-0.5 text-[10px] font-bold uppercase">
                  {hasMissing ? (
                    <span>
                      INCOMPLETO {summary.scannedNumbers.length}/{summary.expectedTotal} · FALTAN{' '}
                      {summary.missingNumbers.length}
                    </span>
                  ) : summary.expectedTotal > 1 ? (
                    <span>
                      COMPLETO {summary.scannedNumbers.length}/{summary.expectedTotal} (001–
                      {formatPackageNumber(summary.expectedTotal)})
                    </span>
                  ) : (
                    <span>REGISTRADO ({summary.scannedNumbers.length} BULTO)</span>
                  )}
                </div>
                {spansMultiDay ? (
                  <p className="mt-0.5 text-[10px]">
                    Días ({summary.dates.length}): {summary.firstDate} al {summary.lastDate}
                  </p>
                ) : summary.firstDate ? (
                  <p className="mt-0.5 text-[10px]">Fecha envío: {summary.firstDate}</p>
                ) : null}
                {hasMissing ? (
                  <p className="mt-1 text-[10px] font-bold break-words">
                    FALTANTES: {fullMissingSummary}
                  </p>
                ) : null}
              </div>

              {includeItems && items.length > 0 ? (
                <div className="mt-1.5">
                  <div className="flex justify-between border-y border-black py-0.5 text-[9px] font-bold uppercase">
                    <span className="w-[42px]">Bulto</span>
                    <span className="flex-1">Fecha / Hora</span>
                    {includeLinks ? <span className="w-[56px] text-right">Orden</span> : null}
                  </div>
                  <div className="divide-y divide-dotted divide-black/60">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        className="py-0.5 text-[10px]"
                        style={{ breakInside: 'avoid' }}
                      >
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="tabular w-[42px] shrink-0 font-bold">
                            {item.packageNumber}
                            {item.repeatedNumber ? '*' : ''}
                          </span>
                          <span className="tabular flex-1 truncate">
                            {item.dateLabel} {item.timeLabel}
                          </span>
                          {includeLinks ? (
                            <span className="tabular w-[56px] shrink-0 text-right">
                              {item.orderNumber ?? '—'}
                            </span>
                          ) : null}
                        </div>
                        {includeLinks && item.containerCode ? (
                          <p className="pl-2 text-[9px] break-all">
                            SSCC: {formatContainerDisplay(item.containerCode)}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="mt-1 flex justify-between text-[10px]">
                <span>Lecturas del envío: {formatNumber(items.length)}</span>
                {summary.declaredTotal ? (
                  <span>Guía: {formatNumber(summary.declaredTotal)}</span>
                ) : summary.manifestExpectedPackages ? (
                  <span>Manif.: {formatNumber(summary.manifestExpectedPackages)}</span>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>

      <div className="border-t border-dashed border-black pt-2 text-[10px]" style={{ breakInside: 'avoid' }}>
        <div className="flex justify-between font-bold">
          <span>TOTAL ENVÍOS:</span>
          <span className="tabular">{formatNumber(details.length)}</span>
        </div>
        <div className="flex justify-between font-bold">
          <span>TOTAL LECTURAS:</span>
          <span className="tabular">{formatNumber(totalScans)}</span>
        </div>
        {totalMissing > 0 ? (
          <div className="flex justify-between font-bold">
            <span>TOTAL FALTANTES:</span>
            <span className="tabular">{formatNumber(totalMissing)}</span>
          </div>
        ) : null}
        {details.some((d) => d.items.some((item) => item.repeatedNumber)) ? (
          <p className="mt-1 text-[9px]">* N° de bulto con más de una lectura registrada.</p>
        ) : null}
      </div>

      {includeSignature ? (
        <div className="mt-4 pt-2 text-[10px]" style={{ breakInside: 'avoid' }}>
          <p>Recibido / Revisado por:</p>
          <div className="mt-6 border-b border-black" />
          <p className="mt-1 text-center text-[9px]">Nombre y Firma</p>
        </div>
      ) : null}

      <p className="mt-3 text-center text-[9px]">--- Fin del ticket (80 mm) ---</p>
    </div>
  );
}

export function ThermalShipmentReceiptModal({
  open,
  onClose,
  packages,
  summaries,
  selectedShipments,
  onChangeSelected,
  operatorName,
  deviceName,
}: ThermalShipmentReceiptModalProps) {
  const [includeItems, setIncludeItems] = useState(true);
  const [includeLinks, setIncludeLinks] = useState(true);
  const [includeSignature, setIncludeSignature] = useState(true);

  const selectedSet = useMemo(() => new Set(selectedShipments), [selectedShipments]);

  const details = useMemo(() => {
    if (selectedShipments.length === 0) return [];
    return buildShipmentPrintDetails(packages, summaries, selectedShipments);
  }, [packages, summaries, selectedShipments]);

  const printedAt = useMemo(
    () => formatPackageDateParts(Date.now()),
    // Recalcular fecha/hora al abrir el modal o cambiar selección.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, selectedShipments.length],
  );

  // Inyecta reglas @page 80mm solo mientras este modal de ticket térmico está abierto
  // para no interferir con la impresión normal (A4/Carta) de la pantalla de cuadratura.
  useEffect(() => {
    if (!open) return;
    const styleEl = document.createElement('style');
    styleEl.id = 'thermal-80mm-print-style';
    styleEl.textContent = `
      @page {
        size: 80mm auto;
        margin: 0mm;
      }
      @media print {
        html, body {
          width: 80mm !important;
          min-width: 80mm !important;
          max-width: 80mm !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          color: #000000 !important;
          overflow: visible !important;
        }
        body > *:not(#thermal-receipt-sheet) {
          display: none !important;
        }
        #thermal-receipt-sheet {
          display: block !important;
          position: static !important;
          width: 80mm !important;
          max-width: 80mm !important;
          margin: 0 !important;
          padding: 3mm 4mm 8mm !important;
          background: #ffffff !important;
          color: #000000 !important;
        }
        #thermal-receipt-sheet *,
        #thermal-receipt-sheet *::before,
        #thermal-receipt-sheet *::after {
          color: #000000 !important;
          border-color: #000000 !important;
          background: transparent !important;
          box-shadow: none !important;
          text-shadow: none !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [open]);

  const toggleShipment = (shipment: string) => {
    if (selectedSet.has(shipment)) {
      onChangeSelected(selectedShipments.filter((item) => item !== shipment));
    } else {
      onChangeSelected([...selectedShipments, shipment]);
    }
  };

  const incompleteList = useMemo(
    () => summaries.filter((entry) => entry.missingNumbers.length > 0).map((entry) => entry.shipment),
    [summaries],
  );

  const handlePrint = () => {
    if (details.length === 0) return;
    window.print();
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        title="Ticket térmico 80 mm"
        subtitle="Selecciona los envíos a imprimir y revisa la vista previa antes de enviar a la impresora térmica."
        icon={<Printer className="h-5 w-5" />}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted">
              {details.length === 0
                ? 'Marca al menos un envío'
                : `${formatNumber(details.length)} ${details.length === 1 ? 'envío' : 'envíos'} · rollo 80 mm`}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                Cerrar
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={details.length === 0}
                onClick={handlePrint}
                icon={<Printer className="h-4 w-4" />}
              >
                Imprimir 80 mm
              </Button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_316px] md:items-start">
          {/* Selección de envíos y opciones del ticket */}
          <div className="space-y-3">
            <div className="rounded-2xl border border-line bg-surface-2/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <span className="text-xs font-bold uppercase tracking-wide text-muted">
                  Envíos incluidos ({selectedShipments.length}/{summaries.length})
                </span>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => onChangeSelected(summaries.map((entry) => entry.shipment))}
                    className="text-brand hover:underline"
                  >
                    Todos
                  </button>
                  {incompleteList.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => onChangeSelected(incompleteList)}
                      className="text-warning hover:underline"
                    >
                      Incompletos ({incompleteList.length})
                    </button>
                  ) : null}
                  {selectedShipments.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => onChangeSelected([])}
                      className="text-muted hover:text-ink hover:underline"
                    >
                      Limpiar
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="thin-scrollbar max-h-56 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
                {summaries.map((entry) => {
                  const checked = selectedSet.has(entry.shipment);
                  const hasMissing = entry.missingNumbers.length > 0;
                  return (
                    <button
                      key={entry.shipment}
                      type="button"
                      onClick={() => toggleShipment(entry.shipment)}
                      className={cn(
                        'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs transition',
                        checked ? 'bg-brand-soft/45' : 'hover:bg-surface-2/70',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition',
                          checked
                            ? 'border-brand bg-brand text-on-brand'
                            : 'border-line bg-surface-2 text-transparent',
                        )}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono font-bold text-ink">
                          Envío {entry.shipment}
                        </p>
                        {entry.manifestRecipient || entry.manifestCommune ? (
                          <p className="truncate text-[11px] font-medium text-ink/85">
                            {[entry.manifestRecipient, entry.manifestCommune, entry.manifestReference]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        ) : null}
                        <p className="truncate text-[11px] text-muted">
                          {entry.scannedNumbers.length}/{entry.expectedTotal} bultos
                          {hasMissing
                            ? ` · Faltan ${entry.missingNumbers.length} (${entry.missingSummary})`
                            : entry.expectedTotal > 1
                              ? ' · Completo'
                              : ''}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 rounded-2xl border border-line bg-surface-2/60 p-3">
              <span className="block text-xs font-bold uppercase tracking-wide text-muted">
                Contenido del ticket
              </span>
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={includeItems}
                  onChange={(event) => setIncludeItems(event.target.checked)}
                  className="h-4 w-4 rounded border-line accent-brand"
                />
                Incluir listado detallado por bulto
              </label>
              {includeItems ? (
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={includeLinks}
                    onChange={(event) => setIncludeLinks(event.target.checked)}
                    className="h-4 w-4 rounded border-line accent-brand"
                  />
                  Mostrar Contenedor SSCC y N° de Orden
                </label>
              ) : null}
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={includeSignature}
                  onChange={(event) => setIncludeSignature(event.target.checked)}
                  className="h-4 w-4 rounded border-line accent-brand"
                />
                Incluir espacio de firma / recepción
              </label>
            </div>
          </div>

          {/* Vista previa papel térmico 80 mm */}
          <div className="flex flex-col items-center rounded-2xl border border-line bg-surface-2/80 p-3">
            <span className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Vista previa rollo 80 mm
            </span>
            {details.length === 0 ? (
              <div className="flex h-48 w-full max-w-[302px] items-center justify-center rounded-lg border border-dashed border-line bg-white p-4 text-center text-xs text-slate-500">
                Selecciona uno o más envíos para generar el ticket térmico.
              </div>
            ) : (
              <div className="w-full max-w-[302px] rounded-sm border border-slate-300 bg-white p-3.5 shadow-sm">
                <ThermalReceiptContent
                  details={details}
                  printedAt={printedAt}
                  operatorName={operatorName}
                  deviceName={deviceName}
                  includeItems={includeItems}
                  includeLinks={includeLinks}
                  includeSignature={includeSignature}
                />
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Hoja real oculta en pantalla y visible únicamente en @media print a exactos 80 mm */}
      {open && details.length > 0
        ? createPortal(
            <div id="thermal-receipt-sheet" className="hidden bg-white text-black">
              <ThermalReceiptContent
                details={details}
                printedAt={printedAt}
                operatorName={operatorName}
                deviceName={deviceName}
                includeItems={includeItems}
                includeLinks={includeLinks}
                includeSignature={includeSignature}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
