import { Search, X } from 'lucide-react';
import { cn } from '../../lib/cn';

export function SearchInput({
  value,
  onChange,
  placeholder = 'Buscar…',
  className,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted lg:left-3.5 lg:h-5 lg:w-5" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-9 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:h-12 lg:pl-11 lg:pr-10 lg:text-base"
        type="search"
        inputMode="search"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Limpiar búsqueda"
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink lg:h-8 lg:w-8"
        >
          <X className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        </button>
      ) : null}
    </div>
  );
}
