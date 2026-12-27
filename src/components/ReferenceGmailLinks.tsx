import { Mail } from 'lucide-react';
import { buildGmailSearchUrl, extractReferenceSearchTokens } from '../lib/packages';
import { cn } from '../lib/cn';

interface ReferenceGmailLinksProps {
  reference?: string;
  label?: string;
  className?: string;
}

/**
 * Muestra chips clicables con los números limpios de una referencia (sin guiones ni slash)
 * para abrir una búsqueda directa en la bandeja de Gmail en una pestaña nueva.
 */
export function ReferenceGmailLinks({
  reference,
  label = 'Gmail:',
  className,
}: ReferenceGmailLinksProps) {
  const tokens = extractReferenceSearchTokens(reference);
  if (tokens.length === 0) return null;

  const orQuery = tokens.length >= 2 ? tokens.join(' OR ') : null;

  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5 text-[11px]', className)}
      onClick={(event) => event.stopPropagation()}
    >
      <span className="inline-flex items-center gap-1 font-medium text-muted">
        <Mail className="h-3 w-3 shrink-0" />
        <span>{label}</span>
      </span>
      {tokens.map((token) => (
        <a
          key={token}
          href={buildGmailSearchUrl(token)}
          target="_blank"
          rel="noopener noreferrer"
          title={`Buscar ${token} en Gmail`}
          className="inline-flex items-center rounded-md border border-brand/30 bg-brand-soft/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-strong transition hover:border-brand/60 hover:bg-brand-soft dark:text-brand"
        >
          {token}
        </a>
      ))}
      {orQuery ? (
        <a
          href={buildGmailSearchUrl(orQuery)}
          target="_blank"
          rel="noopener noreferrer"
          title={`Buscar ${orQuery} en Gmail`}
          className="inline-flex items-center rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted transition hover:border-brand/40 hover:text-brand-strong dark:hover:text-brand"
        >
          Todos
        </a>
      ) : null}
    </div>
  );
}
