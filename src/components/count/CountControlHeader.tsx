import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  ArrowUp,
  Barcode,
  CalendarClock,
  Camera,
  Hash,
  Keyboard,
  MoreHorizontal,
  Printer,
  Repeat2,
  Zap,
  Search,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Progress } from '../ui/Progress';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import type { GuideAllocationSummary } from '../../lib/thermalCountTicket';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import type { ReconciliationRow } from '../../types';

export type CountInputSource = 'camera' | 'pda';

interface CountControlHeaderProps {
  inputRef: RefObject<HTMLInputElement | null>;
  inputSource: CountInputSource;
  manualOpen: boolean;
  keyboardEnabled: boolean;
  codeInput: string;
  cameraFacing?: 'environment' | 'user';
  scannerPaused: boolean;
  anyModal: boolean;
  flash: ScannerFlashSignal | null;
  askQuantityOnScan: boolean;
  expiryCaptureAvailable?: boolean;
  expiryCaptureEnabled?: boolean;
  isTouchDevice: boolean;
  skuCount: number;
  units: number;
  blind: boolean;
  hasTheoretical: boolean;
  expectedTotal: number;
  simpleMode?: boolean;
  progress: number | null;
  multiGuideAlloc: {
    guides: GuideAllocationSummary[];
    unassignedRows: ReconciliationRow[];
  } | null;
  onSelectCamera: () => void;
  onSelectPda: () => void;
  onToggleAskQuantity: () => void;
  onToggleExpiryCapture?: () => void;
  onOpenMovement: () => void;
  onOpenPicker: () => void;
  onToggleManualKeyboard: () => void;
  onOpenScannerModal: () => void;
  onOpenTicket: () => void;
  onScanCamera: (code: string) => void;
  onScannerPausedChange: (paused: boolean) => void;
  onCodeInputChange: (value: string) => void;
  onSubmitInput: () => void;
  onClearCodeInput: () => void;
}

