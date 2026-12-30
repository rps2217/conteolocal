import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode,
  KeyRound,
  Link2,
  Mail,
  RefreshCw,
  Save,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Toggle } from '../ui/Toggle';
import { Badge } from '../ui/Badge';
import { cn } from '../../lib/cn';
import { canManageConnection } from '../../lib/permissions';
import { toast } from '../../lib/toast';
import type { AppConfig } from '../../types';
import type { SettingsDraft, ViewerModalState } from './SettingsTypes';

interface GmailBridgeSectionProps {
  config: AppConfig;
  draft: SettingsDraft;
  setDraft: React.Dispatch<React.SetStateAction<SettingsDraft>>;
  bridgeScriptUrl: string;
  generatedGmailQuery: string;
  bridgeDirty: boolean;
  testingBridge: boolean;
  copyingBridgeScript: boolean;
  bridgeStatus: { tone: 'ok' | 'error'; text: string } | null;
  onUpdateConfig: (patch: Partial<AppConfig>) => void;
  onCopyBridgeScript: () => void;
  onTestGmailBridge: () => void;
  onSaveManifestBridgeSettings: () => void;
  onPersist: () => void;
  onOpenViewer: (modal: ViewerModalState) => void;
}

export function GmailBridgeSection({
  config,
  draft,
  setDraft,
  bridgeScriptUrl,
  generatedGmailQuery,
  bridgeDirty,
  testingBridge,
  copyingBridgeScript,
  bridgeStatus,
  onUpdateConfig,
  onCopyBridgeScript,
  onTestGmailBridge,
  onSaveManifestBridgeSettings,
  onPersist,
  onOpenViewer,
}: GmailBridgeSectionProps) {
  const canManage = canManageConnection(config.role);

  return (
    <div className="space-y-4 border-t border-line pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
            <Mail className="h-4 w-4 text-brand" />
            Manifiestos en Gmail (opcional)
          </h3>
          <p className="mt-0.5 text-xs text-muted lg:text-sm">
            Conector independiente de Code.gs. Si está apagado, toda la app funciona igual sin permisos de correo.
          </p>
        </div>
        <Badge tone={config.gmailManifestsEnabled ? 'info' : 'neutral'} dot>
          {config.gmailManifestsEnabled ? 'Activado' : 'Desactivado'}
        </Badge>
      </div>

      <div className="rounded-2xl border border-line bg-surface-2/70 p-3.5 text-xs text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-bold text-ink">Script independiente: GmailBridge.gs</p>
            <p className="mt-0.5 text-[11px] text-muted">
              Se crea como proyecto aparte en{' '}
              <span className="font-mono text-ink">script.google.com</span> en la cuenta donde llegan los correos. Activa{' '}
              <span className="font-semibold text-ink">Servicios (+) → Drive API</span> para leer fotos y escaneos con OCR de Google Drive.
            </p>
          </div>
          <Badge tone="neutral">Lector opcional</Badge>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() =>
              onOpenViewer({
                open: true,
                title: 'Código de GmailBridge.gs',
                filename: 'GmailBridge.gs',
                url: bridgeScriptUrl,
                subtitle:
                  'Script independiente para leer PDFs de manifiestos en Gmail sin requerir permisos de correo en tu planilla principal.',
              })
            }
            icon={<FileCode className="h-4 w-4" />}
          >
            Ver código en pantalla
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={copyingBridgeScript}
            disabled={!canManage}
            onClick={onCopyBridgeScript}
            icon={<Copy className="h-4 w-4" />}
          >
            Copiar GmailBridge.gs
          </Button>
          <a
            href={bridgeScriptUrl}
            download="GmailBridge.gs"
            aria-label="Descargar GmailBridge.gs"
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-2"
          >
            <Download className="h-4 w-4" />
            Descargar
          </a>
        </div>
      </div>

      <Toggle
        label="Activar búsqueda de manifiestos en Gmail"
        description="Actívalo solo cuando quieras usar GmailBridge.gs; si lo apagas o no autorizas Gmail, todo lo demás sigue funcionando normal."
        checked={Boolean(config.gmailManifestsEnabled)}
        onChange={(gmailManifestsEnabled) => onUpdateConfig({ gmailManifestsEnabled })}
        icon={<Mail className="h-4 w-4" />}
      />

      {config.gmailManifestsEnabled ? (
        <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-4">
          <Toggle
            label="Auto-importar Gmail al sincronizar (solo PC oficina)"
            description="En segundo plano busca PDFs nuevos de CorreosChile y los guarda en CONTEO_MANIFIESTOS."
            checked={Boolean(config.autoImportGmailManifests)}
            onChange={(autoImportGmailManifests) => onUpdateConfig({ autoImportGmailManifests })}
            icon={<RefreshCw className="h-4 w-4" />}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="URL /exec de GmailBridge.gs"
              value={draft.gmailBridgeUrl}
              onChange={(event) =>
                setDraft((current) => ({ ...current, gmailBridgeUrl: event.target.value }))
              }
              disabled={!canManage}
              placeholder="https://script.google.com/macros/s/…/exec"
              icon={<Link2 className="h-4 w-4" />}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
            />
            <Input
              label="Token de GmailBridge.gs"
              value={draft.gmailBridgeToken}
              onChange={(event) =>
                setDraft((current) => ({ ...current, gmailBridgeToken: event.target.value }))
              }
              disabled={!canManage}
              placeholder="Token generado por configurarGmail()"
              icon={<KeyRound className="h-4 w-4" />}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block space-y-1">
              <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
                Correos de origen de manifiestos (separados por coma o línea)
              </span>
              <textarea
                rows={2}
                value={draft.manifestSendersText}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    manifestSendersText: event.target.value,
                  }))
                }
                disabled={!canManage}
                placeholder="bodegamaquilas@farmaciasknop.cl, recetario1@farmaciasknop.cl"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-brand dark:border-[#525260] dark:bg-[#101013] lg:text-sm"
              />
            </label>
            <p className="text-[11px] text-muted">
              Se guarda automáticamente en este equipo (y se comparte con otros dispositivos vía Google Sheets al usar Code.gs v1.6.2). Filtro generado:{' '}
              <span className="font-mono text-ink/80">{generatedGmailQuery}</span>
            </p>
          </div>

          <Toggle
            label="Exigir palabra «manifiesto» en asunto o cuerpo del correo"
            description="Déjalo desactivado (recomendado) para encontrar también correos donde «Manifiesto_fecha.pdf» viene unido con guion bajo o con otro asunto."
            checked={draft.manifestRequireWord}
            onChange={(manifestRequireWord) =>
              setDraft((current) => ({ ...current, manifestRequireWord }))
            }
            disabled={!canManage}
            icon={<Mail className="h-4 w-4" />}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Destinatario a extraer en manifiestos"
              value={draft.manifestFilterRecipient}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  manifestFilterRecipient: event.target.value,
                }))
              }
              disabled={!canManage}
              placeholder="Ej. FARMACIAS KNOP LOCAL 121 (vacío = todos)"
              autoCapitalize="characters"
              spellCheck={false}
            />
            <Input
              label="Comuna a extraer en manifiestos"
              value={draft.manifestFilterCommune}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  manifestFilterCommune: event.target.value,
                }))
              }
              disabled={!canManage}
              placeholder="Ej. ANTOFAGASTA (vacío = todas)"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={testingBridge}
              disabled={!canManage}
              onClick={onTestGmailBridge}
              icon={<Mail className="h-4 w-4" />}
            >
              Probar GmailBridge
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!bridgeDirty || !canManage}
              onClick={onSaveManifestBridgeSettings}
              icon={<Save className="h-4 w-4" />}
            >
              Guardar
            </Button>
          </div>

          {bridgeStatus ? (
            <div
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-2 text-xs',
                bridgeStatus.tone === 'ok'
                  ? 'border-success/25 bg-success-soft text-success'
                  : 'border-danger/25 bg-danger-soft text-danger',
              )}
            >
              {bridgeStatus.tone === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{bridgeStatus.text}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Destinatario a extraer en PDFs"
              value={draft.manifestFilterRecipient}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  manifestFilterRecipient: event.target.value,
                }))
              }
              disabled={!canManage}
              placeholder="Ej. FARMACIAS KNOP LOCAL 121 (vacío = todos)"
              autoCapitalize="characters"
              spellCheck={false}
            />
            <Input
              label="Comuna a extraer en PDFs"
              value={draft.manifestFilterCommune}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  manifestFilterCommune: event.target.value,
                }))
              }
              disabled={!canManage}
              placeholder="Ej. ANTOFAGASTA (vacío = todas)"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={!bridgeDirty || !canManage}
            onClick={() => {
              onPersist();
              toast.success('Filtro de manifiestos guardado');
            }}
            icon={<Save className="h-4 w-4" />}
          >
            Guardar
          </Button>
        </div>
      )}
    </div>
  );
}
