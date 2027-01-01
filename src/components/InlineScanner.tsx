import { useEffect, useId, useRef, useState } from 'react';
import type { Html5Qrcode as Html5QrcodeInstance } from 'html5-qrcode';
import {
  CameraOff,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  Pause,
  Play,
  RefreshCw,
  SwitchCamera,
  TriangleAlert,
} from 'lucide-react';
import { normalizeCode } from '../lib/barcode';
import { cn } from '../lib/cn';

import type { FeedbackKind } from '../lib/feedback';

export interface ScannerFlashSignal {
  key: number;
  kind: FeedbackKind;
  title: string;
}

export function InlineScanner({
  enabled,
  onScan,
  initialFacing = 'environment',
  paused: pausedProp,
  onPausedChange,
  flashSignal,
}: {
  enabled: boolean;
  onScan: (code: string) => void;
  initialFacing?: 'environment' | 'user';
  paused?: boolean;
  onPausedChange?: (paused: boolean) => void;
  flashSignal?: ScannerFlashSignal | null;
}) {
  const reactId = useId();
  const regionId = `conteopro-inline-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const instanceRef = useRef<Html5QrcodeInstance | null>(null);
  const runningRef = useRef(false);
  const lastScanRef = useRef({ code: '', at: 0 });
  const [facing, setFacing] = useState(initialFacing);
  const [pausedInternal, setPausedInternal] = useState(false);
  const paused = pausedProp ?? pausedInternal;
  const updatePaused = (value: boolean) => {
    setPausedInternal(value);
    onPausedChange?.(value);
  };
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible',
  );
  const [status, setStatus] = useState<'starting' | 'running' | 'paused' | 'error'>('starting');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!enabled || paused || !pageVisible) {
      setTorchOn(false);
      setTorchAvailable(false);
      setStatus(paused ? 'paused' : 'starting');
      return;
    }

    let cancelled = false;
    setTorchOn(false);
    setTorchAvailable(false);
    setStatus('starting');
    setError(null);

    const start = async () => {
      try {
        if (!window.isSecureContext) {
          throw new Error('La cámara necesita HTTPS. Abre la aplicación desde una dirección segura.');
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Este navegador no permite acceder a la cámara.');
        }
        const module = await import('html5-qrcode');
        await new Promise((resolve) => window.setTimeout(resolve, 60));
        if (cancelled) return;
        const element = document.getElementById(regionId);
        if (!element) throw new Error('No se encontró el visor de cámara.');
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = module;
        const instance = new Html5Qrcode(regionId, {
          verbose: false,
          useBarCodeDetectorIfSupported: true,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.QR_CODE,
          ],
        });
        instanceRef.current = instance;
        await instance.start(
          { facingMode: facing },
          {
            fps: 15,
            qrbox: (width, height) => ({
              width: Math.max(180, Math.min(width * 0.86, 380)),
              height: Math.max(96, Math.min(height * 0.62, 180)),
            }),
            aspectRatio: 1.7,
            disableFlip: false,
          },
          (decoded) => {
            const code = normalizeCode(decoded);
            const now = Date.now();
            if (!code || (lastScanRef.current.code === code && now - lastScanRef.current.at < 1400)) return;
            lastScanRef.current = { code, at: now };
            onScanRef.current(code);
          },
          () => undefined,
        );
        if (cancelled) {
          runningRef.current = true;
          await instance.stop().catch(() => undefined);
          instance.clear();
          runningRef.current = false;
          return;
        }
        runningRef.current = true;
        setStatus('running');
        try {
          const capabilities = instance.getRunningTrackCapabilities() as {
            torch?: boolean;
          } | null;
          setTorchAvailable(Boolean(capabilities?.torch));
        } catch {
          setTorchAvailable(false);
        }
      } catch (caught) {
        if (cancelled) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(
          /permission|notallowed|denied/i.test(message)
            ? 'No diste permiso para usar la cámara. Habilítala o usa la pistola láser.'
            : message,
        );
        setStatus('error');
      }
    };

    void start();
    return () => {
      cancelled = true;
      const instance = instanceRef.current;
      instanceRef.current = null;
      if (!instance) return;
      if (runningRef.current) {
        runningRef.current = false;
        void instance.stop().catch(() => undefined).then(() => {
          try {
            instance.clear();
          } catch {
            /* noop */
          }
        });
      } else {
        try {
          instance.clear();
        } catch {
          /* noop */
        }
      }
    };
  }, [enabled, paused, pageVisible, facing, regionId, retryKey]);

  useEffect(() => {
    if (!enabled || paused || !pageVisible || status !== 'running') {
      setWakeLockActive(false);
      return;
    }

    type WakeLockHandle = {
      released: boolean;
      release: () => Promise<void>;
      addEventListener?: (type: 'release', listener: () => void) => void;
    };
    type WakeLockNavigator = Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<WakeLockHandle>;
      };
    };

    const wakeNavigator = navigator as WakeLockNavigator;
    let cancelled = false;
    let handle: WakeLockHandle | null = null;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible' || !wakeNavigator.wakeLock) return;
      try {
        handle = await wakeNavigator.wakeLock.request('screen');
        if (cancelled) {
          await handle.release().catch(() => undefined);
          handle = null;
          return;
        }
        setWakeLockActive(true);
        handle.addEventListener?.('release', () => setWakeLockActive(false));
      } catch {
        setWakeLockActive(false);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !handle) void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      setWakeLockActive(false);
      if (handle && !handle.released) void handle.release().catch(() => undefined);
      handle = null;
    };
  }, [enabled, paused, pageVisible, status]);

  const toggleTorch = async () => {
    const instance = instanceRef.current;
    if (!instance) return;
    const next = !torchOn;
    try {
      await instance.applyVideoConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
      setTorchOn(false);
    }
  };

  if (!enabled) return null;

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border-2 bg-black transition-colors duration-200',
        flashSignal?.kind === 'match'
          ? 'border-emerald-400 shadow-[0_0_0_4px_rgba(16,185,129,0.45)]'
          : flashSignal?.kind === 'ok'
            ? 'border-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.35)]'
            : flashSignal?.kind === 'duplicate'
              ? 'border-amber-400 shadow-[0_0_0_5px_rgba(251,191,36,0.6)]'
              : flashSignal?.kind === 'over' || flashSignal?.kind === 'warn'
                ? 'border-amber-400 shadow-[0_0_0_3px_rgba(251,191,36,0.35)]'
                : flashSignal?.kind === 'error'
                  ? 'border-rose-500 shadow-[0_0_0_3px_rgba(244,63,94,0.35)]'
                  : 'border-white/15',
      )}
    >
      <div
        id={regionId}
        className="h-[212px] w-full sm:h-[236px] [&_video]:h-full [&_video]:w-full [&_video]:object-cover"
      />

      {/* Retícula con línea láser central al estilo lector de bodega */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="relative h-[62%] w-[84%] overflow-hidden rounded-xl border border-white/25 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
          <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-rose-500/95 shadow-[0_0_10px_2px_rgba(244,63,94,0.75)]" />
          <span className="absolute -left-px -top-px h-4 w-4 rounded-tl-lg border-l-2 border-t-2 border-white/85" />
          <span className="absolute -right-px -top-px h-4 w-4 rounded-tr-lg border-r-2 border-t-2 border-white/85" />
          <span className="absolute -bottom-px -left-px h-4 w-4 rounded-bl-lg border-b-2 border-l-2 border-white/85" />
          <span className="absolute -bottom-px -right-px h-4 w-4 rounded-br-lg border-b-2 border-r-2 border-white/85" />
        </div>
      </div>

      {/* Controles superiores: cámara/pausa a la izquierda, linterna a la derecha */}
      <div className="absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => updatePaused(!paused)}
            className="flex h-8 items-center gap-1 rounded-full bg-black/70 px-2.5 text-[11px] font-semibold text-white backdrop-blur transition hover:bg-black/90"
            aria-label={paused ? 'Reanudar cámara' : 'Pausar cámara'}
          >
            {paused ? <Play className="h-3.5 w-3.5 text-emerald-300" /> : <Pause className="h-3.5 w-3.5" />}
            <span>{paused ? 'Reanudar' : 'Pausar'}</span>
          </button>
          <button
            type="button"
            onClick={() => setFacing((value) => (value === 'environment' ? 'user' : 'environment'))}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur transition hover:bg-black/90"
            aria-label="Cambiar cámara"
            title="Cambiar cámara"
          >
            <SwitchCamera className="h-3.5 w-3.5" />
          </button>
        </div>

        {torchAvailable ? (
          <button
            type="button"
            onClick={() => void toggleTorch()}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-full backdrop-blur transition',
              torchOn
                ? 'bg-amber-300 text-neutral-950 shadow-sm'
                : 'bg-black/70 text-white hover:bg-black/90',
            )}
            aria-label={torchOn ? 'Apagar linterna' : 'Encender linterna'}
            title={torchOn ? 'Apagar linterna' : 'Encender linterna'}
          >
            {torchOn ? <Flashlight className="h-4 w-4" /> : <FlashlightOff className="h-4 w-4" />}
          </button>
        ) : wakeLockActive ? (
          <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur">
            Activa
          </span>
        ) : null}
      </div>

      {/* Feedback de lectura superpuesto sin provocar saltos en la pantalla */}
      {flashSignal ? (
        <div
          key={flashSignal.key}
          className={cn(
            'pointer-events-none absolute inset-x-3 bottom-2.5 flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold shadow-lg backdrop-blur-md',
            (flashSignal.kind === 'ok' || flashSignal.kind === 'match') && 'bg-emerald-600/95 text-white',
            (flashSignal.kind === 'warn' || flashSignal.kind === 'over' || flashSignal.kind === 'duplicate') &&
              'bg-amber-400 text-neutral-950',
            flashSignal.kind === 'error' && 'bg-rose-600/95 text-white',
          )}
        >
          {flashSignal.kind === 'ok' || flashSignal.kind === 'match' ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate">{flashSignal.title}</span>
        </div>
      ) : null}

      {status !== 'running' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 px-5 text-center text-white">
          {status === 'starting' ? <RefreshCw className="h-6 w-6 animate-spin text-teal-300" /> : null}
          {status === 'paused' ? <Pause className="h-6 w-6 text-amber-300" /> : null}
          {status === 'error' ? <CameraOff className="h-6 w-6 text-amber-300" /> : null}
          <p className="max-w-xs text-[11px] leading-relaxed text-neutral-200">
            {status === 'starting' ? 'Activando cámara…' : status === 'paused' ? 'Cámara en pausa' : error}
          </p>
          {status === 'paused' ? (
            <button
              type="button"
              onClick={() => updatePaused(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3 py-1.5 text-xs font-semibold text-on-brand"
            >
              <Play className="h-3.5 w-3.5" /> Activar cámara
            </button>
          ) : null}
          {status === 'error' ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStatus('starting');
                setRetryKey((value) => value + 1);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Reintentar
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
