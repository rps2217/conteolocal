import { Delete } from 'lucide-react';
import { cn } from '../../lib/cn';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'back'];

export function Keypad({
  onDigit,
  onBackspace,
  onClear,
  className,
}: {
  onDigit: (value: string) => void;
  onBackspace: () => void;
  onClear?: () => void;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-3 gap-2', className)}>
      {KEYS.map((key) =>
        key === 'back' ? (
          <button
            key={key}
            type="button"
            onClick={onBackspace}
            aria-label="Borrar dígito"
            className="flex h-12 items-center justify-center rounded-xl border border-line bg-surface-2 text-muted transition active:scale-[0.98] hover:text-ink"
          >
            <Delete className="h-5 w-5" />
          </button>
        ) : (
          <button
            key={key}
            type="button"
            onClick={() => onDigit(key)}
            className="tabular h-12 rounded-xl border border-line bg-surface text-lg font-bold text-ink transition active:scale-[0.98] hover:bg-surface-2"
          >
            {key}
          </button>
        ),
      )}
      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="col-span-3 h-9 rounded-xl text-[11px] font-semibold uppercase tracking-wide text-muted transition hover:bg-surface-2 hover:text-ink"
        >
          Limpiar
        </button>
      ) : null}
    </div>
  );
}
