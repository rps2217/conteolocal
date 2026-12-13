import { useEffect, useState } from 'react';
import { Delete, LockKeyhole, ShieldCheck } from 'lucide-react';

export function PinScreen({
  adminPin,
  operatorPin,
  onUnlock,
}: {
  adminPin: string;
  operatorPin: string;
  onUnlock: (role: 'admin' | 'operator') => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const maxLen = Math.max(4, adminPin.length, operatorPin.length);

  const press = (digit: string) => {
    if (pin.length >= maxLen) return;
    setError(false);
    const next = `${pin}${digit}`;
    setPin(next);

    const matchesAdmin =
      next === adminPin && !(operatorPin.length > adminPin.length && operatorPin.startsWith(next));
    const matchesOperator =
      next === operatorPin && !(adminPin.length > operatorPin.length && adminPin.startsWith(next));

    if (matchesAdmin) {
      onUnlock('admin');
      return;
    }
    if (matchesOperator) {
      onUnlock('operator');
      return;
    }

    if (next.length === maxLen) {
      if (next === adminPin) {
        onUnlock('admin');
      } else if (next === operatorPin) {
        onUnlock('operator');
      } else {
        setError(true);
        window.setTimeout(() => {
          setPin('');
          setError(false);
        }, 650);
      }
    }
  };

  const removeLast = () => {
    setError(false);
    setPin((value) => value.slice(0, -1));
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) press(event.key);
      if (event.key === 'Backspace') removeLast();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <main className="pin-screen flex min-h-[100dvh] items-center justify-center overflow-y-auto px-3 py-3 text-[#17231f] sm:px-6 sm:py-8">
      <section className="mx-auto flex w-full max-w-[400px] flex-col justify-between rounded-[1.75rem] border border-[#d5dacd] bg-[#fffefa] px-5 py-5 shadow-[0_24px_60px_-30px_rgb(24_39_28/0.4)] sm:max-w-[440px] sm:rounded-[2.25rem] sm:px-9 sm:py-7">
        <div className="flex flex-col items-center">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#6b8174] sm:text-[11px]">
            Inventario simple y seguro
          </p>

          <div className="mt-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#a9d7c2] bg-[#e5f2eb] text-[#176b52] sm:mt-4 sm:h-16 sm:w-16">
            <LockKeyhole className="h-7 w-7 stroke-[1.8] sm:h-8 sm:w-8" />
          </div>

          <h1 className="mt-3 text-center text-[22px] font-extrabold leading-tight tracking-[-0.03em] sm:mt-4 sm:text-[26px]">
            Bienvenido a tu conteo
          </h1>
          <p className="mt-1 max-w-[300px] text-center text-xs leading-snug text-[#3f4c45] sm:text-sm">
            Ingresa tu PIN de {maxLen} dígitos para comenzar a trabajar.
          </p>

          <div
            className="mt-4 flex gap-3.5 sm:mt-5 sm:gap-4"
            role="status"
            aria-live="polite"
            aria-label={`${pin.length} de ${maxLen} dígitos ingresados`}
          >
            {Array.from({ length: maxLen }).map((_, index) => (
              <span
                key={index}
                className={`h-4.5 w-4.5 rounded-full border-2 transition sm:h-5 sm:w-5 ${
                  error
                    ? 'border-[#bd554d] bg-[#f8dfdc]'
                    : index < pin.length
                      ? 'border-[#176b52] bg-[#176b52]'
                      : 'border-[#b8c4b3] bg-[#eef2e9]'
                }`}
              />
            ))}
          </div>

          <div className="mt-2 flex min-h-[18px] items-center justify-center">
            {error ? (
              <p className="text-center text-xs font-semibold text-[#bd554d]" role="alert">
                PIN incorrecto. Inténtalo nuevamente.
              </p>
            ) : null}
          </div>

          <div className="mt-2 grid w-full max-w-[276px] grid-cols-3 gap-2 sm:mt-3 sm:max-w-[320px] sm:gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => press(digit)}
                className="pin-key"
                aria-label={`Número ${digit}`}
              >
                {digit}
              </button>
            ))}
            <span aria-hidden />
            <button type="button" onClick={() => press('0')} className="pin-key" aria-label="Número 0">
              0
            </button>
            <button
              type="button"
              onClick={removeLast}
              className="pin-key pin-key-muted"
              aria-label="Borrar último dígito"
              disabled={pin.length === 0}
            >
              <Delete className="h-6 w-6 sm:h-7 sm:w-7" />
            </button>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-center gap-2 text-center text-[11px] leading-snug text-[#65756a] sm:mt-5 sm:text-xs">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#176b52] sm:h-4.5 sm:w-4.5" />
          <span>Acceso local exclusivo para personal autorizado</span>
        </div>
      </section>
    </main>
  );
}
