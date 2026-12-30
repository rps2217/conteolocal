import { useEffect, useState } from 'react';
import { KeyRound, Users } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { normalizeJoinCode } from '../lib/ids';
import { useAppSelector } from '../store/appStore';

export function JoinSessionModal({
  open,
  onClose,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  onJoin: (code: string) => Promise<boolean>;
}) {
  const config = useAppSelector((s) => s.config);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCode('');
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setError(null);
    const normalized = normalizeJoinCode(code);
    if (normalized.length < 4) {
      setError('El código de sesión tiene al menos 4 caracteres.');
      return;
    }
    setBusy(true);
    try {
      const ok = await onJoin(normalized);
      if (ok) onClose();
      else setError('No encontramos una sesión con ese código. Revisa que esté abierta y sincronizada.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Unirse a una sesión"
      subtitle="Varios operarios pueden sumar lecturas a la misma sesión en tiempo real."
      icon={<Users className="h-5 w-5" />}
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>
            Cancelar
          </Button>
          <Button block loading={busy} onClick={() => void submit()} icon={<KeyRound className="h-4 w-4" />}>
            Unirme
          </Button>
        </div>
      }
    >
      <div className="space-y-3 lg:space-y-4">
        {config.demo ? (
          <div className="rounded-xl border border-info/25 bg-info-soft px-3 py-2 text-[11px] text-info lg:px-4 lg:py-3 lg:text-sm">
            Estás en modo demo. Conecta Google Sheets desde Ajustes para unirte a sesiones de otros
            equipos.
          </div>
        ) : null}
        <div>
          <label
            className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs"
            htmlFor="join-code"
          >
            Código de sesión
          </label>
          <input
            id="join-code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
            placeholder="Ej. K7M2Q9"
            autoFocus
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className="tabular h-16 w-full rounded-2xl border border-line bg-surface text-center font-mono text-2xl font-bold tracking-[0.3em] text-ink outline-none focus:border-brand/70 focus:ring-2 focus:ring-brand/25 dark:border-[#525260] dark:bg-[#101013] lg:h-18 lg:text-3xl"
          />
        </div>
        {error ? (
          <p className="rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-[11px] text-danger lg:px-4 lg:py-3 lg:text-sm">
            {error}
          </p>
        ) : null}
        <p className="text-[11px] leading-relaxed text-muted lg:text-sm">
          Pide el código al operario que inició el conteo (aparece en la cabecera de la sesión).
          Si el código no aparece, sincroniza tu equipo y vuelve a intentarlo.
        </p>
      </div>
    </Modal>
  );
}
