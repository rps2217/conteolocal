import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Download,
  FileCode,
  KeyRound,
  Link2,
  Save,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Badge } from '../ui/Badge';
import type { CatalogMeta } from '../../lib/api';
import { cn } from '../../lib/cn';
import { canManageConnection } from '../../lib/permissions';
import type { AppConfig } from '../../types';
import type { SettingsDraft, ViewerModalState } from './SettingsTypes';

interface GoogleSheetsConnectionSectionProps {
  config: AppConfig;
  draft: SettingsDraft;
  setDraft: React.Dispatch<React.SetStateAction<SettingsDraft>>;
  sheets: Array<{ name: string; rows: number }>;
  connectionDirty: boolean;
  testing: boolean;
  copyingScript: boolean;
  error: string | null;
  connectionInfo: {
    spreadsheet: string;
    version: string;
    supportsCatalogUpload: boolean;
    catalog: CatalogMeta | null;
  } | null;
  scriptUrl: string;
  onTestConnection: () => void;
  onPersist: () => void;
  onCopyScript: () => void;
  onOpenViewer: (modal: ViewerModalState) => void;
}

export function GoogleSheetsConnectionSection({
  config,
  draft,
  setDraft,
  sheets,
  connectionDirty,
  testing,
  copyingScript,
  error,
  connectionInfo,
  scriptUrl,
  onTestConnection,
  onPersist,
  onCopyScript,
  onOpenViewer,
}: GoogleSheetsConnectionSectionProps) {
  const canManage = canManageConnection(config.role);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
          <Cloud className="h-4 w-4 text-brand" />
          Conexión con Google Sheets
        </h3>
        <Badge tone={config.demo ? 'info' : config.apiUrl ? 'success' : 'warning'} dot>
          {config.demo ? 'Demo' : config.apiUrl ? 'Configurada' : 'Sin configurar'}
        </Badge>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-5">
        <div className="space-y-3">
          <Input
            label="URL del Web App"
            value={draft.apiUrl}
            onChange={(event) => setDraft((current) => ({ ...current, apiUrl: event.target.value }))}
            disabled={!canManage}
            placeholder="https://script.google.com/macros/s/…/exec"
            icon={<Link2 className="h-4 w-4" />}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
          />
          <Input
            label="Token"
            value={draft.token}
            onChange={(event) => setDraft((current) => ({ ...current, token: event.target.value }))}
            disabled={!canManage}
            placeholder="Token generado por configurar()"
            icon={<KeyRound className="h-4 w-4" />}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={testing}
              onClick={onTestConnection}
              disabled={!canManage}
              icon={<Cloud className="h-4 w-4" />}
            >
              Probar conexión
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={onPersist}
              disabled={!connectionDirty || !canManage}
              icon={<Save className="h-4 w-4" />}
            >
              Guardar conexión
            </Button>
          </div>
          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger lg:text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
          {connectionInfo ? (
            <div
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs lg:text-sm',
                connectionInfo.supportsCatalogUpload
                  ? 'border-success/25 bg-success-soft text-success'
                  : 'border-warning/25 bg-warning-soft text-warning',
              )}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
              <span className="truncate">
                {connectionInfo.spreadsheet} · Apps Script v{connectionInfo.version}
                {!connectionInfo.supportsCatalogUpload ? ' · actualizar Code.gs' : ''}
                {connectionInfo.catalog ? ` · catálogo: ${connectionInfo.catalog.total} productos` : ''}
              </span>
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          {sheets.length > 0 ? (
            <Select
              label="Pestaña del catálogo"
              value={draft.catalogSheet}
              onChange={(catalogSheet) => setDraft((current) => ({ ...current, catalogSheet }))}
              options={[
                { value: '', label: 'Detección automática' },
                ...sheets.map((sheet) => ({
                  value: sheet.name,
                  label: `${sheet.name} · ${sheet.rows} filas`,
                })),
              ]}
              hint="Se detectan SKU, código de barras, nombre y stock por encabezados."
            />
          ) : (
            <div className="rounded-xl border border-dashed border-line bg-surface-2/60 px-4 py-4 text-center">
              <Database className="mx-auto h-5 w-5 text-muted" />
              <p className="mt-1.5 text-xs text-muted lg:text-sm">
                Prueba la conexión para listar las pestañas de tu planilla.
              </p>
            </div>
          )}
          <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-xs text-muted lg:text-sm">
            <p className="font-semibold text-ink">Backend en Apps Script (Code.gs)</p>
            <p className="mt-1 leading-relaxed">
              Pega el código en tu planilla, ejecuta{' '}
              <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink dark:bg-[#101013]">
                configurar()
              </code>{' '}
              y publícalo como aplicación web (solo usa permisos de Google Sheets).
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={onCopyScript}
                loading={copyingScript}
                disabled={!canManage}
                icon={<Copy className="h-4 w-4" />}
              >
                Copiar Code.gs
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  onOpenViewer({
                    open: true,
                    title: 'Backend en Apps Script (Code.gs)',
                    filename: 'Code.gs',
                    url: scriptUrl,
                    subtitle:
                      'Código principal para Google Sheets. Solo requiere permisos de planilla (no accede a correos).',
                  })
                }
                icon={<FileCode className="h-4 w-4" />}
              >
                Ver código
              </Button>
              <a
                href={scriptUrl}
                download="Code.gs"
                aria-label="Descargar Code.gs para instalar el backend"
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-2 active:scale-[0.98] dark:border-[#525260] dark:bg-[#1f1f24] dark:hover:bg-[#363640] lg:min-h-11 lg:px-4 lg:text-[15px]"
              >
                <Download className="h-4 w-4" />
                Descargar
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
