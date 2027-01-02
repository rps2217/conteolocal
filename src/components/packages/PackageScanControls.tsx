import type { RefObject } from 'react';
import {
  ArrowUp,
  Barcode,
  Camera,
  Keyboard,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Toggle } from '../ui/Toggle';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import { DailySummaryList } from './DailySummaryList';
import type { PackageInputSource } from './usePackageScanner';
import { cn } from '../../lib/cn';

interface PackageScanControlsProps {
  inputRef: RefObject<HTMLInputElement | null>;
  inputSource: PackageInputSource;
  manualOpen: boolean;
  keyboardEnabled: boolean;
  codeInput: string;
  cameraFacing?: 'environment' | 'user';
  scannerPaused: boolean;
  flash: ScannerFlashSignal | null;
  blockDuplicates: boolean;
  gmailBridgeEnabled: boolean;
  autoPipelineEnabled: boolean;
  dailySummary: Array<{ dateLabel: string; dayLabel: string; count: number }>;
  dateFilter: string;
  today: string;
  summaryExpanded: boolean;
  canDeleteBatch: boolean;
  onSwitchToCamera: () => void;
  onSwitchToPda: () => void;
  onToggleManualKeyboard: () => void;
  onScanCode: (code: string) => void;
  onScannerPausedChange: (paused: boolean) => void;
  onCodeInputChange: (value: string) => void;
  onSubmitInput: () => void;
  onClearCodeInput: () => void;
  onToggleBlockDuplicates: (checked: boolean) => void;
  onToggleAutoPipeline: (checked: boolean) => void;
  onToggleSummaryExpanded: () => void;
  onSelectDate: (date: string) => void;
  onRemoveDayBatch: (entry: { dateLabel: string; dayLabel: string; count: number }) => void;
}

export function PackageScanControls({
  inputRef,
  inputSource,
  manualOpen,
  keyboardEnabled,
  codeInput,
  cameraFacing,
  scannerPaused,
  flash,
  blockDuplicates,
  gmailBridgeEnabled,
  autoPipelineEnabled,
  dailySummary,
  dateFilter,
  today,
  summaryExpanded,
  canDeleteBatch,
  onSwitchToCamera,
  onSwitchToPda,
  onToggleManualKeyboard,
  onScanCode,
  onScannerPausedChange,
  onCodeInputChange,
  onSubmitInput,
  onClearCodeInput,
  onToggleBlockDuplicates,
  onToggleAutoPipeline,
  onToggleSummaryExpanded,
  onSelectDate,
  onRemoveDayBatch,
}: PackageScanControlsProps) {
  return (
    <div className="space-y-2.5 lg:sticky lg:top-24 lg:space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
          <button
            type="button"
            onClick={onSwitchToCamera}
            className={cn(
              'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
              inputSource === 'camera'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Camera className="h-4 w-4" />
            Cámara
          </button>
          <button
            type="button"
            onClick={onSwitchToPda}
            className={cn(
              'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm',
              inputSource === 'pda'
                ? 'bg-brand text-on-brand shadow-xs'
                : 'text-muted hover:text-ink',
            )}
          >
            <Barcode className="h-4 w-4" />
            Pistola / Manual
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleManualKeyboard}
          aria-label={manualOpen ? 'Ocultar ingreso manual' : 'Ingresar código con teclado'}
          className={cn(
            'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition active:scale-95 sm:text-sm',
            (inputSource === 'camera' ? manualOpen : keyboardEnabled)
              ? 'border-brand/40 bg-brand-soft/60 text-brand-strong dark:text-brand'
              : 'border-line bg-surface text-muted hover:text-ink',
          )}
        >
          <Keyboard className="h-4 w-4" />
          <span>{inputSource === 'camera' ? 'Teclado' : keyboardEnabled ? 'Teclado' : 'Láser'}</span>
        </button>
      </div>

      {inputSource === 'camera' ? (
        <InlineScanner
          enabled
          onScan={onScanCode}
          initialFacing={cameraFacing}
          paused={scannerPaused}
          onPausedChange={onScannerPausedChange}
          flashSignal={flash}
        />
      ) : null}

      {inputSource === 'pda' || manualOpen ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitInput();
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-brand" />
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
                  ? 'Escanea etiqueta de bulto o contenedor…'
                  : 'Listo para pistola láser (logística o Knop)…'
              }
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
              inputMode={keyboardEnabled ? 'text' : 'none'}
              aria-label="Código de etiqueta del bulto"
              className="h-11 w-full rounded-xl border-2 border-brand/35 bg-surface pl-10 pr-9 text-sm font-semibold text-ink shadow-inner outline-none transition placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-4 focus:ring-brand/15 dark:border-brand/45 dark:bg-[#101013] lg:h-12"
            />
            {codeInput ? (
              <button
                type="button"
                onClick={onClearCodeInput}
                aria-label="Limpiar código"
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
              >
                ×
              </button>
            ) : null}
          </div>
          <Button
            type="submit"
            size="lg"
            variant="primary"
            className="h-11 shrink-0 px-4 lg:h-12"
            icon={<ArrowUp className="h-4 w-4 rotate-45" />}
          >
            Registrar
          </Button>
        </form>
      ) : null}

      {/* Controles compactos fijos en la columna izquierda de escritorio */}
      <div className="hidden space-y-3 lg:block">
        <Card className="divide-y divide-line px-3.5 py-0.5">
          <Toggle
            checked={blockDuplicates}
            onChange={onToggleBlockDuplicates}
            icon={<ShieldCheck className="h-4 w-4 text-brand" />}
            label="Bloquear repetidos hoy"
            description={
              blockDuplicates
                ? 'Evita contar dos veces la misma etiqueta en el día.'
                : 'Permite contar códigos repetidos (solo muestra aviso).'
            }
          />
          {gmailBridgeEnabled ? (
            <Toggle
              checked={autoPipelineEnabled}
              onChange={onToggleAutoPipeline}
              icon={<Sparkles className="h-4 w-4 text-brand" />}
              label="Auto-cruzar al pistolear"
              description={
                autoPipelineEnabled
                  ? 'Descarga manifiestos, facturas y precarga guías en segundo plano.'
                  : 'Solo descarga manifiestos y facturas cuando lo pidas manualmente.'
              }
            />
          ) : null}
        </Card>

        {dailySummary.length > 0 ? (
          <Card className="overflow-hidden">
            <DailySummaryList
              dailySummary={dailySummary}
              dateFilter={dateFilter}
              today={today}
              summaryExpanded={summaryExpanded}
              canDeleteBatch={canDeleteBatch}
              variant="desktop"
              onToggleExpanded={onToggleSummaryExpanded}
              onSelectDate={onSelectDate}
              onRemoveDayBatch={onRemoveDayBatch}
            />
          </Card>
        ) : null}
      </div>
    </div>
  );
}
