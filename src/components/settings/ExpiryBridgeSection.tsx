import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Database,
  KeyRound,
  Link2,
  RefreshCw,
  Save,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Toggle } from '../ui/Toggle';
import { Badge } from '../ui/Badge';
import { cn } from '../../lib/cn';
import { canManageConnection } from '../../lib/permissions';
import type { AppConfig } from '../../types';
import type { SettingsDraft } from './SettingsTypes';

interface ExpiryBridgeSectionProps {
  config: AppConfig;
  draft: SettingsDraft;
  setDraft: React.Dispatch<React.SetStateAction<SettingsDraft>>;
  expiryBridgeDirty: boolean;
  testingExpiryBridge: boolean;
  syncingExpiries: boolean;
  pendingExpiriesCount: number;
  expiryBridgeStatus: { tone: 'ok' | 'error'; text: string } | null;
  onUpdateConfig: (patch: Partial<AppConfig>) => void;
  onTestExpiryBridge: () => void;
  onSyncPendingExpiries: () => void;
  onSaveExpiryBridge: () => void;
}

export function ExpiryBridgeSection({
  config,
  draft,
  setDraft,
  expiryBridgeDirty,
  testingExpiryBridge,
  syncingExpiries,
  pendingExpiriesCount,
  expiryBridgeStatus,
  onUpdateConfig,
  onTestExpiryBridge,
  onSyncPendingExpiries,
  onSaveExpiryBridge,
}: ExpiryBridgeSectionProps) {
  const canManage = canManageConnection(config.role);
  const enabled = config.expiryBridgeEnabled !== false;

  return (
    <div className="space-y-4 border-t border-line pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
            <CalendarClock className="h-4 w-4 text-brand" />
            Puente a Gestor de Vencimientos
          </h3>
          <p className="mt-0.5 text-xs text-muted lg:text-sm">
            Envía automáticamente los vencimientos (MM/YYYY) capturados en terreno a la hoja{' '}
            <span className="font-mono text-ink">VENCIMIENTOS</span> sin duplicarlos.
          </p>
        </div>
        <Badge tone={enabled ? 'success' : 'neutral'} dot>
          {enabled ? 'Activado' : 'Desactivado'}
        </Badge>
      </div>

      <Toggle
        label="Habilitar captura y envío de vencimientos"
        description="Por defecto se activa en guías de transferencia y facturas (y puedes activarlo o apagarlo en cualquier sesión individual)."
        checked={enabled}
        onChange={(expiryBridgeEnabled) => onUpdateConfig({ expiryBridgeEnabled })}
        icon={<CalendarClock className="h-4 w-4" />}
      />

      {enabled ? (
        <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="URL Web App Apps Script (Vencimientos)"
              value={draft.expiryBridgeUrl}
              onChange={(event) =>
                setDraft((current) => ({ ...current, expiryBridgeUrl: event.target.value }))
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
              label="Spreadsheet ID del libro VENCIMIENTOS"
              value={draft.expiryBridgeSpreadsheetId}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  expiryBridgeSpreadsheetId: event.target.value,
                }))
              }
              disabled={!canManage}
              placeholder="1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o"
              icon={<Database className="h-4 w-4" />}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>

          <Input
            label="Token de seguridad (opcional)"
            value={draft.expiryBridgeToken}
            onChange={(event) =>
              setDraft((current) => ({ ...current, expiryBridgeToken: event.target.value }))
            }
            disabled={!canManage}
            placeholder="Déjalo vacío si el script no usa SECURITY_TOKEN"
            icon={<KeyRound className="h-4 w-4" />}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={testingExpiryBridge}
              disabled={!canManage}
              onClick={onTestExpiryBridge}
              icon={<CalendarClock className="h-4 w-4" />}
            >
              Probar conexión
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!expiryBridgeDirty || !canManage}
              onClick={onSaveExpiryBridge}
              icon={<Save className="h-4 w-4" />}
            >
              Guardar
            </Button>
            {pendingExpiriesCount > 0 ? (
              <Button
                size="sm"
                variant="soft"
                loading={syncingExpiries}
                onClick={onSyncPendingExpiries}
                icon={<RefreshCw className="h-4 w-4" />}
              >
                Subir pendientes ({pendingExpiriesCount})
              </Button>
            ) : null}
          </div>

          {expiryBridgeStatus ? (
            <div
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-2 text-xs',
                expiryBridgeStatus.tone === 'ok'
                  ? 'border-success/25 bg-success-soft text-success'
                  : 'border-danger/25 bg-danger-soft text-danger',
              )}
            >
              {expiryBridgeStatus.tone === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{expiryBridgeStatus.text}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
