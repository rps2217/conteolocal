import { useEffect, useState } from 'react';
import { Delete, LockKeyhole, ShieldCheck } from 'lucide-react';

const ACCESS_PIN = '2410';
const PIN_STORAGE_KEY = 'conteopro-device-unlocked';

export function isDeviceUnlocked(): boolean {
  return typeof window !== 'undefined' && window.localStorage.getItem(PIN_STORAGE_KEY) === 'true';
}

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
        window.localStorage.setItem(PIN_STORAGE_KEY, 'true');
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
    <main className="pin-screen min-h-full bg-[#f4f5f0] px-4 py-6 text-[#17231f] sm:flex sm:items-center sm:justify-center">
      <section className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-[480px] flex-col rounded-[2.5rem] border border-[#d5dacd] bg-[#fffefa] px-6 py-10 shadow-[0_24px_60px_-30px_rgb(24_39_28/0.4)] sm:min-h-0 sm:px-12 sm:py-14">
        <div className="flex flex-1 flex-col items-center">
          <div className="flex h-32 w-32 items-center justify-center rounded-[2rem] border border-[#a9d7c2] bg-[#e5f2eb] text-[#176b52]">
            <LockKeyhole className="h-14 w-14 stroke-[1.8]" />
          </div>

          <h1 className="mt-12 text-center text-[29px] font-extrabold tracking-[-0.04em]">
            Acceso protegido a ConteoPro
          </h1>
          <p className="mt-3 max-w-[360px] text-center text-[18px] leading-snug text-[#3f4c45]">
            Ingresa tu PIN de 4 dígitos para desbloquear este dispositivo.
          </p>

          <div className="mt-12 flex gap-6" aria-label={`${pin.length} de 4 dígitos ingresados`}>
            {[0, 1, 2, 3].map((index) => (
              <span
                key={index}
                className={`h-8 w-8 rounded-full border-2 transition ${
                  error
                    ? 'border-[#bd554d] bg-[#f8dfdc]'
                    : index < pin.length
                      ? 'border-[#176b52] bg-[#176b52]'
                      : 'border-[#b8c4b3] bg-[#eef2e9]'
                }`}
              />
            ))}
          </div>

          <div className="mt-16 grid w-full max-w-[390px] grid-cols-3 gap-5">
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

        <div className="mt-12 flex items-center justify-center gap-3 text-center text-[15px] text-[#65756a]">
          <ShieldCheck className="h-6 w-6 shrink-0 text-[#176b52]" />
          <span>Acceso local exclusivo para personal autorizado</span>
        </div>
      </section>
    </main>
  );
}
