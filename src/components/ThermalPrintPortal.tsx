import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ThermalPrintCssOptions {
  /** ID del contenedor de impresión montado en `document.body`. */
  sheetId: string;
  /** CSS adicional aplicado tanto en vista previa como al imprimir (ej. `THERMAL_POS_80MM_CSS`). */
  extraCss?: string;
  /** Reglas adicionales dentro de `@media print`. */
  extraPrintCss?: string;
  /** Padding aplicado al contenedor raíz `#${sheetId}` dentro de `@media print`. */
  sheetPadding?: string;
  /** Ancho nominal del rollo térmico (por defecto `80mm`). */
  paperWidth?: string;
  /** Si es `true`, fija `min-width` al ancho del papel en `html, body`. */
  enforceMinBodyWidth?: boolean;
}

/**
 * Construye la hoja de estilos `@page` + `@media print` compartida para tickets térmicos de 80 mm.
 * Aísla únicamente `#${sheetId}` durante la impresión para no interferir con vistas A4/Carta.
 */
export function buildThermalPrintCss({
  sheetId,
  extraCss = '',
  extraPrintCss = '',
  sheetPadding = '0',
  paperWidth = '80mm',
  enforceMinBodyWidth = false,
}: ThermalPrintCssOptions): string {
  const minWidthRule = enforceMinBodyWidth ? `min-width: ${paperWidth} !important;` : '';
  return `
      ${extraCss}
      @page {
        size: ${paperWidth} auto;
        margin: 0mm;
      }
      @media print {
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          width: ${paperWidth} !important;
          ${minWidthRule}
          max-width: ${paperWidth} !important;
          height: auto !important;
          min-height: 0 !important;
          background: #ffffff !important;
          color: #000000 !important;
          overflow: visible !important;
        }
        body > *:not(#${sheetId}) {
          display: none !important;
        }
        #${sheetId} {
          display: block !important;
          position: static !important;
          width: ${paperWidth} !important;
          max-width: ${paperWidth} !important;
          margin: 0 !important;
          padding: ${sheetPadding} !important;
          background: #ffffff !important;
          color: #000000 !important;
        }
        ${extraPrintCss}
        #${sheetId} *,
        #${sheetId} *::before,
        #${sheetId} *::after {
          color: #000000 !important;
          border-color: #000000 !important;
          background: transparent !important;
          box-shadow: none !important;
          text-shadow: none !important;
        }
      }
    `;
}

export interface ThermalPrintPortalProps extends ThermalPrintCssOptions {
  /** Cuando es `true`, inyecta el CSS térmico de 80 mm en `document.head`. */
  open: boolean;
  /** ID del elemento `<style>` administrado temporalmente. */
  styleId: string;
  /** Clases opcionales para el contenedor oculto montado en `document.body`. */
  sheetClassName?: string;
  /** Permite mantener el CSS activo (p. ej. vista previa) aunque aún no haya contenido para imprimir. */
  renderSheet?: boolean;
  children: ReactNode;
}

/**
 * Portal y administrador de estilos `@media print` compartido entre los tickets térmicos
 * de conteo (`ThermalCountTicketModal`) y de bultos cerrados (`ThermalShipmentReceiptModal`).
 */
export function ThermalPrintPortal({
  open,
  styleId,
  sheetId,
  sheetClassName = 'hidden',
  renderSheet = true,
  extraCss,
  extraPrintCss,
  sheetPadding,
  paperWidth,
  enforceMinBodyWidth,
  children,
}: ThermalPrintPortalProps) {
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent = buildThermalPrintCss({
      sheetId,
      extraCss,
      extraPrintCss,
      sheetPadding,
      paperWidth,
      enforceMinBodyWidth,
    });
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [open, styleId, sheetId, extraCss, extraPrintCss, sheetPadding, paperWidth, enforceMinBodyWidth]);

  if (!open || !renderSheet || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div id={sheetId} className={sheetClassName}>
      {children}
    </div>,
    document.body,
  );
}
