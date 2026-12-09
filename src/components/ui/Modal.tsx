import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

type Size = 'sm' | 'md' | 'lg' | 'xl' | 'full';

const SIZES: Record<Size, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  full: 'sm:max-w-[min(96vw,1180px)]',
};

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: Size;
  dismissible?: boolean;
  className?: string;
  bodyClassName?: string;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  size = 'md',
  dismissible = true,
  className,
  bodyClassName,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissible) onClose();
    };
    document.addEventListener('keydown', onKey);
    const timer = window.setTimeout(() => {
      const focusable = panelRef.current?.querySelector<HTMLElement>(
        'input:not([type=hidden]), textarea, select, button:not([data-modal-close])',
      );
      focusable?.focus({ preventScroll: true });
    }, 60);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(timer);
    };
  }, [open, dismissible, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="presentation"
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-[3px]"
        onClick={() => dismissible && onClose()}
        aria-hidden
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Diálogo'}
        className={cn(
          'slide-up relative flex max-h-[92dvh] w-full flex-col overflow-hidden border border-line bg-surface shadow-[var(--shadow-lift)] dark:border-[#4b4b58] dark:ring-1 dark:ring-white/[0.06]',
          'rounded-t-3xl sm:rounded-3xl',
          SIZES[size],
          className,
        )}
      >
        {title ? (
          <div className="flex items-start gap-3 border-b border-line px-5 py-4 lg:px-6 lg:py-5">
            {icon ? (
              <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-strong dark:text-brand lg:h-11 lg:w-11">
                {icon}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold tracking-tight text-ink lg:text-lg">{title}</h2>
              {subtitle ? (
                <p className="mt-0.5 text-xs leading-relaxed text-muted lg:text-sm">{subtitle}</p>
              ) : null}
            </div>
            {dismissible ? (
              <button
                type="button"
                data-modal-close
                onClick={onClose}
                aria-label="Cerrar"
                className="-mr-1 flex h-9 w-9 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink lg:h-10 lg:w-10"
              >
                <X className="h-4.5 w-4.5 lg:h-5 lg:w-5" />
              </button>
            ) : null}
          </div>
        ) : null}
        <div
          className={cn(
            'thin-scrollbar flex-1 overflow-y-auto px-5 py-4 lg:px-6 lg:py-5',
            !title && 'pt-5',
            bodyClassName,
          )}
        >
          {children}
        </div>
        {footer ? (
          <div className="safe-bottom border-t border-line bg-surface-2/60 px-5 py-3.5 lg:px-6 lg:py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
