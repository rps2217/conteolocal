import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FlaskConical,
  KeyRound,
  Link2,
  Moon,
  MonitorSmartphone,
  RefreshCw,
  Save,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  UserRound,
  Volume2,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Card, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Toggle } from '../ui/Toggle';
import { Segmented } from '../ui/Segmented';
import { Badge } from '../ui/Badge';
import { useConfirm } from '../ui/Confirm';
import { useApp, store } from '../../store/appStore';
import {
  type CatalogMeta,
  type CatalogHistoryEntry,
  fetchCatalogMeta,
  fetchCatalogHistory,
  listSheets,
  ping,
  publishCatalogAliases,
  restoreCatalog,
  uploadCatalog,
  verifyCatalogPublication,
} from '../../lib/api';
import { copyText, downloadFile, formatDateTime, safeFilename } from '../../lib/format';
import { toast } from '../../lib/toast';
import { go } from '../../lib/router';
import { cn } from '../../lib/cn';
import { parseExcelCatalog } from '../../lib/excelCatalog';
import {
  canManageConnection,
  canPublishCatalog,
  ROLE_DESCRIPTION,
  ROLE_LABEL,
} from '../../lib/permissions';
import type { UserRole } from '../../types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function SettingsScreen() {
  const state = useApp();
  const confirm = useConfirm();
  const { config } = state;
  const [draft, setDraft] = useState({
    apiUrl: config.apiUrl,
    token: config.token,
    userName: config.userName,
    role: config.role,
    deviceName: config.deviceName,
    catalogSheet: config.catalogSheet,
  });
  const [sheets, setSheets] = useState<Array<{ name: string; rows: number }>>([]);
  const [catalogHistory, setCatalogHistory] = useState<CatalogHistoryEntry[]>([]);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState<{
    spreadsheet: string;
    version: string;
    supportsCatalogUpload: boolean;
    catalog: CatalogMeta | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyingScript, setCopyingScript] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const excelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const scriptUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL ?? '/';
    return `${base}Code.gs`.replace(/\/+/g, '/').replace(':/', '://');
  }, []);

  const identityDirty =
    draft.userName.trim() !== config.userName ||
    draft.role !== config.role ||
    draft.deviceName.trim() !== config.deviceName;
  const connectionDirty =
    draft.apiUrl.trim() !== config.apiUrl ||
    draft.token.trim() !== config.token ||
    draft.catalogSheet !== config.catalogSheet;

  const persist = (patch: Partial<typeof draft> = {}) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    store.updateConfig({
      apiUrl: next.apiUrl.trim(),
      token: next.token.trim(),
      userName: next.userName.trim(),
      role: next.role,
      deviceName: next.deviceName.trim(),
      catalogSheet: next.catalogSheet,
    });
  };

  const saveIdentity = () => {
    persist();
    toast.success('Preferencias guardadas');
  };

  const testConnection = async () => {
    if (!canManageConnection(config.role)) {
      toast.error('Permiso insuficiente', 'Solo un administrador o supervisor puede gestionar la conexión.');
      return;
    }
    setError(null);
    setTesting(true);
    try {
      const connection = { url: draft.apiUrl.trim(), token: draft.token.trim() };
      if (!connection.url) throw new Error('Pega primero la URL /exec de Apps Script.');
      const info = await ping(connection);
      const list = await listSheets(connection);
      let catalog: CatalogMeta | null = null;
      try {
        catalog = await fetchCatalogMeta(connection, 'CONTEOPRO_CATALOGO');
      } catch {
        // Un backend anterior puede no tener catalog_meta o la pestaña aún
        // puede no existir. La conexión principal sigue siendo válida.
      }
      try {
        setCatalogHistory(await fetchCatalogHistory(connection, 'CONTEOPRO_CATALOGO'));
      } catch {
        setCatalogHistory([]);
      }
      const visibleSheets = list.filter(
        (sheet) => !sheet.name.startsWith('_') && !sheet.name.startsWith('CONTEO_'),
      );
      setSheets(visibleSheets.length ? visibleSheets : list);
      setConnectionInfo({
        spreadsheet: info.spreadsheet,
        version: info.version,
        supportsCatalogUpload: info.supportsCatalogUpload,
        catalog,
      });
      const candidate =
        draft.catalogSheet ||
        visibleSheets.find((sheet) => sheet.name === 'CONTEOPRO_CATALOGO')?.name ||
        visibleSheets.find((sheet) => sheet.rows > 0)?.name ||
        visibleSheets[0]?.name ||
        '';
      if (candidate && !draft.catalogSheet) setDraft((current) => ({ ...current, catalogSheet: candidate }));
      toast.success(
        'Conexión verificada',
        info.supportsCatalogUpload
          ? `${info.spreadsheet} · v${info.version}`
          : `${info.spreadsheet} · v${info.version}. Actualiza Code.gs para publicar Excel.`,
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      setConnectionInfo(null);
      toast.error('No se pudo conectar', message);
    } finally {
      setTesting(false);
    }
  };

  const syncCatalog = async () => {
    setError(null);
    setSyncing(true);
    try {
      const sanitizedSheet =
        draft.catalogSheet.startsWith('CONTEO_') || draft.catalogSheet.startsWith('_')
          ? ''
          : draft.catalogSheet;
      persist({ catalogSheet: sanitizedSheet });
      const info = await store.syncCatalog(sanitizedSheet || undefined);
      setDraft((current) => ({ ...current, catalogSheet: info.sheet }));
      toast.success('Catálogo actualizado', `${info.total} productos desde ${info.sheet}.`);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      toast.error('No se pudo sincronizar el catálogo', message);
    } finally {
      setSyncing(false);
    }
  };

  const restoreCatalogVersion = async (entry: CatalogHistoryEntry) => {
    if (!canManageConnection(config.role)) return;
    const ok = await confirm({
      title: 'Restaurar catálogo anterior',
      message: `Se reemplazará el catálogo activo por la versión del ${formatDateTime(entry.publishedAt)} con ${entry.total} productos.`,
      confirmLabel: 'Restaurar versión',
      variant: 'warning',
    });
    if (!ok) return;
    setSyncing(true);
    try {
      await restoreCatalog(
        { url: draft.apiUrl.trim(), token: draft.token.trim() },
        entry.historySheet,
        'CONTEOPRO_CATALOGO',
      );
      store.updateConfig({ catalogSheet: 'CONTEOPRO_CATALOGO' });
      await store.syncCatalog();
      toast.success('Catálogo restaurado', `${entry.total} productos cargados en este dispositivo.`);
      setCatalogHistory(
        await fetchCatalogHistory(
          { url: draft.apiUrl.trim(), token: draft.token.trim() },
          'CONTEOPRO_CATALOGO',
        ),
      );
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      toast.error('No se pudo restaurar', message);
    } finally {
      setSyncing(false);
    }
  };

  const copyScript = async () => {
    setCopyingScript(true);
    try {
      const response = await fetch(scriptUrl);
      if (!response.ok) throw new Error('No se pudo cargar Code.gs.');
      const copied = await copyText(await response.text());
      if (!copied) throw new Error('El navegador no permitió acceder al portapapeles.');
      toast.success('Code.gs copiado', 'Ahora puedes pegarlo directamente en Apps Script.');
    } catch (caught) {
      toast.error('No se pudo copiar Code.gs', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCopyingScript(false);
    }
  };

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') toast.success('ConteoPro instalado', 'Ya puedes abrirlo desde la pantalla de inicio.');
    setInstallPrompt(null);
  };

  const exportBackup = async () => {
    try {
      const backup = await store.exportBackup();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadFile(
        `conteopro-respaldo-${safeFilename(stamp)}.json`,
        JSON.stringify(backup, null, 2),
        'application/json',
      );
      toast.success('Respaldo descargado', 'Incluye catálogo, sesiones, lecturas y movimientos.');
    } catch (caught) {
      toast.error('No se pudo exportar', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const exportLearnedBarcodes = async () => {
    const learned = await store.getLearnedBarcodes();
    if (!learned.length) {
      toast.info('Sin códigos aprendidos', 'Las asociaciones realizadas en terreno aparecerán aquí.');
      return;
    }
    const productsBySku = new Map(state.products.map((product) => [product.sku, product]));
    const rows = learned.map((item) => ({
      sku: item.sku,
      producto: productsBySku.get(item.sku)?.name ?? item.sku,
      codigos: item.barcodes,
    }));
    downloadFile(
      `conteopro-codigos-aprendidos-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(rows, null, 2),
      'application/json',
    );
    toast.success('Códigos aprendidos exportados', `${learned.length} SKU para revisar o incorporar al Excel.`);
  };

  const publishLearnedBarcodes = async () => {
    if (!canManageConnection(config.role)) {
      toast.error('Permiso insuficiente', 'Solo un administrador o supervisor puede publicar códigos.');
      return;
    }
    const learned = await store.getLearnedBarcodes();
    if (!learned.length) {
      toast.info('Sin códigos aprendidos', 'No hay asociaciones locales pendientes de publicar.');
      return;
    }
    setSyncing(true);
    try {
      const result = await publishCatalogAliases(
        { url: draft.apiUrl.trim(), token: draft.token.trim() },
        learned,
        'CONTEOPRO_CATALOGO',
      );
      store.updateConfig({ catalogSheet: 'CONTEOPRO_CATALOGO' });
      await store.syncCatalog();
      toast.success('Códigos publicados', `${result.updated} SKU actualizados en Sheets.`);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(message);
      toast.error('No se pudieron publicar', message);
    } finally {
      setSyncing(false);
    }
  };

  const importBackup = async (file: File) => {
    const ok = await confirm({
      title: 'Restaurar respaldo',
      message:
        'Se reemplazarán los datos locales actuales (catálogo, sesiones, lecturas y movimientos). La conexión y el token actuales se conservan.',
      confirmLabel: 'Restaurar',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      const text = await file.text();
      await store.importBackup(text);
      toast.success('Respaldo restaurado', 'Los datos se cargaron en este dispositivo.');
    } catch (caught) {
      toast.error('Respaldo inválido', caught instanceof Error ? caught.message : String(caught));
    }
  };

  const importExcelCatalog = async (file: File) => {
    if (!canPublishCatalog(config.role)) {
      toast.error('Permiso insuficiente', 'Solo un administrador o supervisor puede publicar catálogos.');
      return;
    }
    setError(null);
    setSyncing(true);
    try {
      const result = await parseExcelCatalog(file);
      if (result.duplicateSkus.length) {
        const proceed = await confirm({
          title: 'SKU duplicados detectados',
          message: `El archivo contiene ${result.duplicateSkus.length} SKU repetidos. Se publicarán como filas separadas y podrían alterar el conteo. ¿Quieres continuar?`,
          confirmLabel: 'Continuar',
          variant: 'warning',
        });
        if (!proceed) return;
      }
      const connection = {
        url: draft.apiUrl.trim(),
        token: draft.token.trim(),
      };
      if (!config.demo && connection.url) {
        try {
          const current = await fetchCatalogMeta(connection, 'CONTEOPRO_CATALOGO');
          if (current.total > 0) {
            const proceed = await confirm({
              title: 'Reemplazar catálogo publicado',
              message: `CONTEOPRO_CATALOGO contiene ${current.total} productos. El nuevo Excel reemplazará esas filas y quedará disponible para todos los equipos.`,
              confirmLabel: 'Reemplazar',
              variant: 'warning',
            });
            if (!proceed) return;
          }
        } catch {
          // La publicación posterior mostrará el error si el backend aún no
          // tiene catalog_meta o no está disponible.
        }
      }
      const info = {
        sheet: result.sheet,
        headers: result.headers,
        mapping: {
          sku: 'Código SKU',
          name: 'Descripción',
          provider: 'Proveedor',
          stock: 'Stock',
        },
        total: result.products.length,
        fetchedAt: Date.now(),
        duplicateSkus: result.duplicateSkus,
      };
      await store.importLocalCatalog(result.products, info);
      if (!config.demo && connection.url) {
        // Usa el formulario actual, aunque el usuario todavía no haya
        // pulsado «Guardar conexión».
        store.updateConfig({
          apiUrl: connection.url,
          token: connection.token,
          catalogSheet: 'CONTEOPRO_CATALOGO',
        });
        const cloudInfo = await uploadCatalog(
          connection,
          result.products,
          'CONTEOPRO_CATALOGO',
        );
        const verified = await verifyCatalogPublication(
          connection,
          result.products.length,
          cloudInfo.sheet,
        );
        await store.importLocalCatalog(result.products, {
          ...cloudInfo,
          version: verified.version,
          publishedAt: verified.publishedAt,
          source: 'excel-cloud',
        });
        store.updateConfig({ catalogSheet: cloudInfo.sheet });
        setDraft((current) => ({ ...current, catalogSheet: cloudInfo.sheet }));
      }
      toast.success(
        'Catálogo Excel cargado',
        !config.demo && connection.url
          ? `${result.products.length} productos publicados y verificados. Ya están disponibles en tus otros equipos.`
          : config.demo
            ? `${result.products.length} productos locales. Sal del modo demo para publicarlos en la nube.`
            : `${result.products.length} productos locales. Configura la URL de Apps Script para publicarlos en la nube.`,
      );
      if (result.emptyStockRows) {
        toast.warning(
          'Revisa el Excel',
          `${result.emptyStockRows} filas no tenían stock; se importaron con valor 0.`,
        );
      }
    } catch (caught) {
      const rawMessage = caught instanceof Error ? caught.message : String(caught);
      const message = /catalog_upload|Acción desconocida/i.test(rawMessage)
        ? 'El Apps Script desplegado es antiguo. Copia el Code.gs actualizado, guarda el proyecto y crea una nueva versión de la misma implementación.'
        : rawMessage;
      setError(message);
      toast.error('No se pudo cargar el Excel', message);
    } finally {
      setSyncing(false);
    }
  };

  const startDemo = async () => {
    const ok = await confirm({
      title: 'Cargar modo demostración',
      message:
        'Se reemplazarán los datos locales por un catálogo y sesiones de ejemplo. Tu conexión a Google Sheets se conserva para cuando quieras volver.',
      confirmLabel: 'Cargar demo',
      variant: 'warning',
    });
    if (!ok) return;
    await store.loadDemo(config.userName);
    toast.success('Modo demo activo', 'Explora la app con datos de ejemplo.');
  };

  const leaveDemo = async () => {
    const ok = await confirm({
      title: 'Salir del modo demo',
      message:
        'Se borrarán del dispositivo el catálogo y las sesiones de ejemplo. Tu conexión a Google Sheets se conserva; después se cargará el catálogo real.',
      confirmLabel: 'Salir del demo',
      variant: 'warning',
    });
    if (!ok) return;
    persist();
    await store.leaveDemo();
    if (draft.apiUrl) {
      try {
        await store.syncCatalog();
        void store.syncNow('manual');
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        setError(message);
        toast.error('No se pudo cargar el catálogo real', message);
        return;
      }
      toast.success('Modo real', 'Catálogo actualizado y sincronización iniciada.');
      return;
    }
    toast.success('Modo real', 'Configura tu planilla para sincronizar.');
  };

  const clearData = async () => {
    const ok = await confirm({
      title: 'Borrar datos locales',
      message:
        'Se eliminarán catálogo, sesiones, lecturas y cola de sincronización de este dispositivo. Los datos ya respaldados en Google Sheets no se modifican.',
      confirmLabel: 'Borrar datos',
      variant: 'danger',
    });
    if (!ok) return;
    await store.clearAllLocal();
    store.updateConfig({ onboarded: false });
    toast.success('Datos locales borrados');
    go('/settings');
  };

  const installHint =
    typeof window !== 'undefined' &&
    /iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? 'En iPhone/iPad: Compartir → «Añadir a pantalla de inicio».'
      : 'En Android/Chrome: menú ⋮ → «Instalar aplicación» o «Añadir a pantalla de inicio».';

  return (
    <AppShell
      route={{ name: 'settings' }}
      title="Ajustes"
      subtitle="Dispositivo, conexión a Google Sheets, escaneo y respaldos"
    >
      <div className="space-y-4 lg:space-y-5">
        {state.config.demo ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-info/25 bg-info-soft px-4 py-3 text-xs text-info lg:text-[15px]">
            <FlaskConical className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
            <span className="flex-1">
              Modo demo activo. Los cambios no se sincronizan con Google Sheets.
            </span>
            <Button size="sm" variant="secondary" onClick={() => void leaveDemo()}>
              Salir del demo
            </Button>
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-5">
          <Card>
            <CardHeader
              icon={<UserRound className="h-4 w-4" />}
              title="Operario y dispositivo"
              subtitle="Así se identifica cada lectura en la auditoría."
            />
            <div className="space-y-3.5 p-4 lg:p-6">
              <Input
                label="Tu nombre"
                value={draft.userName}
                onChange={(event) => setDraft((current) => ({ ...current, userName: event.target.value }))}
                placeholder="Ej. María González"
                icon={<UserRound className="h-4 w-4" />}
              />
              <Input
                label="Nombre del equipo"
                value={draft.deviceName}
                onChange={(event) => setDraft((current) => ({ ...current, deviceName: event.target.value }))}
                placeholder="Ej. PDA bodega 02"
                icon={<Smartphone className="h-4 w-4" />}
              />
              <Select
                label="Rol en ConteoPro"
                value={draft.role}
                onChange={(role) => setDraft((current) => ({ ...current, role: role as UserRole }))}
                options={Object.entries(ROLE_LABEL).map(([value, label]) => ({
                  value,
                  label: `${label} · ${ROLE_DESCRIPTION[value as UserRole]}`,
                }))}
                hint="Se guarda en este dispositivo y controla las acciones administrativas."
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <p className="text-xs text-muted lg:text-sm">
                  Se guarda sólo en este dispositivo y viaja con cada evento.
                </p>
                <Button size="sm" onClick={saveIdentity} disabled={!identityDirty} icon={<Save className="h-4 w-4" />}>
                  Guardar
                </Button>
              </div>
            </div>
          </Card>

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
                onChange={(theme) => store.updateConfig({ theme })}
                options={[
                  { value: 'light', label: 'Claro', icon: <Sun className="h-3 w-3" /> },
                  { value: 'dark', label: 'Oscuro', icon: <Moon className="h-3 w-3" /> },
                  { value: 'system', label: 'Auto', icon: <MonitorSmartphone className="h-3 w-3" /> },
                ]}
                className="w-full [&>button]:flex-1"
              />
              <div className="mt-2 divide-y divide-line">
                <Toggle
                  label="Sonido de confirmación"
                  description="Un tono distinto por lectura correcta, advertencia o error."
                  checked={config.sound}
                  onChange={(sound) => store.updateConfig({ sound })}
                  icon={<Volume2 className="h-4 w-4" />}
                />
                <Toggle
                  label="Vibración"
                  description="Confirma cada escaneo con una vibración corta."
                  checked={config.vibrate}
                  onChange={(vibrate) => store.updateConfig({ vibrate })}
                  icon={<Smartphone className="h-4 w-4" />}
                />
              </div>
            </div>
          </Card>
        </div>

        <Card>
          <CardHeader
            icon={<Cloud className="h-4 w-4" />}
            title="Conexión con Google Sheets"
            subtitle="La URL /exec de Apps Script y el token protegen el acceso a tu planilla."
            action={
              <Badge tone={config.demo ? 'info' : config.apiUrl ? 'success' : 'warning'} dot>
                {config.demo ? 'Demo' : config.apiUrl ? 'Configurada' : 'Sin configurar'}
              </Badge>
            }
          />
          <div className="grid gap-4 p-4 lg:grid-cols-2 lg:gap-5 lg:p-6">
            <div className="space-y-3.5">
              <Input
                label="URL del Web App"
                value={draft.apiUrl}
                onChange={(event) => setDraft((current) => ({ ...current, apiUrl: event.target.value }))}
                disabled={!canManageConnection(config.role)}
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
                disabled={!canManageConnection(config.role)}
                placeholder="Token generado por configurar()"
                icon={<KeyRound className="h-4 w-4" />}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={testing} onClick={() => void testConnection()} disabled={!canManageConnection(config.role)} icon={<Cloud className="h-4 w-4" />}>
                  Probar conexión
                </Button>
                <Button size="sm" loading={syncing} onClick={() => void syncCatalog()} icon={<RefreshCw className="h-4 w-4" />}>
                  Sincronizar catálogo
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
                    {connectionInfo.catalog
                      ? ` · catálogo: ${connectionInfo.catalog.total} productos`
                      : ''}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="space-y-3.5">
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
                <div className="rounded-xl border border-dashed border-line bg-surface-2/60 px-4 py-5 text-center">
                  <Database className="mx-auto h-6 w-6 text-muted" />
                  <p className="mt-2 text-xs text-muted lg:text-sm">
                    Prueba la conexión para listar las pestañas de tu planilla.
                  </p>
                </div>
              )}
              <div className="rounded-xl border border-line bg-surface-2 p-3.5 text-xs text-muted lg:p-4 lg:text-sm">
                <p className="font-semibold text-ink">¿Primera vez?</p>
                <p className="mt-1 leading-relaxed">
                  Instala el backend descargando el código y ejecuta{' '}
                  <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink dark:bg-[#101013]">configurar()</code> en Apps Script. Te
                  mostrará el token y las instrucciones de implementación.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => void copyScript()}
                    loading={copyingScript}
                    disabled={!canManageConnection(config.role)}
                    icon={<Copy className="h-4 w-4" />}
                  >
                    Copiar Code.gs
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
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => persist()} disabled={!connectionDirty || !canManageConnection(config.role)} icon={<Save className="h-4 w-4" />}>
                  Guardar conexión
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void store.syncNow('manual')}
                  disabled={!config.apiUrl || config.demo}
                  icon={<RefreshCw className="h-4 w-4" />}
                >
                  Sincronizar ahora
                </Button>
              </div>
            </div>
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-5">
          <Card>
            <CardHeader
              icon={<SlidersHorizontal className="h-4 w-4" />}
              title="Escaneo y sincronización"
              subtitle="Ajusta el comportamiento según tu equipo y tu red."
            />
            <div className="divide-y divide-line px-4 pb-4 lg:px-6 lg:pb-5">
              <Toggle
                label="Escaneo continuo"
                description="Mantiene la cámara abierta para leer varios códigos seguidos."
                checked={config.continuousScan}
                onChange={(continuousScan) => store.updateConfig({ continuousScan })}
                icon={<Eye className="h-4 w-4" />}
              />
              <Toggle
                label="Modo conteo compacto"
                description="En móvil prioriza visor, producto activo y ajuste rápido de unidades."
                checked={config.simpleMode}
                onChange={(simpleMode) => store.updateConfig({ simpleMode })}
                icon={<ScanLine className="h-4 w-4" />}
              />
              <Toggle
                label="Pedir cantidad al escanear"
                description="Abre el teclado numérico tras cada código nuevo para ingresar bultos o cajas de una vez."
                checked={config.askQuantityOnScan}
                onChange={(askQuantityOnScan) => store.updateConfig({ askQuantityOnScan })}
                icon={<SlidersHorizontal className="h-4 w-4" />}
              />
              <Toggle
                label="Sincronización automática"
                description="Envía cambios y trae novedades cada 25 segundos cuando hay conexión."
                checked={config.autoSync}
                onChange={(autoSync) => store.updateConfig({ autoSync })}
                icon={<RefreshCw className="h-4 w-4" />}
              />
              <div className="py-3.5">
                <Select
                  label="Cámara preferida"
                  value={config.cameraFacing}
                  onChange={(value) =>
                    store.updateConfig({ cameraFacing: value === 'user' ? 'user' : 'environment' })
                  }
                  options={[
                    { value: 'environment', label: 'Trasera (recomendada para bodega)' },
                    { value: 'user', label: 'Frontal' },
                  ]}
                />
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader
              icon={<WifiOff className="h-4 w-4" />}
              title="Estado de la sincronización"
              subtitle="Tus datos viven en el equipo hasta que se respaldan en la nube."
              action={
                <Badge
                  tone={state.syncError ? 'danger' : state.online ? 'success' : 'warning'}
                  dot
                >
                  {state.syncError ? 'Con error' : state.online ? 'En línea' : 'Sin conexión'}
                </Badge>
              }
            />
            <div className="space-y-3 p-4 lg:p-6">
              <div className="grid grid-cols-2 gap-3 text-xs lg:text-sm">
                <div className="rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 lg:px-4 lg:py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted lg:text-xs">En cola</p>
                  <p className="tabular mt-1 text-xl font-bold text-ink lg:text-2xl">{state.outboxCount}</p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 lg:px-4 lg:py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted lg:text-xs">Última sync</p>
                  <p className="mt-1 text-sm font-semibold text-ink lg:text-base">
                    {state.lastSyncAt ? formatDateTime(state.lastSyncAt) : 'Nunca'}
                  </p>
                </div>
              </div>
              {state.syncError ? (
                <p className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger lg:text-sm">
                  {state.syncError}
                </p>
              ) : (
                <p className="rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-xs text-muted lg:text-sm">
                  {state.outboxCount === 0
                    ? 'No hay cambios pendientes. Todo está respaldado.'
                    : `${state.outboxCount} cambio${state.outboxCount === 1 ? '' : 's'} esperando conexión.`}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => void store.syncNow('manual')} disabled={config.demo} icon={<RefreshCw className="h-4 w-4" />}>
                  Reintentar
                </Button>
                {state.syncError ? (
                  <Button size="sm" variant="ghost" onClick={() => store.dismissSyncError()}>
                    Descartar aviso
                  </Button>
                ) : null}
              </div>
            </div>
          </Card>
        </div>

        <Card>
          <CardHeader
            icon={<FileSpreadsheet className="h-4 w-4" />}
            title="Cargar catálogo desde Excel"
            subtitle="Importa tu archivo de stock directamente en este dispositivo."
          />
          <div className="space-y-4 p-4 lg:p-6">
            <div className="rounded-xl border border-dashed border-brand/30 bg-brand-soft/50 p-3.5 text-xs text-muted lg:p-4 lg:text-[15px]">
              <p className="font-bold text-ink">Formato compatible</p>
              <p className="mt-1 leading-relaxed">
                Se leen las columnas <strong className="text-ink">Código SKU</strong>,{' '}
                <strong className="text-ink">Descripción</strong>,{' '}
                <strong className="text-ink">Proveedor</strong> y{' '}
                <strong className="text-ink">Stock</strong>. La columna A puede estar vacía. Con
                la conexión a Google Sheets configurada, el archivo se publica automáticamente para los móviles.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                loading={syncing}
                onClick={() => excelRef.current?.click()}
                icon={<FileSpreadsheet className="h-4 w-4 lg:h-5 lg:w-5" />}
              >
                Seleccionar archivo Excel
              </Button>
              <input
                ref={excelRef}
                type="file"
                accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void importExcelCatalog(file);
                }}
              />
            </div>
            {state.catalogInfo ? (
              <div className="space-y-1 text-xs text-muted lg:text-[15px]">
                <p>
                  Catálogo actual: <strong className="text-ink">{state.catalogInfo.total} productos</strong>{' '}
                  · {state.catalogInfo.sheet}
                </p>
                <p>
                  {state.catalogInfo.source === 'excel-cloud'
                    ? 'Publicado en Sheets'
                    : state.catalogInfo.source === 'sheets'
                      ? 'Sincronizado desde Sheets'
                    : state.catalogInfo.sheet === 'Demo'
                      ? 'Solo local · modo demo'
                      : 'Disponible localmente'}
                  {state.catalogInfo.version ? ` · versión ${state.catalogInfo.version}` : ''}
                  {state.catalogInfo.publishedAt ? ` · ${formatDateTime(state.catalogInfo.publishedAt)}` : ''}
                </p>
                {state.catalogInfo.duplicateSkus?.length ? (
                  <p className="text-warning">
                    {state.catalogInfo.duplicateSkus.length} SKU duplicados detectados en el origen.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void exportLearnedBarcodes()}
                icon={<Download className="h-4 w-4" />}
              >
                Exportar códigos aprendidos
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!canManageConnection(config.role) || !config.apiUrl || config.demo || syncing}
                onClick={() => void publishLearnedBarcodes()}
                icon={<Cloud className="h-4 w-4" />}
              >
                Publicar códigos aprendidos
              </Button>
            </div>
            {catalogHistory.length > 0 ? (
              <div className="rounded-xl border border-line bg-surface-2 p-3.5 lg:p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-muted lg:text-sm">
                    Historial en Sheets
                  </p>
                  <span className="text-xs text-muted lg:text-sm">{catalogHistory.length} versiones</span>
                </div>
                <div className="mt-2.5 space-y-2">
                  {catalogHistory.slice(0, 5).map((entry) => (
                    <div key={entry.historySheet} className="flex items-center gap-2 text-xs lg:text-sm">
                      <span className="min-w-0 flex-1 truncate text-muted">
                        {formatDateTime(entry.publishedAt)} · {entry.total} productos
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!canManageConnection(config.role) || syncing}
                        onClick={() => void restoreCatalogVersion(entry)}
                      >
                        Restaurar
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            icon={<FileJson className="h-4 w-4" />}
            title="Respaldo y datos"
            subtitle="Descarga un respaldo completo o restaura en otro dispositivo."
          />
          <div className="grid gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-4 lg:p-6">
            <Button variant="secondary" onClick={() => void exportBackup()} icon={<ArrowDownToLine className="h-4 w-4" />}>
              Exportar respaldo JSON
            </Button>
            <Button
              variant="secondary"
              onClick={() => fileRef.current?.click()}
              icon={<ArrowUpFromLine className="h-4 w-4" />}
            >
              Restaurar respaldo
            </Button>
            <Button variant="secondary" onClick={() => void startDemo()} icon={<FlaskConical className="h-4 w-4" />}>
              Cargar demo
            </Button>
            <Button variant="danger" onClick={() => void clearData()} icon={<Trash2 className="h-4 w-4" />}>
              Borrar datos locales
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importBackup(file);
              }}
            />
          </div>
          <p className="px-4 pb-4 text-xs leading-relaxed text-muted lg:px-6 lg:pb-6 lg:text-sm">
            El respaldo JSON incluye catálogo, sesiones, lecturas y movimientos. No incluye el token
            de conexión por seguridad. Para respaldar en Google Sheets usa «Archivar» dentro de cada
            sesión.
          </p>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-5">
          <Card>
            <CardHeader
              icon={<Smartphone className="h-4 w-4" />}
              title="Instalar en el móvil o PDA"
              subtitle="Funciona como app, incluso sin señal."
            />
            <div className="space-y-3 p-4 text-xs text-muted lg:p-6 lg:text-[15px]">
              {installed ? (
                <div className="flex items-center gap-2 rounded-xl border border-success/25 bg-success-soft px-3.5 py-2.5 text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
                  <span className="font-semibold">ConteoPro ya está instalado como aplicación.</span>
                </div>
              ) : installPrompt ? (
                <Button block onClick={() => void installApp()} icon={<Download className="h-4 w-4" />}>
                  Instalar ConteoPro
                </Button>
              ) : null}
              <p className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand lg:h-5 lg:w-5" />
                <span>{installHint}</span>
              </p>
              <p className="flex items-start gap-2.5">
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-brand lg:h-5 lg:w-5" />
                <span>
                  La app guarda todo en IndexedDB. Si se corta la red, sigue contando y sincroniza al
                  volver.
                </span>
              </p>
              <p className="flex items-start gap-2.5">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand lg:h-5 lg:w-5" />
                <span>
                  En PDA con lector láser, el campo de escaneo queda enfocado. Si usas teclado en
                  pantalla, activa «Teclado» en la pantalla de conteo.
                </span>
              </p>
              <p className="flex items-start gap-2.5">
                <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-brand lg:h-5 lg:w-5" />
                <span>
                  La cámara requiere HTTPS. Si abres la app en una IP local sin certificado, usa la
                  pistola lectora o ingresa el código manualmente.
                </span>
              </p>
            </div>
          </Card>

          <Card className="border-danger/25">
            <CardHeader
              icon={<Wrench className="h-4 w-4" />}
              title="Mantenimiento"
              subtitle="Herramientas de diagnóstico y reinicio."
            />
            <div className="space-y-3 p-4 lg:p-6">
              <div className="rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs lg:px-4 lg:py-3.5 lg:text-[15px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">Productos en catálogo</span>
                  <span className="tabular text-sm font-bold text-ink lg:text-base">{state.products.length}</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-muted">Sesiones locales</span>
                  <span className="tabular text-sm font-bold text-ink lg:text-base">
                    {state.sessions.filter((session) => !session.deletedAt).length}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-muted">Eventos de conteo</span>
                  <span className="tabular text-sm font-bold text-ink lg:text-base">{state.events.length}</span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-muted">Versión</span>
                  <span className="font-mono text-xs text-muted lg:text-sm">ConteoPro 1.0</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void store.syncCatalog()}
                  disabled={!config.apiUrl || config.demo}
                  icon={<RefreshCw className="h-4 w-4" />}
                >
                  Recargar catálogo
                </Button>
                <Button size="sm" variant="ghost" onClick={() => go('/')}>
                  Volver a conteos
                </Button>
              </div>
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted lg:text-sm">
                <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
                Si el catálogo no se actualiza, revisa que la implementación siga publicada como
                «Cualquier persona» y que el token no haya cambiado.
              </p>
            </div>
          </Card>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface-2/60 px-4 py-3 text-xs text-muted lg:text-sm">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4" /> Los datos viajan por HTTPS y el token se guarda en
            este dispositivo.
          </span>
          <span className={cn('inline-flex items-center gap-1.5', state.online ? 'text-success' : 'text-warning')}>
            {state.online ? <Cloud className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            {state.online ? 'Conectado' : 'Sin conexión'}
          </span>
        </div>
      </div>
    </AppShell>
  );
}