export function CountControlHeader({
  inputRef,
  inputSource,
  manualOpen,
  keyboardEnabled,
  codeInput,
  cameraFacing,
  scannerPaused,
  anyModal,
  flash,
  askQuantityOnScan,
  expiryCaptureAvailable,
  expiryCaptureEnabled,
  isTouchDevice,
  skuCount,
  units,
  blind,
  hasTheoretical,
  expectedTotal,
  simpleMode,
  progress,
  multiGuideAlloc,
  onSelectCamera,
  onSelectPda,
  onToggleAskQuantity,
  onToggleExpiryCapture,
  onOpenMovement,
  onOpenPicker,
  onToggleManualKeyboard,
  onOpenScannerModal,
  onOpenTicket,
  onScanCamera,
  onScannerPausedChange,
  onCodeInputChange,
  onSubmitInput,
  onClearCodeInput,
}: CountControlHeaderProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  return (
    <>
      {/* En escritorio se mantienen los controles rápidos arriba; en móvil pasan al menú ••• */}
      <div className="hidden items-center justify-between gap-2 sm:flex">
        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-2xs lg:p-1">
          <button
            type="button"
            onClick={onSelectCamera}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              inputSource === 'camera'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Camera className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            Cámara
          </button>
          <button
            type="button"
            onClick={onSelectPda}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              inputSource === 'pda'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Barcode className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            Pistola / Manual
          </button>
        </div>

        <div className="flex items-center gap-1.5 lg:gap-2">
          <button
            type="button"
            onClick={onToggleAskQuantity}
            title={
              askQuantityOnScan
                ? 'Al escanear pide cantidad'
                : 'Al escanear suma +1 directo'
            }
            className={cn(
              'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
              askQuantityOnScan
                ? 'border-brand/40 bg-brand-soft text-brand-strong dark:border-brand/50 dark:text-brand'
                : 'border-line bg-surface text-muted hover:text-ink dark:border-[#50505d]',
            )}
          >
            {askQuantityOnScan ? (
              <>
                <Hash className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" /> Pedir cant.
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5 text-brand lg:h-4.5 lg:w-4.5" /> Ráfaga +1
              </>
            )}
          </button>
          {expiryCaptureAvailable && onToggleExpiryCapture ? (
            <button
              type="button"
              onClick={onToggleExpiryCapture}
              title={
                expiryCaptureEnabled
                  ? 'Captura de vencimientos activa para esta sesión'
                  : 'Captura de vencimientos desactivada para esta sesión'
              }
              className={cn(
                'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition lg:gap-2 lg:px-4 lg:py-2 lg:text-sm',
                expiryCaptureEnabled
                  ? 'border-brand/40 bg-brand-soft text-brand-strong dark:border-brand/50 dark:text-brand'
                  : 'border-line bg-surface text-muted hover:text-ink dark:border-[#50505d]',
              )}
            >
              <CalendarClock className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
              <span>{expiryCaptureEnabled ? 'Venc. ON' : 'Venc. OFF'}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenMovement}
            title="Registrar venta o ingreso durante el conteo"
            className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-muted transition hover:text-ink dark:border-[#50505d] lg:gap-2 lg:px-4 lg:py-2 lg:text-sm"
          >
            <Repeat2 className="h-3.5 w-3.5 lg:h-4.5 lg:w-4.5" />
            <span>Mov.</span>
          </button>
        </div>
      </div>

      {/* Visor integrado de cámara (sin saltos visuales gracias al overlay interno) */}
      {inputSource === 'camera' ? (
        <InlineScanner
          enabled
          onScan={onScanCamera}
          initialFacing={cameraFacing}
          paused={scannerPaused || anyModal}
          onPausedChange={onScannerPausedChange}
          flashSignal={flash}
        />
      ) : null}

      {/* Barra única de conteo: Buscar + Código + ••• (móvil) a la izquierda, Totales a la derecha */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-2.5 py-2 shadow-2xs lg:px-4 lg:py-3">
        <div className="flex items-center gap-1.5 lg:gap-2.5">
          <button
            type="button"
            onClick={onOpenPicker}
            aria-label="Buscar producto manualmente"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand-strong transition active:scale-95 dark:text-brand lg:h-11 lg:px-4 lg:text-[15px]"
          >
            <Search className="h-4 w-4 lg:h-5 lg:w-5" />
            <span>Buscar</span>
          </button>
          <button
            type="button"
            onClick={onToggleManualKeyboard}
            aria-label={manualOpen ? 'Ocultar ingreso de código' : 'Ingresar código con teclado'}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-95 lg:h-11 lg:px-4 lg:text-[15px]',
              (inputSource === 'camera' ? manualOpen : keyboardEnabled)
                ? 'border-brand/40 bg-brand-soft/60 text-brand-strong dark:text-brand'
                : 'border-line bg-surface-2 text-muted hover:text-ink',
            )}
          >
            <Keyboard className="h-4 w-4 lg:h-5 lg:w-5" />
            <span className="hidden sm:inline">Código</span>
          </button>
          {inputSource === 'pda' ? (
            <button
              type="button"
              onClick={() => {
                if (isTouchDevice) {
                  onSelectCamera();
                } else {
                  onOpenScannerModal();
                }
              }}
              aria-label={isTouchDevice ? 'Volver al visor de cámara' : 'Abrir cámara rápida'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition hover:text-ink lg:h-11 lg:w-11"
            >
              <Camera className="h-4 w-4 lg:h-5 lg:w-5" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onToggleAskQuantity}
            aria-label={askQuantityOnScan ? 'Cambiar a ráfaga +1' : 'Pedir cantidad al escanear'}
            title={askQuantityOnScan ? 'Modo: pedir cantidad' : 'Modo: ráfaga +1'}
            className={cn(
              'inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 sm:hidden',
              askQuantityOnScan
                ? 'border-brand/45 bg-brand-soft text-brand-strong dark:text-brand'
                : 'border-line bg-surface-2 text-muted',
            )}
          >
            {askQuantityOnScan ? (
              <>
                <Hash className="h-3.5 w-3.5" />
                <span>Cant.</span>
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5 text-brand" />
                <span>+1</span>
              </>
            )}
          </button>

          <div ref={moreMenuRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              aria-label="Más opciones de conteo"
              aria-expanded={moreOpen}
              className={cn(
                'relative inline-flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95',
                moreOpen
                  ? 'border-brand bg-brand-soft text-brand-strong dark:text-brand'
                  : 'border-line bg-surface-2 text-muted hover:text-ink',
              )}
            >
              <MoreHorizontal className="h-4 w-4" />
              {askQuantityOnScan || inputSource === 'pda' ? (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-brand" />
              ) : null}
            </button>

            {moreOpen ? (
              <div className="absolute left-0 top-11 z-40 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)]">
                <button
                  type="button"
                  onClick={() => {
                    if (inputSource === 'camera') {
                      onSelectPda();
                    } else {
                      onSelectCamera();
                    }
                    setMoreOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <span className="flex items-center gap-2">
                    {inputSource === 'camera' ? (
                      <Barcode className="h-4 w-4 text-brand" />
                    ) : (
                      <Camera className="h-4 w-4 text-brand" />
                    )}
                    {inputSource === 'camera' ? 'Usar pistola / manual' : 'Usar visor cámara'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleAskQuantity();
                    setMoreOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <span className="flex items-center gap-2">
                    {askQuantityOnScan ? (
                      <Zap className="h-4 w-4 text-brand" />
                    ) : (
                      <Hash className="h-4 w-4 text-brand" />
                    )}
                    {askQuantityOnScan ? 'Cambiar a ráfaga +1' : 'Pedir cantidad al escanear'}
                  </span>
                </button>
                {expiryCaptureAvailable && onToggleExpiryCapture ? (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleExpiryCapture();
                      setMoreOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                  >
                    <span className="flex items-center gap-2">
                      <CalendarClock
                        className={cn(
                          'h-4 w-4',
                          expiryCaptureEnabled ? 'text-brand' : 'text-muted',
                        )}
                      />
                      {expiryCaptureEnabled ? 'Vencimientos: Activado' : 'Vencimientos: Desactivado'}
                    </span>
                  </button>
                ) : null}
                <div className="my-1 border-t border-line" />
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenMovement();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <Repeat2 className="h-4 w-4 text-muted" />
                  <span>Registrar movimiento (Mov.)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenTicket();
                  }}
                  className="hidden w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-surface-2 md:flex"
                >
                  <Printer className="h-4 w-4 text-brand" />
                  <span>Imprimir ticket (80 mm)</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="text-right">
          <p className="tabular text-xs font-bold text-ink sm:text-sm lg:text-lg">
            Total: {formatNumber(skuCount)}{' '}
            <span className="font-semibold text-muted">({formatNumber(units)})</span>
          </p>
          {!blind && hasTheoretical ? (
            <p className="tabular text-xs font-semibold text-muted lg:text-base">
              Teórico: {formatNumber(expectedTotal)} un.
            </p>
          ) : null}
        </div>
      </div>

      {/* Campo de código para pistola láser o escritura manual */}
      {inputSource === 'pda' || manualOpen ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitInput();
          }}
          className="flex gap-2 lg:gap-3"
        >
          <div className="relative flex-1">
            <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-brand lg:left-4 lg:h-5.5 lg:w-5.5" />
            <input
              ref={inputRef}
              value={codeInput}
              onChange={(event) => onCodeInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Tab') {
                  event.preventDefault();
                  onSubmitInput();
                }
              }}
              placeholder={
                keyboardEnabled
                  ? 'Escribe SKU o código de barras…'
                  : 'Listo para pistola láser (sin teclado)…'
              }
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
              inputMode={keyboardEnabled ? 'text' : 'none'}
              aria-label="Código de barras"
              className="h-11 w-full rounded-xl border-2 border-brand/35 bg-surface pl-10 pr-9 text-sm font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 dark:border-brand/45 dark:bg-[#101013] lg:h-14 lg:pl-12 lg:pr-11 lg:text-lg"
            />
            {codeInput ? (
              <button
                type="button"
                onClick={onClearCodeInput}
                aria-label="Limpiar código"
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink lg:right-2 lg:h-10 lg:w-10 lg:text-xl"
              >
                ×
              </button>
            ) : null}
          </div>
          <Button
            type="submit"
            size="lg"
            variant="primary"
            className="h-11 shrink-0 px-3.5 lg:h-14 lg:px-6 lg:text-base"
            icon={<ArrowUp className="h-4 w-4 rotate-45 lg:h-5 lg:w-5" />}
          >
            Sumar
          </Button>
        </form>
      ) : null}

      {/* Barra de progreso en modo guiado (compacta) */}
      {!blind && hasTheoretical && !simpleMode ? (
        <div className="rounded-xl border border-line bg-surface px-3 py-2 lg:px-4 lg:py-3">
          <div className="flex items-center justify-between text-[11px] lg:text-sm">
            <span className="font-bold uppercase tracking-wide text-muted">Avance de sesión</span>
            <Badge
              tone={progress !== null && progress >= 1 ? 'success' : 'brand'}
              className="text-[11px] lg:text-sm"
            >
              {formatNumber(units)} / {formatNumber(expectedTotal)}
            </Badge>
          </div>
          <Progress
            value={progress ?? 0}
            tone={progress !== null && progress >= 1 ? 'success' : 'brand'}
            className="mt-1.5 lg:mt-2.5"
          />
          {multiGuideAlloc ? (
            <p className="tabular mt-1.5 truncate text-[11px] text-muted lg:mt-2 lg:text-xs">
              {multiGuideAlloc.guides.map((g, idx) => {
                const tag = g.guide.guideNumber
                  ? `G. ${g.guide.guideNumber}`
                  : g.guide.baseDocument
                    ? `Doc. ${g.guide.baseDocument}`
                    : `Guía ${idx + 1}`;
                const complete = g.expectedUnits > 0 && g.countedUnits === g.expectedUnits;
                const over = g.expectedUnits > 0 && g.countedUnits > g.expectedUnits;
                const pending = Math.max(0, g.expectedUnits - g.countedUnits);
                return (
                  <span key={g.guide.id}>
                    {idx > 0 ? <span className="mx-1.5 text-muted/60">·</span> : null}
                    <span
                      className={cn(
                        'font-semibold',
                        complete ? 'text-success' : over ? 'text-warning' : 'text-ink',
                      )}
                    >
                      {tag}: {formatNumber(g.countedUnits)}/{formatNumber(g.expectedUnits)}
                      {complete
                        ? ' OK'
                        : over
                          ? ` (+${formatNumber(g.countedUnits - g.expectedUnits)})`
                          : pending > 0
                            ? ` (${formatNumber(pending)} pend.)`
                            : ''}
                    </span>
                  </span>
                );
              })}
              {multiGuideAlloc.unassignedRows.length > 0 ? (
                <>
                  <span className="mx-1.5 text-muted/60">·</span>
                  <span className="font-semibold text-warning">
                    Sin guía: {formatNumber(multiGuideAlloc.unassignedRows.length)}
                  </span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
