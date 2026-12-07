import { cn } from '../../lib/cn';

export function Logo({
  size = 40,
  className,
  withWordmark = false,
}: {
  size?: number;
  className?: string;
  withWordmark?: boolean;
}) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="cp-logo" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
            <stop stopColor="#14b8a6" />
            <stop offset="0.55" stopColor="#0d9488" />
            <stop offset="1" stopColor="#0f766e" />
          </linearGradient>
        </defs>
        <rect width="48" height="48" rx="14" fill="url(#cp-logo)" />
        <rect x="11" y="12" width="2.6" height="19" rx="1.3" fill="white" fillOpacity="0.92" />
        <rect x="16" y="12" width="1.7" height="19" rx="0.85" fill="white" fillOpacity="0.72" />
        <rect x="20.2" y="12" width="3.4" height="19" rx="1.7" fill="white" fillOpacity="0.92" />
        <rect x="26" y="12" width="1.7" height="19" rx="0.85" fill="white" fillOpacity="0.72" />
        <rect x="30.2" y="12" width="2.6" height="19" rx="1.3" fill="white" fillOpacity="0.92" />
        <rect x="35.2" y="12" width="1.7" height="19" rx="0.85" fill="white" fillOpacity="0.72" />
        <circle cx="34" cy="34" r="8.5" fill="white" />
        <path
          d="M30.2 34.1L32.8 36.7L38 31.4"
          stroke="#0f766e"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {withWordmark ? (
        <span className="text-[17px] font-bold tracking-tight text-ink">
          Conteo<span className="text-brand">Pro</span>
        </span>
      ) : null}
    </div>
  );
}
