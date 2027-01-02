import type { Dispatch, SetStateAction } from 'react';
import { Save, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { ROLE_DESCRIPTION, ROLE_LABEL } from '../../lib/permissions';
import { DEFAULT_ADMIN_PIN, DEFAULT_OPERATOR_PIN } from '../../lib/storage';
import type { UserRole } from '../../types';
import type { SettingsDraft } from './SettingsTypes';

export interface AccessAndDeviceSectionProps {
  draft: SettingsDraft;
  setDraft: Dispatch<SetStateAction<SettingsDraft>>;
  adminPinDraft: string;
  setAdminPinDraft: (pin: string) => void;
  operatorPinDraft: string;
  setOperatorPinDraft: (pin: string) => void;
  effectiveAdminPin: string;
  effectiveOperatorPin: string;
  identityDirty: boolean;
  onResetAccessPins: () => void;
  onSaveAccessPins: () => void;
  onSaveIdentity: () => void;
}

export function AccessAndDeviceSection({
  draft,
  setDraft,
  adminPinDraft,
  setAdminPinDraft,
  operatorPinDraft,
  setOperatorPinDraft,
  effectiveAdminPin,
  effectiveOperatorPin,
  identityDirty,
  onResetAccessPins,
  onSaveAccessPins,
  onSaveIdentity,
}: AccessAndDeviceSectionProps) {
  return (
    <>
      {/* Seguridad con PINs de acceso */}
      <div className="rounded-2xl border border-line bg-surface-2/70 p-4">
        <div className="flex flex-col gap-3">
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-bold text-ink">
              <ShieldCheck className="h-4 w-4 text-brand" />
              Códigos de acceso por rol (4 dígitos)
            </p>
            <p className="text-xs text-muted lg:text-sm">
              La pantalla de bloqueo asigna el rol automáticamente según el código ingresado.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                PIN Administrador (privilegios completos)
              </span>
              <input
                value={adminPinDraft}
                onChange={(event) => setAdminPinDraft(event.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                maxLength={4}
                placeholder={DEFAULT_ADMIN_PIN}
                aria-label="PIN de administrador"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-center font-mono text-base font-bold tracking-[0.25em] text-ink outline-none focus:border-brand dark:border-[#525260] dark:bg-[#101013]"
              />
            </label>
            <label className="block space-y-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                PIN Operador (conteo + cuadratura solo lectura)
              </span>
              <input
                value={operatorPinDraft}
                onChange={(event) => setOperatorPinDraft(event.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                maxLength={4}
                placeholder={DEFAULT_OPERATOR_PIN}
                aria-label="PIN de operador"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-center font-mono text-base font-bold tracking-[0.25em] text-ink outline-none focus:border-brand dark:border-[#525260] dark:bg-[#101013]"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={onResetAccessPins}
              disabled={adminPinDraft === DEFAULT_ADMIN_PIN && operatorPinDraft === DEFAULT_OPERATOR_PIN}
            >
              Restaurar {DEFAULT_ADMIN_PIN} / {DEFAULT_OPERATOR_PIN}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={onSaveAccessPins}
              disabled={adminPinDraft === effectiveAdminPin && operatorPinDraft === effectiveOperatorPin}
              icon={<Save className="h-4 w-4" />}
            >
              Guardar PINs
            </Button>
          </div>
        </div>
      </div>

      {/* Identificación opcional del dispositivo y rol manual */}
      <div className="rounded-2xl border border-line bg-surface-2/50 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-bold text-ink">
            <Smartphone className="h-4 w-4 text-brand" />
            Identificación del dispositivo (opcional)
          </p>
          <Button size="sm" variant="secondary" onClick={onSaveIdentity} disabled={!identityDirty} icon={<Save className="h-4 w-4" />}>
            Guardar
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Nombre del equipo"
            value={draft.deviceName}
            onChange={(event) => setDraft((current) => ({ ...current, deviceName: event.target.value }))}
            placeholder="Ej. PDA bodega 02"
            icon={<Smartphone className="h-4 w-4" />}
          />
          <Input
            label="Etiqueta de operador"
            value={draft.userName}
            onChange={(event) => setDraft((current) => ({ ...current, userName: event.target.value }))}
            placeholder="Opcional"
            icon={<UserRound className="h-4 w-4" />}
          />
          <Select
            label="Rol en sesión actual"
            value={draft.role}
            onChange={(role) => setDraft((current) => ({ ...current, role: role as UserRole }))}
            options={Object.entries(ROLE_LABEL).map(([value, label]) => ({
              value,
              label: `${label} · ${ROLE_DESCRIPTION[value as UserRole]}`,
            }))}
          />
        </div>
      </div>
    </>
  );
}
