import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/cn';

export function Toggle({
  checked,
  onChange,
  label,
  description,
  icon,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 lg:py-4">
      <div className="flex min-w-0 items-start gap-3">
        {icon ? <span className="mt-0.5 text-muted lg:[&>svg]:h-5 lg:[&>svg]:w-5">{icon}</span> : null}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink lg:text-base">{label}</p>
          {description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-muted lg:text-sm">{description}</p>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : 'Alternar'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-7 w-[50px] shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors duration-200 ease-out lg:h-8 lg:w-[58px]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
          checked
            ? 'border-brand-strong bg-brand shadow-[inset_0_1px_2px_rgb(0_0_0/0.12)] dark:border-teal-400/75 dark:bg-teal-600'
            : 'border-neutral-300 bg-neutral-200 hover:bg-neutral-300/80 dark:border-[#585866] dark:bg-[#121215] dark:hover:border-[#6e6e7e]',
          disabled && 'cursor-not-allowed opacity-50',
        )}
      >
        <span
          className={cn(
            'pointer-events-none flex h-5 w-5 items-center justify-center rounded-full shadow-md ring-1 transition-transform duration-200 ease-out lg:h-6 lg:w-6',
            checked
              ? 'translate-x-[24px] bg-white text-brand-strong ring-black/10 lg:translate-x-[28px] dark:text-teal-700'
              : 'translate-x-[2px] bg-white text-transparent ring-black/10 dark:bg-[#d4d4de] dark:ring-white/20',
          )}
        >
          <Check
            className={cn(
              'h-3 w-3 transition-opacity duration-150 lg:h-3.5 lg:w-3.5',
              checked ? 'opacity-100' : 'opacity-0',
            )}
            strokeWidth={3}
          />
        </span>
      </button>
    </div>
  );
}
