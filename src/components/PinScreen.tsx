import { useEffect, useState } from 'react';
import { Delete, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Logo } from './ui/Logo';

const ACCESS_PIN = '2410';

export function PinScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  const press = (digit: string) => {
    if (pin.length >= ACCESS_PIN.length) return;
    setError(false);
    const next = `${pin}${digit}`;
    setPin(next);
    if (next.length === ACCESS_PIN.length) {
      if (next === ACCESS_PIN) {
        onUnlock();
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
    <main className="pin-screen min-h-[100dvh] overflow-y-auto px-3 py-3 text-[#17231f] sm:flex sm:items-center sm:justify-center sm:px-4 sm:py-6">
      <section className="mx-auto flex min-h-[calc(100dvh-1.5rem)] w-full max-w-[480px] flex-col rounded-[2rem] border border-[#d5dacd] bg-[#fffefa] px-4 py-6 shadow-[0_24px_60px_-30px_rgb(24_39_28/0.4)] sm:min-h-0 sm:rounded-[2.5rem] sm:px-12 sm:py-14">
        <div className="flex flex-1 flex-col items-center">
          <Logo size={36} withWordmark />
          <p className="mt-5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#6b8174] sm:mt-8 sm:text-[11px]">
            Inventario simple y seguro
          </p>
          <div className="mt-5 flex h-24 w-24 items-center justify-center rounded-[1.75rem] border border-[#a9d7c2] bg-[#e5f2eb] text-[#176b52] sm:mt-0 sm:h-32 sm:w-32 sm:rounded-[2rem]">
            <LockKeyhole className="h-10 w-10 stroke-[1.8] sm:h-14 sm:w-14" />
          </div>

          <h1 className="mt-6 text-center text-[25px] font-extrabold tracking-[-0.04em] sm:mt-10 sm:text-[29px]">
            Bienvenido a tu conteo
          </h1>
          <p className="mt-2 max-w-[360px] text-center text-[14px] leading-snug text-[#3f4c45] sm:mt-3 sm:text-[18px]">
            Ingresa tu PIN de 4 dígitos para comenzar a trabajar.
          </p>

          <div
            className="mt-7 flex gap-4 sm:mt-12 sm:gap-6"
            role="status"
            aria-live="polite"
            aria-label={`${pin.length} de 4 dígitos ingresados`}
          >
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                className={`h-6 w-6 rounded-full border-2 transition sm:h-8 sm:w-8 ${
                  error
                    ? 'border-[#bd554d] bg-[#f8dfdc]'
                    : index < pin.length
                      ? 'border-[#176b52] bg-[#176b52]'
                      : 'border-[#b8c4b3] bg-[#eef2e9]'
                }`}
              />
            ))}
          </div>

          {error ? (
            <p className="mt-3 text-center text-xs font-semibold text-[#bd554d]" role="alert">
              PIN incorrecto. Inténtalo nuevamente.
            </p>
          ) : null}

          <div className="mt-8 grid w-full max-w-[330px] grid-cols-3 gap-3 sm:mt-16 sm:max-w-[390px] sm:gap-5">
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
              <Delete className="h-8 w-8" />
            </button>
          </div>
        </div>

        <div className="mt-8 flex items-center justify-center gap-2 text-center text-[11px] leading-snug text-[#65756a] sm:mt-12 sm:gap-3 sm:text-[15px]">
          <ShieldCheck className="h-5 w-5 shrink-0 text-[#176b52] sm:h-6 sm:w-6" />
          <span>Acceso local exclusivo para personal autorizado</span>
        </div>
      </section>
    </main>
  );
}
