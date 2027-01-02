import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Eye,
  FlaskConical,
  LockKeyhole,
  Moon,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Unlock,
  UserRound,
  Volume2,
} from 'lucide-react';
import { Card, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { Toggle } from '../ui/Toggle';
import { Segmented } from '../ui/Segmented';
import { Badge } from '../ui/Badge';
import { cn } from '../../lib/cn';
import { formatDateTime, formatNumber } from '../../lib/format';
import { lockDevice } from '../../lib/authLock';
import { ROLE_LABEL } from '../../lib/permissions';
import type { AppConfig, CatalogSyncInfo } from '../../types';

export interface DailyPreferencesCardsProps {
  config: AppConfig;
  adminUnlocked: boolean;
  productsCount: number;
  outboxCount: number;
  sessionsCount: number;
  catalogInfo: CatalogSyncInfo | null;
  online: boolean;
  lastSyncAt: number | null;
  syncError: string | null;
  syncing: boolean;
  installed: boolean;
  hasInstallPrompt: boolean;
  installOpen: boolean;
  installHint: string;
  onLeaveDemo: () => void;
  onRequestRoleUnlock: () => void;
  onUpdateConfig: (patch: Partial<AppConfig>) => void;
  onSyncNow: () => void;
  onSyncCatalog: () => void;
  onDismissSyncError: () => void;
  onToggleInstallOpen: () => void;
  onInstallApp: () => void;
}

export function DailyPreferencesCards({
  config,
  adminUnlocked,
  productsCount,
  outboxCount,
  sessionsCount,
  catalogInfo,
  online,
  lastSyncAt,
  syncError,
  syncing,
  installed,
  hasInstallPrompt,
  installOpen,
  installHint,
  onLeaveDemo,
  onRequestRoleUnlock,
  onUpdateConfig,
  onSyncNow,
  onSyncCatalog,
  onDismissSyncError,
  onToggleInstallOpen,
  onInstallApp,
}: DailyPreferencesCardsProps) {
  return (
    <>
      {config.demo ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-info/25 bg-info-soft px-4 py-3 text-xs text-info lg:text-[15px]">
          <FlaskConical className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
          <span className="flex-1">
            Modo demo activo. Los cambios no se sincronizan con Google Sheets.
          </span>
          <Button size="sm" variant="secondary" onClick={onLeaveDemo}>
            Salir del demo
          </Button>
        </div>
      ) : null}

      {/* USO DIARIO */}
      <div className="space-y-4 lg:space-y-5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-muted lg:text-sm">
            Uso diario
          </h2>
          <span className="text-xs text-muted lg:text-sm">
            {formatNumber(productsCount)} productos en catálogo
          </span>
        </div>

        {/* Barra compacta de acceso actual */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 shadow-[var(--shadow-card)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-strong dark:text-brand">
              <UserRound className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-ink lg:text-sm">Acceso actual</span>
                <Badge tone={adminUnlocked ? 'success' : 'neutral'}>{ROLE_LABEL[config.role]}</Badge>
              </div>
              {config.deviceName ? (
                <p className="truncate text-[11px] text-muted lg:text-xs">{config.deviceName}</p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!adminUnlocked ? (
              <Button size="sm" variant="ghost" onClick={onRequestRoleUnlock} icon={<Unlock className="h-3.5 w-3.5" />}>
                Modo Admin
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={lockDevice}
              icon={<LockKeyhole className="h-4 w-4" />}
            >
              Bloquear / Cambiar acceso
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader
            icon={<Sun className="h-4 w-4" />}
            title="Apariencia y feedback"
            subtitle="Optimizado para uso prolongado en bodega."
          />
          <div className="p-4 lg:p-6">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
              Tema
            </p>
            <Segmented
              value={config.theme}
              onChange={(theme) => onUpdateConfig({ theme })}
              options={[
                { value: 'light', label: 'Claro', icon: <Sun className="h-3 w-3" /> },
                { value: 'dark', label: 'Oscuro', icon: <Moon className="h-3 w-3" /> },
                { value: 'system', label: 'Auto', icon: <MonitorSmartphone className="h-3 w-3" /> },
              ]}
              className="w-full [&>button]:flex-1"
            />
            <div className="mt-2 divide-y divide-line lg:grid lg:grid-cols-2 lg:gap-6 lg:divide-y-0">
              <Toggle
                label="Sonido de confirmación"
                description="Un tono distinto por lectura correcta, advertencia o error."
                checked={config.sound}
                onChange={(sound) => onUpdateConfig({ sound })}
                icon={<Volume2 className="h-4 w-4" />}
              />
              <Toggle
                label="Vibración"
                description="Confirma cada escaneo con una vibración corta."
                checked={config.vibrate}
                onChange={(vibrate) => onUpdateConfig({ vibrate })}
                icon={<Smartphone className="h-4 w-4" />}
              />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            icon={<SlidersHorizontal className="h-4 w-4" />}
            title="Escaneo y sincronización"
            subtitle="Comportamiento del lector y respaldo en la nube."
            action={
              <Badge
                tone={syncError ? 'danger' : online ? 'success' : 'warning'}
                dot
              >
                {syncError ? 'Con error' : online ? 'En línea' : 'Sin conexión'}
              </Badge>
            }
          />
          <div className="grid gap-4 p-4 lg:grid-cols-2 lg:gap-6 lg:p-6">
            <div className="divide-y divide-line">
              <Toggle
                label="Escaneo continuo"
                description="Mantiene la cámara abierta para leer varios códigos seguidos."
                checked={config.continuousScan}
                onChange={(continuousScan) => onUpdateConfig({ continuousScan })}
                icon={<Eye className="h-4 w-4" />}
              />
              <Toggle
                label="Modo conteo compacto"
                description="En móvil prioriza visor, producto activo y ajuste rápido."
                checked={config.simpleMode}
                onChange={(simpleMode) => onUpdateConfig({ simpleMode })}
                icon={<ScanLine className="h-4 w-4" />}
              />
              <Toggle
                label="Pedir cantidad al escanear"
                description="Abre el teclado tras cada lectura para ingresar bultos o cajas."
                checked={config.askQuantityOnScan}
                onChange={(askQuantityOnScan) => onUpdateConfig({ askQuantityOnScan })}
                icon={<SlidersHorizontal className="h-4 w-4" />}
              />
              <Toggle
                label="Sincronización automática"
                description="Envía y recibe cambios cada 25 segundos con conexión."
                checked={config.autoSync}
                onChange={(autoSync) => onUpdateConfig({ autoSync })}
                icon={<RefreshCw className="h-4 w-4" />}
              />
              <div className="pt-3.5">
                <Select
                  label="Cámara preferida"
                  value={config.cameraFacing}
                  onChange={(value) =>
                    onUpdateConfig({ cameraFacing: value === 'user' ? 'user' : 'environment' })
                  }
                  options={[
                    { value: 'environment', label: 'Trasera (recomendada para bodega)' },
                    { value: 'user', label: 'Frontal' },
                  ]}
                />
              </div>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface-2 p-4">
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Catálogo</p>
                    <p className="tabular mt-0.5 text-lg font-bold text-ink">{formatNumber(productsCount)}</p>
                  </div>
                  <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">En cola</p>
                    <p className={cn('tabular mt-0.5 text-lg font-bold', outboxCount > 0 ? 'text-warning' : 'text-ink')}>
                      {formatNumber(outboxCount)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Sesiones</p>
                    <p className="tabular mt-0.5 text-lg font-bold text-ink">
                      {formatNumber(sessionsCount)}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-muted lg:text-sm">
                  Última sincronización:{' '}
                  <strong className="text-ink">
                    {lastSyncAt ? formatDateTime(lastSyncAt) : 'Nunca'}
                  </strong>
                  {catalogInfo?.sheet ? ` · ${catalogInfo.sheet}` : ''}
                </p>
                {syncError ? (
                  <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="flex-1">{syncError}</span>
                    <button type="button" onClick={onDismissSyncError} className="font-bold underline">
                      Ocultar
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={onSyncNow}
                  disabled={!config.apiUrl || config.demo}
                  icon={<RefreshCw className="h-4 w-4" />}
                >
                  Sincronizar ahora
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncing}
                  onClick={onSyncCatalog}
                  disabled={!config.apiUrl || config.demo}
                  icon={<Database className="h-4 w-4" />}
                >
                  Actualizar catálogo
                </Button>
              </div>
            </div>
          </div>
        </Card>

        {/* Instalación compacta */}
        {installed ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-success/25 bg-success-soft px-4 py-2.5 text-xs text-success lg:text-sm">
            <span className="inline-flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              ConteoPro ya está instalado como aplicación en este equipo.
            </span>
          </div>
        ) : (
          <div className="rounded-2xl border border-line bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={onToggleInstallOpen}
                className="flex items-center gap-2 text-xs font-semibold text-ink lg:text-sm"
              >
                <Smartphone className="h-4 w-4 text-brand" />
                <span>Instalar en móvil o PDA para uso sin señal</span>
                {installOpen ? <ChevronUp className="h-4 w-4 text-muted" /> : <ChevronDown className="h-4 w-4 text-muted" />}
              </button>
              {hasInstallPrompt ? (
                <Button size="sm" onClick={onInstallApp} icon={<Download className="h-4 w-4" />}>
                  Instalar app
                </Button>
              ) : null}
            </div>
            {installOpen ? (
              <div className="mt-2.5 space-y-1.5 border-t border-line pt-2.5 text-xs text-muted lg:text-sm">
                <p>{installHint}</p>
                <p>La cámara requiere HTTPS; en red local sin certificado usa pistola láser o ingreso manual.</p>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
}
