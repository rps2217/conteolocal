import { useEffect, useId, useRef, useState } from 'react';
import type { Html5Qrcode as Html5QrcodeInstance } from 'html5-qrcode';
import { CameraOff, Pause, Play, RefreshCw, SwitchCamera } from 'lucide-react';
import { Button } from './ui/Button';
import { normalizeCode } from '../lib/barcode';

export function InlineScanner({
  enabled,
  onScan,
  initialFacing = 'environment',
  paused: pausedProp,
  onPausedChange,
}: {
  enabled: boolean;
  onScan: (code: string) => void;
  initialFacing?: 'environment' | 'user';
  paused?: boolean;
  onPausedChange?: (paused: boolean) => void;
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
      setStatus(paused ? 'paused' : 'starting');
      return;
    }

    let cancelled = false;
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
        await new Promise((resolve) => window.setTimeout(resolve, 80));
        if (cancelled) return;
        const element = document.getElementById(regionId);
        if (!element) throw new Error('No se encontró el visor de cámara.');
        const instance = new module.Html5Qrcode(regionId, { verbose: false });
        instanceRef.current = instance;
        await instance.start(
          { facingMode: facing },
          {
            fps: 12,
            qrbox: (width, height) => ({
              width: Math.max(160, Math.min(width * 0.86, 360)),
              height: Math.max(100, Math.min(height * 0.42, 190)),
            }),
            aspectRatio: 1.65,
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
          await instance.stop().catch(() => undefined);
          instance.clear();
          return;
        }
        runningRef.current = true;
        setStatus('running');
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : String(caught));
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
  }, [enabled, paused, pageVisible, facing, regionId]);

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
        // Wake Lock es opcional: la cámara y el conteo siguen funcionando.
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

  if (!enabled) return null;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/20 bg-slate-950 sm:hidden">
      <div id={regionId} className="h-[300px] w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="relative h-[42%] w-[84%] overflow-hidden rounded-xl border-2 border-brand/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.28)]">
          <div className="scanline absolute inset-x-0 top-0 h-0.5 bg-brand shadow-[0_0_12px_2px_rgba(45,212,191,0.9)]" />
          <span className="absolute -left-px -top-px h-5 w-5 rounded-tl-lg border-l-2 border-t-2 border-brand" />
          <span className="absolute -right-px -top-px h-5 w-5 rounded-tr-lg border-r-2 border-t-2 border-brand" />
          <span className="absolute -bottom-px -left-px h-5 w-5 rounded-bl-lg border-b-2 border-l-2 border-brand" />
          <span className="absolute -bottom-px -right-px h-5 w-5 rounded-br-lg border-b-2 border-r-2 border-brand" />
        </div>
      </div>
      {status !== 'running' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/75 px-5 text-center text-white">
           {status === 'starting' ? <RefreshCw className="h-7 w-7 animate-spin text-brand" /> : null}
          {status === 'paused' ? <Pause className="h-7 w-7 text-amber-300" /> : null}
          {status === 'error' ? <CameraOff className="h-7 w-7 text-amber-300" /> : null}
          <p className="max-w-xs text-[11px] leading-relaxed text-slate-200">
            {status === 'starting' ? 'Activando cámara…' : status === 'paused' ? 'Cámara pausada' : error}
          </p>
        </div>
      ) : null}
      <div className="absolute inset-x-3 bottom-3 flex items-center justify-between">
           <span className="rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
           {status === 'running'
             ? wakeLockActive
               ? 'Cámara activa · pantalla activa'
               : 'Cámara activa · apunta al código'
             : 'Visor de cámara'}
           </span>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setFacing((value) => (value === 'environment' ? 'user' : 'environment'))}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur"
            aria-label="Cambiar cámara"
          >
            <SwitchCamera className="h-4 w-4" />
          </button>
          <Button
            size="sm"
            variant="secondary"
            className="h-9 rounded-full px-3"
             onClick={() => updatePaused(!paused)}
            icon={paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          >
            {paused ? 'Activar' : 'Pausar'}
          </Button>
        </div>
      </div>
    </div>
  );
}
