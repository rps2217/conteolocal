import { Barcode, PackagePlus, Search, UserRoundX } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';

export function UnknownBarcodeModal({
  open,
  code,
  onClose,
  onSearchProduct,
  onCountUnknown,
}: {
  open: boolean;
  code: string;
  onClose: () => void;
  onSearchProduct: () => void;
  onCountUnknown: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Código no catalogado"
      subtitle="Este código no está en tu catálogo. Decide cómo registrarlo."
      icon={<Barcode className="h-5 w-5" />}
      size="sm"
      footer={
        <Button variant="secondary" block onClick={onClose}>
          Cancelar
        </Button>
      }
    >
      <div className="space-y-3 lg:space-y-4">
        <div className="rounded-2xl border border-warning/25 bg-warning-soft px-3 py-4 text-center lg:py-5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-warning lg:text-xs">
            Código leído
          </p>
          <p className="mt-1 break-all font-mono text-xl font-bold tracking-tight text-ink lg:text-2xl">{code}</p>
        </div>

        <button
          type="button"
          onClick={onSearchProduct}
          className="flex w-full items-start gap-3 rounded-xl border border-line bg-surface px-3 py-3 text-left transition hover:border-brand/40 hover:bg-brand-soft/40 lg:p-4"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-strong dark:text-brand lg:h-11 lg:w-11">
            <Search className="h-4 w-4 lg:h-5 lg:w-5" />
          </span>
          <span>
            <span className="block text-sm font-semibold text-ink lg:text-base">Buscar el producto</span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-muted lg:text-sm">
              Asocia esta lectura a un producto existente. El código quedará aprendido en este
              dispositivo para futuras lecturas.
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onCountUnknown}
          className="flex w-full items-start gap-3 rounded-xl border border-line bg-surface px-3 py-3 text-left transition hover:border-warning/40 hover:bg-warning-soft/50 lg:p-4"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning lg:h-11 lg:w-11">
            <UserRoundX className="h-4 w-4 lg:h-5 lg:w-5" />
          </span>
          <span>
            <span className="block text-sm font-semibold text-ink lg:text-base">Contar como hallazgo</span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-muted lg:text-sm">
              Suma 1 unidad no catalogada. Aparecerá en la cuadratura para revisión.
            </span>
          </span>
        </button>

        <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-muted lg:text-xs">
          <PackagePlus className="mt-0.5 h-3 w-3 shrink-0 lg:h-4 lg:w-4" />
          Los hallazgos no modifican tu planilla de catálogo. La asociación aprendida queda local
          hasta que se publique una nueva versión del catálogo.
        </p>
      </div>
    </Modal>
  );
}
