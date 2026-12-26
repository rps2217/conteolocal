import { useId } from 'react';
import { cn } from '../../lib/cn';
import { APP_BUILD_STAMP } from '../../lib/version';

export function Logo({
  size = 40,
  className,
  withWordmark = false,
}: {
  size?: number;
  className?: string;
  withWordmark?: boolean;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const bgId = `cp-bg-${uid}`;
  const badgeId = `cp-badge-${uid}`;
  const maskId = `cp-mask-${uid}`;

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0 drop-shadow-xs"
      >
        <defs>
          <linearGradient id={bgId} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2c2c34" />
            <stop offset="0.55" stopColor="#1a1a20" />
            <stop offset="1" stopColor="#0e0e12" />
          </linearGradient>
          <linearGradient id={badgeId} x1="28" y1="27" x2="39" y2="40" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ffffff" />
            <stop offset="1" stopColor="#dcdce4" />
          </linearGradient>
          <mask id={maskId}>
            <rect width="48" height="48" fill="#ffffff" />
            <circle cx="33.8" cy="33.8" r="9.2" fill="#000000" />
          </mask>
        </defs>

        <rect width="48" height="48" rx="14" fill={`url(#${bgId})`} stroke="#454552" strokeWidth="1" />

        <g mask={`url(#${maskId})`}>
          {/* Esquineros tipo visor de escaneo */}
          <path
            d="M10.5 16.5 V12.4 C10.5 11.1 11.5 10.2 12.8 10.2 H16.8"
            stroke="#ffffff"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M31.2 10.2 H35.2 C36.5 10.2 37.5 11.1 37.5 12.4 V16.5"
            stroke="#ffffff"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.5 31.5 V35.6 C10.5 36.9 11.5 37.8 12.8 37.8 H16.8"
            stroke="#ffffff"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Código de barras limpio */}
          <rect x="15.4" y="16" width="1.6" height="15.8" rx="0.4" fill="#ffffff" />
          <rect x="18.1" y="16" width="1.0" height="15.8" rx="0.3" fill="#ffffff" />
          <rect x="20.3" y="16" width="2.5" height="15.8" rx="0.4" fill="#ffffff" />
          <rect x="23.9" y="16" width="1.1" height="15.8" rx="0.3" fill="#ffffff" />
          <rect x="26.1" y="16" width="1.6" height="15.8" rx="0.4" fill="#ffffff" />
          <rect x="28.8" y="16" width="2.4" height="15.8" rx="0.4" fill="#ffffff" />
          <rect x="32.2" y="16" width="1.0" height="15.8" rx="0.3" fill="#ffffff" />
        </g>

        {/* Sello de verificación en escala de grises con máximo contraste */}
        <circle cx="33.8" cy="33.8" r="7.4" fill={`url(#${badgeId})`} />
        <path
          d="M30.4 33.9 L32.7 36.2 L37.3 31.5"
          stroke="#121216"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {withWordmark ? (
        <div className="flex items-baseline gap-1.5">
          <span className="text-[17px] font-bold tracking-tight text-ink">
            Conteo<span className="text-brand">Pro</span>
          </span>
          <span
            className="font-mono text-[10px] font-semibold tabular-nums text-muted"
            title={`Versión: ${APP_BUILD_STAMP}`}
          >
            {APP_BUILD_STAMP}
          </span>
        </div>
      ) : null}
    </div>
  );
}
