import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'warning' | 'success' | 'soft';
type Size = 'sm' | 'md' | 'lg' | 'xl' | 'icon';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-brand text-on-brand hover:bg-brand-strong active:scale-[0.99] shadow-[0_8px_20px_-12px_color-mix(in_srgb,var(--color-brand)_80%,transparent)]',
  secondary:
    'bg-surface-2 text-ink border border-line hover:bg-surface active:scale-[0.99] dark:bg-[#2f2f38] dark:border-[#525260] dark:hover:bg-[#3c3c47]',
  outline:
    'border border-line bg-transparent text-ink hover:bg-surface-2 active:scale-[0.99] dark:border-[#525260]',
  ghost: 'bg-transparent text-muted hover:bg-surface-2 hover:text-ink',
  danger: 'bg-danger text-white hover:opacity-90 active:scale-[0.99]',
  warning: 'bg-warning text-white hover:opacity-90 active:scale-[0.99]',
  success: 'bg-success text-white hover:opacity-90 active:scale-[0.99]',
  soft: 'bg-brand-soft text-brand-strong hover:bg-brand/15 dark:text-brand',
};

const SIZES: Record<Size, string> = {
  sm: 'h-9 px-3 text-[13px] gap-1.5 rounded-lg lg:h-11 lg:px-4 lg:text-[15px] lg:gap-2 lg:rounded-xl',
  md: 'h-11 px-4 text-sm gap-2 rounded-xl lg:h-12 lg:px-5 lg:text-base lg:gap-2.5',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-xl lg:h-14 lg:px-6 lg:text-[17px] lg:gap-2.5',
  xl: 'h-14 px-6 text-base gap-2.5 rounded-2xl lg:h-16 lg:px-7 lg:text-lg',
  icon: 'h-11 w-11 justify-center rounded-xl lg:h-12 lg:w-12',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    icon,
    iconRight,
    block,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  const hasDisplay = Boolean(
    className && /(?:^|\s)(?:hidden|block|flex|inline-block|grid)(?:\s|$)/.test(className),
  );
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        !hasDisplay && 'inline-flex',
        'select-none items-center justify-center font-semibold transition-[background-color,transform,opacity,box-shadow] duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        'disabled:pointer-events-none disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
      {iconRight}
    </button>
  );
});
