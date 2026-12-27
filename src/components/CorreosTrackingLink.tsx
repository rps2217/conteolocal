import { ExternalLink } from 'lucide-react';
import { copyText } from '../lib/format';
import { buildCorreosTrackingUrl } from '../lib/packages';
import { toast } from '../lib/toast';
import { cn } from '../lib/cn';

interface CorreosTrackingLinkProps {
  code: string;
  label?: string;
  title?: string;
  className?: string;
  compact?: boolean;
  showCode?: boolean;
  tone?: 'brand' | 'warning';
}

/**
 * Enlace oficial de rastreo a Correos de Chile (https://www.correos.cl/seguimiento-en-linea).
 * Al hacer clic:
 * 1. Copia el número completo sin separadores (ej. 26 dígitos) al portapapeles del usuario.
 * 2. Muestra un toast confirmando que el código está copiado y listo para pegar si la web no lo lee automáticamente.
 * 3. Abre la página de rastreo de CorreosChile en una pestaña nueva con el parámetro ?codigos=...
 */
export function CorreosTrackingLink({
  code,
  label = 'Rastrear',
  title,
  className,
  compact = false,
  showCode = false,
  tone = 'brand',
}: CorreosTrackingLinkProps) {
  const cleanCode = code ? code.replace(/[\s+()-]+/g, '') : '';
  if (!cleanCode) return null;

  const url = buildCorreosTrackingUrl(cleanCode);

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.stopPropagation();
    void copyText(cleanCode);
    toast.success(
      'Código copiado para CorreosChile',
      `${cleanCode} copiado al portapapeles. Pégalo en el buscador de Correos si no aparece automáticamente.`,
    );
  };

  const toneClasses =
    tone === 'warning'
      ? compact
        ? 'rounded-lg border border-dashed border-warning/80 bg-surface/85 px-2 py-0.5 text-[11px] text-warning hover:border-warning hover:bg-warning-soft'
        : 'rounded-lg border border-dashed border-warning/70 bg-warning-soft/50 px-2 py-1 text-xs text-warning hover:border-warning hover:bg-warning-soft'
      : compact
        ? 'rounded-md border border-brand/35 bg-brand-soft/70 px-1.5 py-0.5 text-[11px] text-brand-strong hover:border-brand hover:bg-brand-soft dark:text-brand'
        : 'rounded-lg border border-brand/30 bg-surface px-2 py-1 text-xs text-brand-strong shadow-2xs hover:border-brand hover:bg-brand-soft/40 dark:text-brand';

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      title={
        title ||
        `Copiar código completo ${cleanCode} y abrir seguimiento en línea de Correos de Chile`
      }
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold transition active:scale-95',
        toneClasses,
        className,
      )}
    >
      <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
      <span>{showCode ? cleanCode : label}</span>
    </a>
  );
}
