import { useEffect, useState } from 'react';
import { CheckCircle2, MessageSquareText, Trash2 } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Toggle } from './ui/Toggle';
import type { ReconciliationRow, SkuReview } from '../types';

const QUICK_NOTES = [
  'Revisado sin stock',
  'Dañado / merma',
  'Vencido',
  'En otra ubicación',
  'Pendiente de ingreso',
] as const;

export function SkuReviewModal({
  open,
  row,
  review,
  onClose,
  onSave,
}: {
  open: boolean;
  row: ReconciliationRow | null;
  review?: SkuReview;
  onClose: () => void;
  onSave: (patch: { verified: boolean; note: string }) => Promise<void> | void;
}) {
  const [verified, setVerified] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !row) return;
    setVerified(Boolean(review?.verified));
    setNote(review?.note ?? '');
  }, [open, row, review]);

  if (!row) return null;

  const submit = async () => {
    setSaving(true);
    try {
      await onSave({ verified, note: note.trim() });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Revisión del producto"
      subtitle={`${row.name} · ${row.sku}`}
      icon={<MessageSquareText className="h-5 w-5" />}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>
            Cancelar
          </Button>
          <Button block loading={saving} onClick={() => void submit()} icon={<CheckCircle2 className="h-4 w-4" />}>
            Guardar revisión
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
          <Toggle
            label="Marcar como verificado"
            description="Indica que esta diferencia o producto ya fue revisado en terreno."
            checked={verified}
            onChange={setVerified}
            icon={<CheckCircle2 className="h-4 w-4" />}
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
            Motivos rápidos
          </span>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_NOTES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNote(preset)}
                className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-brand/45 hover:bg-brand-soft/60"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
              Observación
            </span>
            {note ? (
              <button
                type="button"
                onClick={() => setNote('')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-danger"
              >
                <Trash2 className="h-3 w-3" /> Limpiar
              </button>
            ) : null}
          </div>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder="Ej. 2 unidades rotas separadas en bodega…"
            className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20 dark:border-[#525260] dark:bg-[#101013] lg:text-base"
          />
        </label>
      </div>
    </Modal>
  );
}
