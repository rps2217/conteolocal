import { useMemo, useState } from 'react';
import {
  Archive,
  CalendarClock,
  Check,
  ClipboardCheck,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Lock,
  MapPin,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Undo2,
  Users,
} from 'lucide-react';
import { Card, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Segmented } from '../ui/Segmented';
import { StatCard } from '../ui/StatCard';
import { useConfirm } from '../ui/Confirm';
import { shallowEqual, store, useAppSelector } from '../../store/appStore';
import type { CountSession } from '../../types';
import { go } from '../../lib/router';
import { copyText, formatDateLong, formatDateTime, formatNumber, relativeTime } from '../../lib/format';
import { movementLabel } from '../../lib/aggregation';
import { toast } from '../../lib/toast';
import { canCloseSession, canDeleteSession, canEditSession, canManageConnection } from '../../lib/permissions';

export function SessionSettingsScreen({ session }: { session: CountSession }) {
  const { role, demo, apiUrl, allEvents, allMovements } = useAppSelector(
    (state) => ({
      role: state.config.role,
      demo: state.config.demo,
      apiUrl: state.config.apiUrl,
      allEvents: state.events,
      allMovements: state.movements,
    }),
    shallowEqual,
  );
  const confirm = useConfirm();
  const canEdit = canEditSession(role);
  const [name, setName] = useState(session.name);
  const [location, setLocation] = useState(session.location);
  const [notes, setNotes] = useState(session.notes);
  const [mode, setMode] = useState(session.mode);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const events = useMemo(
    () => allEvents.filter((event) => event.sessionId === session.id),
    [allEvents, session.id],
  );
  const movements = useMemo(
    () => allMovements.filter((movement) => movement.sessionId === session.id),
    [allMovements, session.id],
  );
  const units = events.reduce((sum, event) => sum + event.delta, 0);
  const movementTotal = movements.reduce((sum, movement) => sum + movement.delta, 0);
  const dirty =
    name.trim() !== session.name ||
    location.trim() !== session.location ||
    notes.trim() !== session.notes ||
    mode !== session.mode;

  const save = async () => {
    setSaving(true);
    try {
      const updated = await store.updateSession(session.id, {
        name: name.trim() || session.name,
        location: location.trim(),
        notes: notes.trim(),
        mode,
      });
      if (updated) toast.success('Sesión actualizada', 'Los cambios se sincronizarán con la nube.');
    } catch (caught) {
      toast.error('No se pudo guardar', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const copyCode = async () => {
    const ok = await copyText(session.code);
    if (ok) toast.success('Código copiado', session.code);
  };

  const closeSession = async () => {
    const ok = await confirm({
      title: 'Cerrar el conteo',
      message: 'La sesión dejará de aceptar lecturas. Podrás reabrirla más adelante si lo necesitas.',
      confirmLabel: 'Cerrar conteo',
      variant: 'warning',
    });
    if (!ok) return;
    const updated = await store.updateSession(session.id, { status: 'closed' });
    if (updated) toast.success('Conteo cerrado');
  };

  const reopenSession = async () => {
    const updated = await store.updateSession(session.id, { status: 'open' });
    if (updated) toast.success('Conteo reabierto');
  };

  const archive = async () => {
    setBusy(true);
    try {
      const result = await store.archiveSession(session.id);
      toast.success('Resultados archivados', `${result.rows} filas en ${result.sheet}.`);
    } catch (caught) {
      toast.error('No se pudo archivar', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: 'Eliminar la sesión',
      message:
        'La sesión se ocultará en todos los equipos y dejará de aparecer en la lista. Las lecturas se conservan en el historial local como respaldo.',
      confirmLabel: 'Eliminar sesión',
      variant: 'danger',
    });
    if (!ok) return;
    await store.deleteSession(session.id);
    toast.success('Sesión eliminada');
    go('/');
  };

  return (
    <div className="space-y-4 lg:space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Unidades"
          value={formatNumber(units)}
          hint={`${formatNumber(new Set(events.map((e) => e.sku)).size)} SKU`}
          icon={<ClipboardCheck className="h-4 w-4" />}
          tone="brand"
          compact
        />
        <StatCard
          label="Movimientos"
          value={formatNumber(movements.length)}
          hint={`${movementTotal >= 0 ? '+' : ''}${formatNumber(movementTotal)} unidades`}
          icon={<RefreshCw className="h-4 w-4" />}
          tone="info"
          compact
        />
        <StatCard
          label="Operarios"
          value={formatNumber(new Set(events.map((event) => event.userName)).size)}
          hint="Con lecturas registradas"
          icon={<Users className="h-4 w-4" />}
          tone="success"
          compact
        />
        <StatCard
          label="Estado"
          value={session.status === 'open' ? 'Abierta' : 'Cerrada'}
          hint={session.status === 'open' ? 'Acepta lecturas' : 'Solo consulta'}
          icon={session.status === 'open' ? <Check className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          tone={session.status === 'open' ? 'success' : 'neutral'}
          compact
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-5">
        <Card>
          <CardHeader
            icon={<SlidersHorizontal className="h-4 w-4" />}
            title="Datos de la sesión"
            subtitle={`Creada ${formatDateLong(session.createdAt)} por ${session.createdBy}`}
          />
          <div className="space-y-3.5 p-4 lg:p-6">
            <Input
              label="Nombre"
              value={name}
              disabled={!canEdit}
              onChange={(event) => setName(event.target.value)}
              icon={<ClipboardCheck className="h-4 w-4" />}
            />
            <Input
              label="Ubicación / bodega"
              value={location}
              disabled={!canEdit}
              onChange={(event) => setLocation(event.target.value)}
              icon={<MapPin className="h-4 w-4" />}
            />
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
                Modalidad
              </p>
              <Segmented
                value={mode}
                onChange={(next) => {
                  if (canEdit) setMode(next);
                }}
                options={[
                  { value: 'guided', label: 'Guiado', icon: <Eye className="h-3.5 w-3.5" /> },
                  { value: 'blind', label: 'A ciegas', icon: <EyeOff className="h-3.5 w-3.5" /> },
                ]}
                className={canEdit ? 'w-full [&>button]:flex-1' : 'pointer-events-none w-full opacity-60 [&>button]:flex-1'}
              />
              <p className="mt-1.5 text-xs text-muted lg:text-sm">
                {mode === 'blind'
                  ? 'El stock teórico se ocultará en la pantalla de conteo.'
                  : 'Los operarios verán el stock teórico y las diferencias en vivo.'}
              </p>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-muted lg:text-xs">
                Notas
              </span>
              <textarea
                value={notes}
                disabled={!canEdit}
                onChange={(event) => setNotes(event.target.value)}
                rows={3}
                className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-brand/60 focus:ring-2 focus:ring-brand/20 disabled:opacity-60 lg:px-3.5 lg:text-base"
              />
            </label>
            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-xs text-muted lg:text-sm">
                {!canEdit
                  ? 'Solo lectura para el rol Operador.'
                  : dirty
                    ? 'Tienes cambios sin guardar.'
                    : `Actualizada ${relativeTime(session.updatedAt)}.`}
              </p>
              <Button size="sm" loading={saving} disabled={!canEdit || !dirty} onClick={() => void save()} icon={<Save className="h-4 w-4" />}>
                Guardar cambios
              </Button>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              icon={<KeyRound className="h-4 w-4" />}
              title="Acceso multiusuario"
              subtitle="Comparte este código para que otros equipos cuenten en la misma sesión."
            />
            <div className="p-4 lg:p-6">
              <div className="flex items-center justify-between rounded-2xl border border-dashed border-brand/40 bg-brand-soft/50 px-4 py-3.5">
                <span className="font-mono text-2xl font-black tracking-[0.2em] text-brand-strong dark:text-brand lg:text-3xl">
                  {session.code}
                </span>
                <Button size="sm" variant="secondary" onClick={() => void copyCode()} icon={<Copy className="h-4 w-4" />}>
                  Copiar
                </Button>
              </div>
              <div className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted lg:text-sm">
                <Users className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  En el otro equipo: Conteos → «Unirme por código» → pega el código. Debe tener la
                  misma conexión a Google Sheets.
                </span>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              icon={<CalendarClock className="h-4 w-4" />}
              title="Detalle de la sesión"
              subtitle="Trazabilidad y respaldo"
            />
            <dl className="grid grid-cols-2 gap-3 p-4 text-xs lg:p-6 lg:text-[15px]">
              <div>
                <dt className="text-muted">Estado</dt>
                <dd className="font-semibold text-ink">{session.status === 'open' ? 'Abierta' : 'Cerrada'}</dd>
              </div>
              <div>
                <dt className="text-muted">Alcance</dt>
                <dd className="truncate font-semibold text-ink">{session.scopeLabel ?? 'Todo el catálogo'}</dd>
              </div>
              <div>
                <dt className="text-muted">Iniciada</dt>
                <dd className="font-semibold text-ink">{formatDateTime(session.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-muted">Cierre</dt>
                <dd className="font-semibold text-ink">
                  {session.closedAt ? formatDateTime(session.closedAt) : 'Aún abierta'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">SKU teóricos</dt>
                <dd className="font-semibold text-ink">{formatNumber(Object.keys(session.expected).length)}</dd>
              </div>
              <div>
                <dt className="text-muted">Unidades teóricas</dt>
                <dd className="font-semibold text-ink">
                  {session.hasTheoretical ? formatNumber(session.expectedTotal) : 'Sin dato'}
                </dd>
              </div>
            </dl>
          </Card>

          {movements.length > 0 ? (
            <Card>
              <CardHeader
                icon={<RefreshCw className="h-4 w-4" />}
                title="Stock en movimiento"
                subtitle={`${movements.length} movimiento${movements.length === 1 ? '' : 's'} durante el conteo`}
              />
              <ul className="space-y-1.5 p-3.5 lg:p-4">
                {[...movements]
                  .sort((a, b) => b.createdAt - a.createdAt)
                  .slice(0, 6)
                  .map((movement) => (
                    <li key={movement.id} className="flex items-start gap-2.5 rounded-lg px-2 py-2 text-xs lg:text-sm">
                      <span
                        className={
                          movement.delta < 0
                            ? 'tabular min-w-10 rounded-md bg-danger-soft px-1.5 py-0.5 text-center font-bold text-danger'
                            : 'tabular min-w-10 rounded-md bg-success-soft px-1.5 py-0.5 text-center font-bold text-success'
                        }
                      >
                        {movement.delta > 0 ? '+' : ''}
                        {movement.delta}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">{movement.skuName}</span>
                        <span className="block truncate text-xs text-muted">
                          {movementLabel(movement.kind)} · {movement.userName} · {relativeTime(movement.createdAt)}
                        </span>
                      </span>
                    </li>
                  ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader
          icon={<Cloud className="h-4 w-4" />}
          title="Cierre y respaldo"
          subtitle="Archiva los resultados en Google Sheets o controla el estado de la sesión."
        />
        <div className="grid gap-2.5 p-4 sm:grid-cols-3 lg:p-6">
          {session.status === 'open' ? (
            <Button variant="secondary" onClick={() => void closeSession()} disabled={!canCloseSession(role)} icon={<Lock className="h-4 w-4" />}>
              Cerrar conteo
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => void reopenSession()} disabled={!canCloseSession(role)} icon={<Undo2 className="h-4 w-4" />}>
              Reabrir conteo
            </Button>
          )}
          <Button
            onClick={() => void archive()}
            loading={busy}
            disabled={demo || !apiUrl || !canManageConnection(role)}
            icon={<Archive className="h-4 w-4" />}
          >
            Archivar en Sheets
          </Button>
          <Button
            variant="outline"
            onClick={() => go({ name: 'session', sessionId: session.id, tab: 'reconcile' })}
            icon={<FileSpreadsheet className="h-4 w-4" />}
          >
            Ver cuadratura
          </Button>
        </div>
        {demo || !apiUrl ? (
          <p className="flex items-center gap-1.5 px-4 pb-4 text-xs text-warning lg:px-6 lg:pb-6 lg:text-sm">
            <TriangleAlert className="h-4 w-4 shrink-0" /> Conecta Google Sheets en Ajustes para archivar los
            resultados en la nube.
          </p>
        ) : null}
      </Card>

      <Card className="border-danger/25">
        <CardHeader
          icon={<Trash2 className="h-4 w-4" />}
          title="Zona de riesgo"
          subtitle="Eliminar la sesión la oculta para todos los equipos."
          className="[&>div:first-child]:bg-danger-soft [&>div:first-child]:text-danger"
        />
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 lg:p-6">
          <p className="max-w-xl text-xs leading-relaxed text-muted lg:text-[15px]">
            Si sólo necesitas bloquear nuevas lecturas, usa «Cerrar conteo». Eliminar no borra el
            historial local de auditoría, pero sí oculta la sesión en la lista y en la nube.
          </p>
          <Button variant="danger" size="sm" onClick={() => void remove()} disabled={!canDeleteSession(role)} icon={<Trash2 className="h-4 w-4" />}>
            Eliminar sesión
          </Button>
        </div>
      </Card>
    </div>
  );
}
