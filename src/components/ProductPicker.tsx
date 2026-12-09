import { useEffect, useMemo, useState } from 'react';
import { Barcode, PackageSearch, Plus, Search, X } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Input } from './ui/Input';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import type { CatalogProduct } from '../types';
import { searchProducts } from '../lib/barcode';
import { formatNumber } from '../lib/format';
import { cn } from '../lib/cn';

export function ProductPicker({
  open,
  onClose,
  onSelect,
  products,
  title = 'Buscar producto',
  subtitle = 'Elige el producto que vas a contar.',
  initialQuery = '',
  scannedCode,
  showExpected = true,
  actionLabel = 'Seleccionar',
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (product: CatalogProduct) => void;
  products: CatalogProduct[];
  title?: string;
  subtitle?: string;
  initialQuery?: string;
  scannedCode?: string;
  showExpected?: boolean;
  actionLabel?: string;
}) {
  const [query, setQuery] = useState(initialQuery);

  useEffect(() => {
    if (open) setQuery(initialQuery);
  }, [open, initialQuery]);

  const results = useMemo(
    () => searchProducts(products, query, 80),
    [products, query],
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={<PackageSearch className="h-5 w-5" />}
      size="lg"
      footer={
        <p className="text-[11px] text-muted lg:text-sm">
          {results.length} resultado{results.length === 1 ? '' : 's'}
          {query ? ` para «${query}»` : ''}. Busca por nombre, SKU, código o ubicación.
        </p>
      }
    >
      <div className="space-y-3 lg:space-y-4">
        {scannedCode ? (
          <div className="flex items-center gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3 py-2 text-[11px] text-warning lg:px-4 lg:py-3 lg:text-sm">
            <Barcode className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
            <span>
              Código leído: <span className="font-mono font-bold">{scannedCode}</span>. Elige el
              producto al que pertenece.
            </span>
          </div>
        ) : null}

        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Nombre, SKU, código de barras, ubicación…"
          icon={<Search className="h-4 w-4 lg:h-5 lg:w-5" />}
          autoFocus
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />

        <div className="thin-scrollbar max-h-[46dvh] space-y-1.5 overflow-y-auto pr-1 lg:space-y-2">
          {results.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <X className="h-6 w-6 text-muted lg:h-8 lg:w-8" />
              <p className="text-sm font-semibold text-ink lg:text-base">Sin resultados</p>
              <p className="max-w-xs text-[11px] text-muted lg:max-w-sm lg:text-sm">
                Revisa el nombre o el código. También puedes contar el código como no catalogado
                desde la pantalla de conteo.
              </p>
            </div>
          ) : (
            results.map((product) => (
              <button
                key={product.sku}
                type="button"
                onClick={() => {
                  onSelect(product);
                  onClose();
                }}
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-left transition lg:px-4 lg:py-3.5',
                  'hover:border-brand/40 hover:bg-brand-soft/40 active:scale-[0.995]',
                )}
              >
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted lg:h-11 lg:w-11">
                  <Barcode className="h-4 w-4 lg:h-5 lg:w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-ink lg:text-base">{product.name}</span>
                    {scannedCode && product.barcodes.includes(scannedCode) ? (
                      <Badge tone="success" className="shrink-0">
                        Coincide
                      </Badge>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-[11px] text-muted lg:text-xs">
                    {product.sku}
                    {product.barcodes[0] ? ` · ${product.barcodes[0]}` : ''}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 lg:mt-1.5 lg:gap-2">
                    {product.location ? (
                      <Badge tone="outline">{product.location}</Badge>
                    ) : null}
                    {product.category ? <Badge tone="neutral">{product.category}</Badge> : null}
                    {showExpected && product.hasStock ? (
                      <span className="text-[11px] text-muted lg:text-sm">
                        Teórico {formatNumber(product.expectedQty)}
                        {product.unit ? ` ${product.unit}` : ''}
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="mt-0.5 flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 py-1 text-[11px] font-semibold text-muted lg:px-3 lg:py-1.5 lg:text-xs">
                  <Plus className="h-3 w-3 lg:h-4 lg:w-4" /> {actionLabel}
                </span>
              </button>
            ))
          )}
        </div>

        <Button variant="ghost" size="sm" block onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </Modal>
  );
}
