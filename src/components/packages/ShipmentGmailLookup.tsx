import { Loader2, Mail, MailSearch } from 'lucide-react';
import { ReferenceGmailLinks } from '../ReferenceGmailLinks';
import { buildGmailSearchUrl, buildShipmentGmailLookupTokens } from '../../lib/packages';
import { cn } from '../../lib/cn';

interface ShipmentGmailLookupProps {
  shipment: string;
  manifestReference?: string;
  dispatchOrders?: string[];
  dispatchInvoices?: string[];
  containerCodes?: string[];
  canLookupInvoice: boolean;
  lookingUpInvoice: boolean;
  onLookupInvoice?: () => void;
}

/**
 * Muestra accesos directos a Gmail para un envío pisteado:
 * - Si ya hay referencia de manifiesto o factura, enlaza esos códigos exactos.
 * - Si aún faltan, permite buscar directamente desde los datos pisteados
 *   (N° de envío, orden Knop o contenedor SSCC) y consultar GmailBridge por ese envío.
 */
export function ShipmentGmailLookup({
  shipment,
  manifestReference,
  dispatchOrders,
  dispatchInvoices,
  containerCodes,
  canLookupInvoice,
  lookingUpInvoice,
  onLookupInvoice,
}: ShipmentGmailLookupProps) {
  const hasInvoices = Boolean(dispatchInvoices && dispatchInvoices.length > 0);
  const lookupTokens = buildShipmentGmailLookupTokens({
    shipment,
    orders: dispatchOrders,
    containers: containerCodes,
    includeShipment: !manifestReference,
    includeOrders: !hasInvoices,
    includeContainers: !hasInvoices && (!manifestReference || (containerCodes?.length ?? 0) > 0),
  });

  const showLookupButton = canLookupInvoice && !hasInvoices && Boolean(onLookupInvoice);
  const hasAnyContent =
    Boolean(manifestReference) || hasInvoices || lookupTokens.length > 0 || showLookupButton;

  if (!hasAnyContent) return null;

  const orQuery = lookupTokens.length >= 2 ? lookupTokens.map((t) => t.query).join(' OR ') : null;

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5"
      onClick={(event) => event.stopPropagation()}
    >
      {manifestReference ? (
        <ReferenceGmailLinks reference={manifestReference} label="Gmail ref.:" />
      ) : null}

      {hasInvoices ? (
        <ReferenceGmailLinks
          reference={dispatchInvoices!.join(', ')}
          label="Gmail fact.:"
        />
      ) : null}

      {lookupTokens.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-muted">
            <Mail className="h-3 w-3 shrink-0" />
            <span>{manifestReference ? 'Buscar orden:' : 'Buscar en Gmail:'}</span>
          </span>
          {lookupTokens.map((token) => (
            <a
              key={token.key}
              href={buildGmailSearchUrl(token.query)}
              target="_blank"
              rel="noopener noreferrer"
              title={token.title}
              className="inline-flex items-center rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink/85 transition hover:border-brand/50 hover:bg-brand-soft/60 hover:text-brand-strong dark:hover:text-brand"
            >
              {token.label}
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
      ) : null}

      {showLookupButton ? (
        <button
          type="button"
          onClick={onLookupInvoice}
          disabled={lookingUpInvoice}
          title="Buscar aviso de despacho en Gmail solo para las órdenes o contenedores de este envío"
          className={cn(
            'inline-flex min-h-[28px] items-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/60 px-2 py-0.5 text-[11px] font-semibold text-brand-strong transition hover:border-brand/60 hover:bg-brand-soft active:scale-[0.98] disabled:opacity-60 dark:text-brand',
          )}
        >
          {lookingUpInvoice ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <MailSearch className="h-3 w-3" />
          )}
          <span>{lookingUpInvoice ? 'Buscando…' : 'Traer factura'}</span>
        </button>
      ) : null}
    </div>
  );
}
