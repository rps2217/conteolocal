import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Barcode,
  Calendar,
  Camera,
  Download,
  FlaskConical,
  Keyboard,
  PackageCheck,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { SearchInput } from '../ui/SearchInput';
import { StatCard } from '../ui/StatCard';
import { useConfirm } from '../ui/Confirm';
import { InlineScanner, type ScannerFlashSignal } from '../InlineScanner';
import { useApp, store } from '../../store/appStore';
import { normalizeCode } from '../../lib/barcode';
import { cn } from '../../lib/cn';
import { feedback } from '../../lib/feedback';
import { downloadFile, formatNumber } from '../../lib/format';
import {
  formatPackageDayHeading,
  packageReportCsv,
  packageReportFilename,
  todayDateLabel,
} from '../../lib/packages';
import { toast } from '../../lib/toast';
import type { PackageScan } from '../../types';

type InputSource = 'camera' | 'pda';

export function PackagesScreen() {
  const state = useApp();
  const confirm = useConfirm();
  const { config } = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

  const [inputSource, setInputSource] = useState<InputSource>(() =>
    isTouchDevice ? 'camera' : 'pda',
  );
  const [manualOpen, setManualOpen] = useState(() => !isTouchDevice);
  const [keyboardEnabled, setKeyboardEnabled] = useState(() => !isTouchDevice);
  const [codeInput, setCodeInput] = useState('');
  const [scannerPaused, setScannerPaused] = useState(false);
  const [flash, setFlash] = useState<ScannerFlashSignal | null>(null);
  const [dateFilter, setDateFilter] = useState<string>(todayDateLabel);
  const [query, setQuery] = useState('');
  const demoSeqRef = useRef(0);

  const today = todayDateLabel();

  const livePackages = useMemo(
    () => state.packages.filter((item) => !item.deletedAt),
    [state.packages],
  );

  const availableDates = useMemo(() => {
    const dates = new Set<string>([today]);
    for (const item of livePackages) {
      if (item.dateLabel) dates.add(item.dateLabel);
    }
    return [...dates].sort((a, b) => b.localeCompare(a));
  }, [livePackages, today]);

  const orderedByDay = useMemo(() => {
    const countsByDay = new Map<string, number>();
    const seenByDay = new Map<string, Set<string>>();
    const enriched = new Map<string, { indexInDay: number; duplicateInDay: boolean }>();
    const sortedAsc = [...livePackages].sort((a, b) => a.createdAt - b.createdAt);
    for (const item of sortedAsc) {
      const nextIndex = (countsByDay.get(item.dateLabel) ?? 0) + 1;
      countsByDay.set(item.dateLabel, nextIndex);
      let seen = seenByDay.get(item.dateLabel);
      if (!seen) {
        seen = new Set<string>();
        seenByDay.set(item.dateLabel, seen);
      }
      const duplicateInDay = seen.has(item.barcode);
      seen.add(item.barcode);
      enriched.set(item.id, { indexInDay: nextIndex, duplicateInDay });
    }
    return enriched;
  }, [livePackages]);

  const todayCount = useMemo(
    () => livePackages.filter((item) => item.dateLabel === today).length,
    [livePackages, today],
  );

  const todayBarcodes = useMemo(() => {
    const set = new Set<string>();
    for (const item of livePackages) {
      if (item.dateLabel === today) set.add(item.barcode);
    }
    return set;
  }, [livePackages, today]);

  const filteredPackages = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...livePackages]
      .filter((item) => {
        if (dateFilter !== 'all' && item.dateLabel !== dateFilter) return false;
        if (!needle) return true;
        return (
          item.barcode.toLowerCase().includes(needle) ||
          item.dayLabel.toLowerCase().includes(needle) ||
          item.dateLabel.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [livePackages, dateFilter, query]);

  const lastScanned = useMemo(() => {
    if (filteredPackages.length > 0) return filteredPackages[0];
    return null;
  }, [filteredPackages]);

  const focusInput = useCallback(
    (forceShow = false) => {
      if (inputSource === 'camera' && !manualOpen && !forceShow) return;
      window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 60);
    },
    [inputSource, manualOpen],
  );

  useEffect(() => {
    if (inputSource === 'camera') return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [inputSource]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const handleScan = useCallback(
    async (raw: string) => {
      const code = normalizeCode(raw);
      if (!code) return;
      const isDuplicate = todayBarcodes.has(code);
      const created = await store.addPackageScan(code);
      if (!created) return;

      const nextCount = todayCount + 1;
      const kind = isDuplicate ? 'warn' : 'ok';
      setFlash({
        key: Date.now(),
        kind,
        title: isDuplicate
          ? `Repetido hoy · ${code} (#${formatNumber(nextCount)})`
          : `Bulto #${formatNumber(nextCount)} · ${code}`,
      });
      feedback(kind, { sound: config.sound, vibrate: config.vibrate });
      if (dateFilter !== 'all' && dateFilter !== today) {
        setDateFilter(today);
      }
      focusInput();
    },
    [config.sound, config.vibrate, dateFilter, focusInput, today, todayBarcodes, todayCount],
  );

  const submitInput = () => {
    const value = codeInput;
    setCodeInput('');
    if (value.trim()) void handleScan(value);
    else focusInput(true);
  };

  const toggleManualKeyboard = () => {
    if (inputSource === 'camera') {
      const next = !manualOpen;
      setManualOpen(next);
      setKeyboardEnabled(next);
      if (next) {
        window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
      }
    } else {
      setKeyboardEnabled((prev) => !prev);
      focusInput(true);
    }
  };

  const removeScan = async (item: PackageScan, skipConfirm = false) => {
    if (!skipConfirm) {
      const ok = await confirm({
        title: 'Anular lectura de bulto',
        message: (
          <span>
            Se quitará la lectura <strong className="font-mono">{item.barcode}</strong> de las{' '}
            <strong>{item.timeLabel}</strong> ({item.dayLabel} {item.dateLabel}).
          </span>
        ),
        confirmLabel: 'Anular lectura',
        variant: 'danger',
      });
      if (!ok) return;
    }
    await store.deletePackageScan(item.id);
    toast.info('Lectura anulada', `${item.barcode} · ${item.timeLabel}`);
    focusInput();
  };

  const exportCsv = () => {
    const rows =
      dateFilter === 'all'
        ? livePackages
        : livePackages.filter((item) => item.dateLabel === dateFilter);
    if (rows.length === 0) {
      toast.warning('Sin lecturas para exportar', 'Escanea al menos un bulto primero.');
      return;
    }
    downloadFile(
      packageReportFilename(dateFilter),
      packageReportCsv(rows),
      'text/csv;charset=utf-8',
    );
  };

  const activeTotalLabel =
    dateFilter === 'all'
      ? 'Total histórico'
      : dateFilter === today
        ? 'Bultos hoy'
        : `Bultos · ${dateFilter}`;

  const simulateDemoScan = () => {
    demoSeqRef.current += 1;
    const n = demoSeqRef.current;
    // Cada cuarta lectura repite un código del lote para probar el aviso de repetido
    const code =
      n % 4 === 0 ? 'STX77420918402' : `STX774209${String(18500 + n).padStart(5, '0')}`;
    void handleScan(code);
  };

  return (
    <AppShell
      route={{ name: 'packages' }}
      title="Bultos cerrados"
      subtitle="Recepción continua de etiquetas de logística"
      actions={
        <div className="flex items-center gap-2">
          {config.demo ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={simulateDemoScan}
              className="whitespace-nowrap shrink-0"
              icon={<FlaskConical className="h-4 w-4 text-info" />}
            >
              <span className="hidden sm:inline">Simular pistoleo</span>
              <span className="sm:hidden">Simular</span>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            onClick={exportCsv}
            disabled={filteredPackages.length === 0}
            className="whitespace-nowrap shrink-0"
            icon={<Download className="h-4 w-4" />}
          >
            <span className="hidden sm:inline">Exportar CSV</span>
            <span className="sm:hidden">CSV</span>
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,440px)_1fr] lg:items-start lg:gap-6">
        {/* Columna de escaneo continuo */}
        <div className="space-y-2.5 lg:sticky lg:top-24 lg:space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  setInputSource('camera');
                  setManualOpen(false);
                  setKeyboardEnabled(false);
                }}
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
                onClick={() => {
                  setInputSource('pda');
                  setManualOpen(true);
                  setKeyboardEnabled(false);
                  window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
                }}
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
              onClick={toggleManualKeyboard}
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
              onScan={(code) => void handleScan(code)}
              initialFacing={config.cameraFacing}
              paused={scannerPaused}
              onPausedChange={setScannerPaused}
              flashSignal={flash}
            />
          ) : null}

          {inputSource === 'pda' || manualOpen ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitInput();
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Barcode className="pointer-events-none absolute left-3 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-brand" />
                <input
                  ref={inputRef}
                  value={codeInput}
                  onChange={(event) => setCodeInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === 'Tab') {
                      event.preventDefault();
                      submitInput();
                    }
                  }}
                  placeholder={
                    keyboardEnabled
                      ? 'Escribe o escanea etiqueta del bulto…'
                      : 'Listo para pistola láser (continuo)…'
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
                    onClick={() => {
                      setCodeInput('');
                      focusInput(true);
                    }}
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

          {/* Resumen rápido de último pistoleo */}
          {lastScanned ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-brand/30 bg-surface px-3.5 py-2.5 shadow-2xs">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Último bulto leído
                </p>
                <p className="mt-0.5 truncate font-mono text-base font-bold text-ink">
                  {lastScanned.barcode}
                </p>
                <p className="truncate text-xs text-muted">
                  {lastScanned.dayLabel} · {lastScanned.dateLabel} · {lastScanned.timeLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void removeScan(lastScanned, true)}
                aria-label="Deshacer último bulto"
                title="Anular última lectura"
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Deshacer
              </button>
            </div>
          ) : null}
        </div>

        {/* Columna de resumen y listado por día */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <StatCard
              compact
              label={activeTotalLabel}
              value={formatNumber(filteredPackages.length)}
              hint={
                dateFilter === today
                  ? `${today} · ${livePackages.length} total histórico`
                  : dateFilter === 'all'
                    ? `${availableDates.length} día${availableDates.length === 1 ? '' : 's'} con registros`
                    : `${formatNumber(todayCount)} bulto${todayCount === 1 ? '' : 's'} hoy`
              }
              icon={<PackageCheck className="h-4 w-4" />}
              tone="brand"
            />
            <StatCard
              compact
              label="Última lectura"
              value={lastScanned ? lastScanned.timeLabel : '—'}
              hint={lastScanned ? lastScanned.barcode : 'Listo para pistoleo continuo'}
              icon={<Calendar className="h-4 w-4" />}
              tone="neutral"
            />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 sm:w-64">
              <select
                value={dateFilter}
                onChange={(event) => setDateFilter(event.target.value)}
                aria-label="Filtrar por día"
                className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none transition focus:border-brand dark:border-[#50505d]"
              >
                {availableDates.map((date) => (
                  <option key={date} value={date}>
                    {formatPackageDayHeading(date)}
                  </option>
                ))}
                <option value="all">Todos los días ({formatNumber(livePackages.length)})</option>
              </select>
            </div>
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Buscar código de bulto…"
              className="flex-1"
            />
          </div>

          {filteredPackages.length === 0 ? (
            <EmptyState
              icon={<PackageCheck className="h-7 w-7" />}
              title={query ? 'Sin bultos con ese código' : 'Listo para pistolear bultos'}
              message={
                query
                  ? 'Prueba con otro número de etiqueta o cambia el filtro de fecha.'
                  : 'Escanea cada bulto cerrado de forma continua. Cada lectura guarda fecha, día, hora y código en la hoja CONTEO_BULTOS.'
              }
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-muted">
                <span className="font-semibold uppercase tracking-wide">
                  Lecturas ({formatNumber(filteredPackages.length)})
                </span>
                <span>Más reciente primero</span>
              </div>
              <div className="divide-y divide-line">
                {filteredPackages.map((item) => {
                  const meta = orderedByDay.get(item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-surface-2/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="tabular text-xs font-bold text-brand-strong dark:text-brand">
                            #{meta?.indexInDay ?? 1}
                          </span>
                          <span className="truncate font-mono text-sm font-bold text-ink sm:text-base">
                            {item.barcode}
                          </span>
                          {meta?.duplicateInDay ? (
                            <span className="text-xs font-semibold text-warning">
                              · Repetido
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {item.dayLabel} · {item.dateLabel} · {item.timeLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeScan(item)}
                        aria-label={`Anular bulto ${item.barcode}`}
                        title="Anular lectura"
                        className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      </div>
    </AppShell>
  );
}
