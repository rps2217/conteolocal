import { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Keypad } from './ui/Keypad';

export function AdminPinModal({
  open,
  expectedPin,
  title = 'PIN de administrador',
  subtitle = 'Ingresa el PIN para acceder a opciones protegidas.',
  onClose,
  onSuccess,
}: {
  open: boolean;
  expectedPin: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const targetLen = Math.max(4, expectedPin.length || 4);

  useEffect(() => {
    if (!open) return;
    setPin('');
    setError(false);
  }, [open]);

  const submitPin = (candidate: string) => {
    if (candidate === expectedPin) {
      onSuccess();
      onClose();
    } else {
      setError(true);
      window.setTimeout(() => {
        setPin('');
        setError(false);
      }, 550);
    }
  };

  const append = (digit: string) => {
    if (pin.length >= targetLen) return;
    setError(false);
    const next = `${pin}${digit}`;
    setPin(next);
    if (next.length === targetLen) {
      submitPin(next);
    }
  };

  const backspace = () => {
    setError(false);
    setPin((prev) => prev.slice(0, -1));
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) append(event.key);
      if (event.key === 'Backspace') backspace();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={<LockKeyhole className="h-5 w-5" />}
      size="sm"
      footer={
        <Button variant="secondary" block onClick={onClose}>
          Cancelar
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex justify-center gap-3 py-2">
          {Array.from({ length: targetLen }).map((_, index) => (
            <span
              key={index}
              className={`h-4 w-4 rounded-full border-2 transition ${
                error
                  ? 'border-danger bg-danger-soft'
                  : index < pin.length
                    ? 'border-brand bg-brand'
                    : 'border-line bg-surface-2'
              }`}
            />
          ))}
        </div>

        {error ? (
          <p className="text-center text-xs font-semibold text-danger lg:text-sm" role="alert">
            PIN incorrecto. Inténtalo de nuevo.
          </p>
        ) : (
          <p className="text-center text-xs text-muted lg:text-sm">
            Ingresa los {targetLen} dígitos configurados.
          </p>
        )}

        <Keypad
          onDigit={append}
          onBackspace={backspace}
          onClear={() => {
            setPin('');
            setError(false);
          }}
        />
      </div>
    </Modal>
  );
}
