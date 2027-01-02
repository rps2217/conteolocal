import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';

interface ManifestGmailFilterPanelProps {
  days: string;
  sendersDraft: string;
  filterLocalOnly: boolean;
  communeOnlyMode: boolean;
  requireWordDraft: boolean;
  activeRecipientFilter: string;
  activeCommuneFilter: string;
  sendersDirty: boolean;
  parsedDraftSendersCount: number;
  savedSendersCount: number;
  savingSenders: boolean;
  onDaysChange: (value: string) => void;
  onSendersDraftChange: (value: string) => void;
  onFilterLocalOnlyChange: (checked: boolean) => void;
  onCommuneOnlyModeChange: (checked: boolean) => void;
  onRequireWordDraftChange: (checked: boolean) => void;
  onSaveSenders: () => void;
}

export function ManifestGmailFilterPanel({
  days,
  sendersDraft,
  filterLocalOnly,
  communeOnlyMode,
  requireWordDraft,
  activeRecipientFilter,
  activeCommuneFilter,
  sendersDirty,
  parsedDraftSendersCount,
  savedSendersCount,
  savingSenders,
  onDaysChange,
  onSendersDraftChange,
  onFilterLocalOnlyChange,
  onCommuneOnlyModeChange,
  onRequireWordDraftChange,
  onSaveSenders,
}: ManifestGmailFilterPanelProps) {
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
      <div className="space-y-2.5">
        <Select
          label="Antigüedad"
          value={days}
          onChange={onDaysChange}
          options={[
            { value: '30', label: 'Últimos 30 días' },
            { value: '60', label: 'Últimos 60 días' },
            { value: '90', label: 'Últimos 90 días' },
            { value: '180', label: 'Últimos 180 días' },
          ]}
        />
        <Input
          label="Correos de origen (separados por coma)"
          value={sendersDraft}
          onChange={(event) => onSendersDraftChange(event.target.value)}
          placeholder="bodegamaquilas@farmaciasknop.cl, recetario1@farmaciasknop.cl"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
      <div className="space-y-2 border-t border-line/70 pt-2.5">
        {activeRecipientFilter || activeCommuneFilter ? (
          <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={filterLocalOnly}
              onChange={(event) => onFilterLocalOnlyChange(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
            />
            <span>
              Filtrar solo{' '}
              <strong>
                {[activeRecipientFilter, activeCommuneFilter].filter(Boolean).join(' · ')}
              </strong>{' '}
              <span className="text-muted">(desmarca para traer todos los locales)</span>
            </span>
          </label>
        ) : null}
        {filterLocalOnly && activeCommuneFilter ? (
          <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={communeOnlyMode}
              onChange={(event) => onCommuneOnlyModeChange(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
            />
            <span>
              Buscar solo por columna comuna <strong>{activeCommuneFilter}</strong>{' '}
              <span className="text-muted">
                (ignora diferencias en el nombre del destinatario)
              </span>
            </span>
          </label>
        ) : null}
        <label className="flex cursor-pointer items-start gap-2 text-xs text-ink">
          <input
            type="checkbox"
            checked={requireWordDraft}
            onChange={(event) => onRequireWordDraftChange(event.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-brand"
          />
          <span>
            Exigir palabra «manifiesto» en asunto o texto{' '}
            <span className="text-muted">
              (desmarcado incluye adjuntos tipo Manifiesto_fecha.pdf)
            </span>
          </span>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted">
          {sendersDirty
            ? `${parsedDraftSendersCount} correo(s) o regla listos para guardar`
            : `Guardado (${savedSendersCount} remitentes activos)`}
        </span>
        <Button
          size="sm"
          variant="secondary"
          loading={savingSenders}
          disabled={!sendersDirty || parsedDraftSendersCount === 0}
          onClick={onSaveSenders}
        >
          Guardar filtro
        </Button>
      </div>
    </div>
  );
}
