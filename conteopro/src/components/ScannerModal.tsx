import { useEffect, useId, useRef, useState } from 'react';
import type { Html5Qrcode as Html5QrcodeInstance } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RefreshCw,
  ScanLine,
  SwitchCamera,
  X,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { normalizeCode } from '../lib/barcode';
import { cn } from '../lib/cn';

export function ScannerModal({
  open,
  onClose,
  onScan,
  continuous = true,
  initialFacing = 'environment',
}: {
  open: boolean;
  onClose: () => void;
  onScan: (code: string) => void;
  continuous?: boolean;
  initialFacing?: 'environment' | 'user';
}) {
  const reactId = useId();
  const regionId = `conteo-scanner-${reactId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const instanceRef = useRef<Html5QrcodeInstance | null>(null);
  const runningRef = useRef(false);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [facing, setFacing] = useState<'environment' | 'user'>(initialFacing);
  const [status, setStatus] = useState<'idle' | 'starting' | 'running' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manual, setManual] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setTorchOn(false);
    setTorchAvailable(false);
    setError(null);
    setStatus('starting');
    let cancelled = false;

    const start = async () => {
      try {
        if (!window.isSecureContext) {
          throw new Error('La cámara requiere HTTPS. Abre la app desde una dirección segura.');
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Este navegador no permite acceder a la cámara. Usa Chrome o Safari actualizado.');
        }
        const module = await import('html5-qrcode');
        if (cancelled) return;
        // El contenedor debe existir antes de inicializar la cámara.
        await new Promise((resolve) => window.setTimeout(resolve, 60));
        if (cancelled) return;
        const element = document.getElementById(regionId);
        if (!element) throw new Error('No se encontró el contenedor de la cámara.');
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
              width: Math.max(180, Math.min(width * 0.84, 360)),
              height: Math.max(110, Math.min(height * 0.45, 220)),
            }),
            aspectRatio: 1.6,
            disableFlip: false,
          },
          (decoded) => {
            const code = normalizeCode(decoded);
            if (!code) return;
            const now = Date.now();
            if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1_400) {
              return;
            }
            lastScanRef.current = { code, at: now };
            onScanRef.current(code);
            if (!continuous) onCloseRef.current();
          },
          () => {
            /* Los fallos de lectura por frame son normales. */
          },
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
            ? 'No diste permiso para usar la cámara. Habilítala en tu navegador o usa el lector de la PDA.'
            : /https|secure/i.test(message)
              ? 'La cámara requiere HTTPS. Abre la app desde una dirección segura o usa la pistola lectora.'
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
      setStatus('idle');
      if (!instance) return;
      if (runningRef.current) {
        runningRef.current = false;
        void instance
          .stop()
          .catch(() => undefined)
          .then(() => {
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
  }, [open, facing, regionId, continuous, retryKey]);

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

  const submitManual = () => {
    const code = normalizeCode(manualCode);
    if (!code) return;
    onScan(code);
    setManualCode('');
    if (!continuous) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Escanear código"
      subtitle="Apunta la cámara al código de barras o usa el lector de la PDA."
      icon={<ScanLine className="h-5 w-5" />}
      size="md"
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setManual((value) => !value)}
            icon={<Keyboard className="h-4 w-4" />}
          >
            {manual ? 'Ocultar teclado' : 'Ingresar código'}
          </Button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Listo
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {manual ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitManual();
            }}
            className="flex gap-2"
          >
            <input
              value={manualCode}
              onChange={(event) => setManualCode(event.target.value)}
              placeholder="Escribe o pega el código y presiona Enter"
              autoFocus
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              className="h-11 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20"
            />
            <Button type="submit" disabled={!manualCode.trim()} icon={<ScanLine className="h-4 w-4" />}>
              Usar
            </Button>
          </form>
        ) : null}

        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line bg-slate-950">
          <div id={regionId} className="h-full w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="relative h-[42%] w-[82%] overflow-hidden rounded-xl border-2 border-teal-300/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.26)]">
              <div className="scanline absolute inset-x-0 top-0 h-0.5 bg-teal-300/90 shadow-[0_0_12px_2px_rgba(45,212,191,0.8)]" />
              <span className="absolute -left-px -top-px h-4 w-4 rounded-tl-lg border-l-2 border-t-2 border-teal-200" />
              <span className="absolute -right-px -top-px h-4 w-4 rounded-tr-lg border-r-2 border-t-2 border-teal-200" />
              <span className="absolute -bottom-px -left-px h-4 w-4 rounded-bl-lg border-b-2 border-l-2 border-teal-200" />
              <span className="absolute -bottom-px -right-px h-4 w-4 rounded-br-lg border-b-2 border-r-2 border-teal-200" />
            </div>
          </div>

          {status !== 'running' ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/80 px-6 text-center text-white">
              {status === 'error' ? (
                <>
                  <CameraOff className="h-8 w-8 text-amber-300" />
                  <p className="text-xs leading-relaxed text-slate-300">{error}</p>
                  <p className="text-[11px] text-slate-400">
                    Usa el lector de la PDA o ingresa el código manualmente.
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setError(null);
                      setStatus('starting');
                      setRetryKey((value) => value + 1);
                    }}
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                  >
                    Reintentar cámara
                  </Button>
                </>
              ) : (
                <>
                  <RefreshCw className="h-7 w-7 animate-spin text-teal-300" />
                  <p className="text-xs text-slate-300">Iniciando cámara…</p>
                </>
              )}
            </div>
          ) : null}

          <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFacing((value) => (value === 'environment' ? 'user' : 'environment'))}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-950/60 text-white backdrop-blur-sm transition hover:bg-slate-950/80"
                aria-label="Cambiar cámara"
                title="Cambiar cámara"
              >
                <SwitchCamera className="h-4 w-4" />
              </button>
              {torchAvailable ? (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition',
                    torchOn
                      ? 'bg-amber-300 text-slate-950'
                      : 'bg-slate-950/60 text-white hover:bg-slate-950/80',
                  )}
                  aria-label="Linterna"
                  title="Linterna"
                >
                  {torchOn ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}
                </button>
              ) : null}
            </div>
            <span className="rounded-full bg-slate-950/60 px-2.5 py-1 text-[10px] font-semibold text-teal-200 backdrop-blur-sm">
              Escaneo continuo
            </span>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-info/20 bg-info-soft px-3 py-2.5 text-[11px] text-info">
          <Camera className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Si la cámara no enfoca, acerca el código, evita reflejos y mantén el equipo firme.
            La linterna ayuda en bodegas con poca luz.
          </span>
        </div>

        {error && status === 'running' ? (
          <p className="flex items-center gap-1.5 text-[11px] text-warning">
            <AlertTriangle className="h-3.5 w-3.5" /> {error}
          </p>
        ) : null}

        <button
          type="button"
          onClick={onClose}
          className="mx-auto flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-ink"
        >
          <X className="h-3 w-3" /> Cerrar escáner
        </button>
      </div>
    </Modal>
  );
}
