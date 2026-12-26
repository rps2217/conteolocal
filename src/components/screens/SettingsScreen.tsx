import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Database,
  Download,
  Eye,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FlaskConical,
  KeyRound,
  Link2,
  LockKeyhole,
  Mail,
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
  Unlock,
  UserRound,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { AppShell } from '../AppShell';
import { Card, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Toggle } from '../ui/Toggle';
import { Segmented } from '../ui/Segmented';
import { Badge } from '../ui/Badge';
import { useConfirm } from '../ui/Confirm';
import { AdminPinModal } from '../AdminPinModal';
import { CodeViewerModal } from '../CodeViewerModal';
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
import { copyText, downloadFile, formatDateTime, formatNumber, safeFilename } from '../../lib/format';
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
import { lockDevice } from '../../lib/authLock';
import {
  DEFAULT_ADMIN_PIN,
  DEFAULT_MANIFEST_SENDERS,
  DEFAULT_OPERATOR_PIN,
  buildGmailManifestQuery,
  parseManifestSenders,
  resolveAccessPins,
} from '../../lib/storage';
import type { UserRole } from '../../types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function SettingsScreen() {
  const state = useApp();
  const confirm = useConfirm();
  const { config } = state;
  const { adminPin: effectiveAdminPin, operatorPin: effectiveOperatorPin } = resolveAccessPins(config);
  const isOperator = config.role === 'operator';

  const [draft, setDraft] = useState({
    apiUrl: config.apiUrl,
    token: config.token,
    userName: config.userName,
    role: config.role,
    deviceName: config.deviceName,
    catalogSheet: config.catalogSheet,
    gmailBridgeUrl: config.gmailBridgeUrl ?? '',
    gmailBridgeToken: config.gmailBridgeToken ?? '',
    manifestSendersText: (config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS).join(', '),
    manifestRequireWord: Boolean(config.manifestRequireWord),
    manifestFilterRecipient: config.manifestFilterRecipient ?? '',
    manifestFilterCommune: config.manifestFilterCommune ?? '',
  });
  const [sheets, setSheets] = useState<Array<{ name: string; rows: number }>>([]);
  const [catalogHistory, setCatalogHistory] = useState<CatalogHistoryEntry[]>([]);
  const [testing, setTesting] = useState(false);
  const [testingBridge, setTestingBridge] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState<{
    spreadsheet: string;
    version: string;
    supportsCatalogUpload: boolean;
    catalog: CatalogMeta | null;
  } | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyingScript, setCopyingScript] = useState(false);
  const [copyingBridgeScript, setCopyingBridgeScript] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [viewerModal, setViewerModal] = useState<{
    open: boolean;
    title: string;
    filename: string;
    url: string;
    subtitle?: string;
  } | null>(null);

  const [advancedOpen, setAdvancedOpen] = useState(
    () => !isOperator && (!config.apiUrl || !config.onboarded),
  );
  const [adminUnlocked, setAdminUnlocked] = useState(() => !isOperator);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pendingAdminAction, setPendingAdminAction] = useState<'expand' | 'role' | null>(null);
  const [adminPinDraft, setAdminPinDraft] = useState(effectiveAdminPin);
  const [operatorPinDraft, setOperatorPinDraft] = useState(effectiveOperatorPin);
  const [dangerOpen, setDangerOpen] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const excelRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAdminUnlocked(config.role !== 'operator');
    setDraft((current) => ({ ...current, role: config.role }));
    if (config.role === 'operator') setAdvancedOpen(false);
  }, [config.role]);

  useEffect(() => {
    setDraft((current) => ({
      ...current,
      apiUrl: config.apiUrl,
      token: config.token,
      catalogSheet: config.catalogSheet,
      gmailBridgeUrl: config.gmailBridgeUrl ?? '',
      gmailBridgeToken: config.gmailBridgeToken ?? '',
      manifestSendersText: (config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS).join(', '),
      manifestRequireWord: Boolean(config.manifestRequireWord),
      manifestFilterRecipient: config.manifestFilterRecipient ?? '',
      manifestFilterCommune: config.manifestFilterCommune ?? '',
    }));
  }, [
    config.apiUrl,
    config.token,
    config.catalogSheet,
    config.gmailBridgeUrl,
    config.gmailBridgeToken,
    config.manifestEmailSenders,
    config.manifestRequireWord,
    config.manifestFilterRecipient,
    config.manifestFilterCommune,
  ]);

  useEffect(() => {
    setAdminPinDraft(effectiveAdminPin);
    setOperatorPinDraft(effectiveOperatorPin);
  }, [effectiveAdminPin, effectiveOperatorPin]);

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

  const bridgeScriptUrl = useMemo(() => {
    const base = import.meta.env.BASE_URL ?? '/';
    return `${base}GmailBridge.gs`.replace(/\/+/g, '/').replace(':/', '://');
  }, []);

  const parsedDraftSenders = useMemo(
    () => parseManifestSenders(draft.manifestSendersText),
    [draft.manifestSendersText],
  );
  const currentConfigSenders = useMemo(
    () => parseManifestSenders(config.manifestEmailSenders ?? DEFAULT_MANIFEST_SENDERS),
    [config.manifestEmailSenders],
  );
  const generatedGmailQuery = useMemo(
    () =>
      buildGmailManifestQuery(
        parsedDraftSenders.length > 0 ? parsedDraftSenders : currentConfigSenders,
        draft.manifestRequireWord,
      ),
    [parsedDraftSenders, currentConfigSenders, draft.manifestRequireWord],
  );

  const identityDirty =
    draft.userName.trim() !== config.userName ||
    draft.role !== config.role ||
    draft.deviceName.trim() !== config.deviceName;
  const connectionDirty =
    draft.apiUrl.trim() !== config.apiUrl ||
    draft.token.trim() !== config.token ||
    draft.catalogSheet !== config.catalogSheet;
  const bridgeDirty =
    draft.gmailBridgeUrl.trim() !== (config.gmailBridgeUrl ?? '').trim() ||
    draft.gmailBridgeToken.trim() !== (config.gmailBridgeToken ?? '').trim() ||
    JSON.stringify(parsedDraftSenders) !== JSON.stringify(currentConfigSenders) ||
    draft.manifestRequireWord !== Boolean(config.manifestRequireWord) ||
    draft.manifestFilterRecipient.trim() !== (config.manifestFilterRecipient ?? '').trim() ||
    draft.manifestFilterCommune.trim() !== (config.manifestFilterCommune ?? '').trim();

  const persist = (patch: Partial<typeof draft> = {}) => {
    const next = { ...draft, ...patch };
    const cleanBridgeUrl = next.gmailBridgeUrl.trim().replace(/^['"]+|['"]+$/g, '');
    const cleanBridgeToken = next.gmailBridgeToken
      .trim()
      .replace(/^TOKEN:\s*/i, '')
      .replace(/^['"]+|['"]+$/g, '');
    const nextSenders = parseManifestSenders(next.manifestSendersText);
    const resolvedSenders =
      nextSenders.length > 0 ? nextSenders : currentConfigSenders;
    store.updateConfig({
      apiUrl: next.apiUrl.trim(),
      token: next.token.trim(),
      userName: next.userName.trim(),
      role: next.role,
      deviceName: next.deviceName.trim(),
      catalogSheet: next.catalogSheet,
      gmailBridgeUrl: cleanBridgeUrl,
      gmailBridgeToken: cleanBridgeToken,
      manifestEmailSenders: resolvedSenders,
      manifestRequireWord: next.manifestRequireWord,
      gmailManifestQuery: buildGmailManifestQuery(resolvedSenders, next.manifestRequireWord),
      manifestFilterRecipient: next.manifestFilterRecipient.trim(),
      manifestFilterCommune: next.manifestFilterCommune.trim(),
    });
  };

  const saveManifestBridgeSettings = async () => {
    if (parsedDraftSenders.length === 0) {
      toast.warning(
        'Ingresa al menos un correo válido',
        'Ejemplo: bodegamaquilas@farmaciasknop.cl, recetario1@farmaciasknop.cl',
      );
      return;
    }
    persist();
    const res = await store.saveManifestSenders(parsedDraftSenders, draft.manifestRequireWord);
    toast.success(
      'Configuración de manifiestos guardada',
      res.syncedRemote
        ? `${res.senders.length} remitente(s) guardados en este equipo y sincronizados con Google Sheets.`
        : `${res.senders.length} remitente(s) guardados en este equipo.`,
    );
  };

  const saveIdentity = () => {
    persist();
    toast.success('Preferencias guardadas');
  };

  const toggleAdvanced = () => {
    if (advancedOpen) {
      setAdvancedOpen(false);
      return;
    }
    if (!adminUnlocked) {
      setPendingAdminAction('expand');
      setPinModalOpen(true);
      return;
    }
    setAdvancedOpen(true);
  };

  const requestRoleUnlock = () => {
    if (adminUnlocked) return;
    setPendingAdminAction('role');
    setPinModalOpen(true);
  };

  const saveAccessPins = () => {
    const cleanAdmin = adminPinDraft.replace(/\D/g, '').slice(0, 4);
    const cleanOperator = operatorPinDraft.replace(/\D/g, '').slice(0, 4);
    if (cleanAdmin.length !== 4 || cleanOperator.length !== 4) {
      toast.warning('PIN incompleto', 'Ambos códigos de acceso deben tener 4 dígitos.');
      return;
    }
    if (cleanAdmin === cleanOperator) {
      toast.warning('Códigos iguales', 'El PIN de Administrador y el de Operador deben ser distintos.');
      return;
    }
    store.updateConfig({ adminPin: cleanAdmin, operatorPin: cleanOperator });
    toast.success('Códigos de acceso guardados', 'Se aplicarán en la pantalla de bloqueo.');
  };

  const resetAccessPins = () => {
    setAdminPinDraft(DEFAULT_ADMIN_PIN);
    setOperatorPinDraft(DEFAULT_OPERATOR_PIN);
    store.updateConfig({ adminPin: DEFAULT_ADMIN_PIN, operatorPin: DEFAULT_OPERATOR_PIN });
    toast.info('PINs restaurados', `Admin ${DEFAULT_ADMIN_PIN} · Operador ${DEFAULT_OPERATOR_PIN}`);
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
        // Un backend anterior puede no tener catalog_meta.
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
        !info.supportsCatalogUpload
          ? `${info.spreadsheet} · v${info.version}. Actualiza Code.gs para publicar Excel.`
          : !info.supportsPackages
            ? `${info.spreadsheet} · v${info.version}. Actualiza Code.gs para sincronizar bultos cerrados.`
            : !info.supportsManifests
              ? `${info.spreadsheet} · v${info.version}. Actualiza Code.gs a v1.6.1 para compartir manifiestos en CONTEO_MANIFIESTOS.`
              : `${info.spreadsheet} · v${info.version}`,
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

  const copyBridgeScript = async () => {
    setCopyingBridgeScript(true);
    try {
      const response = await fetch(bridgeScriptUrl);
      if (!response.ok) throw new Error('No se pudo cargar GmailBridge.gs.');
      const copied = await copyText(await response.text());
      if (!copied) throw new Error('El navegador no permitió acceder al portapapeles.');
      toast.success('GmailBridge.gs copiado', 'Pégalo en script.google.com en la cuenta donde llegan los manifiestos.');
    } catch (caught) {
      toast.error('No se pudo copiar GmailBridge.gs', caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCopyingBridgeScript(false);
    }
  };

  const testGmailBridge = async () => {
    if (!canManageConnection(config.role)) {
      toast.error('Permiso insuficiente', 'Solo un administrador o supervisor puede probar esta conexión.');
      return;
    }
    const url = draft.gmailBridgeUrl.trim().replace(/^['"]+|['"]+$/g, '');
    const token = draft.gmailBridgeToken
      .trim()
      .replace(/^TOKEN:\s*/i, '')
      .replace(/^['"]+|['"]+$/g, '');
    if (!url) {
      setBridgeStatus({ tone: 'error', text: 'Pega primero la URL /exec de GmailBridge.gs.' });
      return;
    }
    setBridgeStatus(null);
    setTestingBridge(true);
    try {
      persist();
      const info = await ping({ url, token });
      if (!info.supportsGmailManifests) {
        throw new Error('Esa URL no corresponde a GmailBridge.gs.');
      }
      const ocrSuffix = info.supportsDriveOcr
        ? ' · OCR de Google Drive activo.'
        : ' · Falta activar Drive API (Servicios +) para leer fotos escaneadas.';
      const msg = `${info.name} v${info.version} conectado correctamente${ocrSuffix}`;
      setBridgeStatus({ tone: 'ok', text: msg });
      toast.success('Puente Gmail verificado', msg);
    } catch (caught) {
      const msg = caught instanceof Error ? caught.message : String(caught);
      setBridgeStatus({ tone: 'error', text: msg });
      toast.error('Error al probar GmailBridge', msg);
    } finally {
      setTestingBridge(false);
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
          // La publicación posterior mostrará el error si el backend no tiene catalog_meta.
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
      subtitle="Uso diario del equipo y configuración avanzada"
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

        {/* USO DIARIO */}
        <div className="space-y-4 lg:space-y-5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-muted lg:text-sm">
              Uso diario
            </h2>
            <span className="text-xs text-muted lg:text-sm">
              {formatNumber(state.products.length)} productos en catálogo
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
                <Button size="sm" variant="ghost" onClick={requestRoleUnlock} icon={<Unlock className="h-3.5 w-3.5" />}>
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
                onChange={(theme) => store.updateConfig({ theme })}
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

          <Card>
            <CardHeader
              icon={<SlidersHorizontal className="h-4 w-4" />}
              title="Escaneo y sincronización"
              subtitle="Comportamiento del lector y respaldo en la nube."
              action={
                <Badge
                  tone={state.syncError ? 'danger' : state.online ? 'success' : 'warning'}
                  dot
                >
                  {state.syncError ? 'Con error' : state.online ? 'En línea' : 'Sin conexión'}
                </Badge>
              }
            />
            <div className="grid gap-4 p-4 lg:grid-cols-2 lg:gap-6 lg:p-6">
              <div className="divide-y divide-line">
                <Toggle
                  label="Escaneo continuo"
                  description="Mantiene la cámara abierta para leer varios códigos seguidos."
                  checked={config.continuousScan}
                  onChange={(continuousScan) => store.updateConfig({ continuousScan })}
                  icon={<Eye className="h-4 w-4" />}
                />
                <Toggle
                  label="Modo conteo compacto"
                  description="En móvil prioriza visor, producto activo y ajuste rápido."
                  checked={config.simpleMode}
                  onChange={(simpleMode) => store.updateConfig({ simpleMode })}
                  icon={<ScanLine className="h-4 w-4" />}
                />
                <Toggle
                  label="Pedir cantidad al escanear"
                  description="Abre el teclado tras cada lectura para ingresar bultos o cajas."
                  checked={config.askQuantityOnScan}
                  onChange={(askQuantityOnScan) => store.updateConfig({ askQuantityOnScan })}
                  icon={<SlidersHorizontal className="h-4 w-4" />}
                />
                <Toggle
                  label="Sincronización automática"
                  description="Envía y recibe cambios cada 25 segundos con conexión."
                  checked={config.autoSync}
                  onChange={(autoSync) => store.updateConfig({ autoSync })}
                  icon={<RefreshCw className="h-4 w-4" />}
                />
                <div className="pt-3.5">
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

              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-surface-2 p-4">
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Catálogo</p>
                      <p className="tabular mt-0.5 text-lg font-bold text-ink">{formatNumber(state.products.length)}</p>
                    </div>
                    <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">En cola</p>
                      <p className={cn('tabular mt-0.5 text-lg font-bold', state.outboxCount > 0 ? 'text-warning' : 'text-ink')}>
                        {formatNumber(state.outboxCount)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Sesiones</p>
                      <p className="tabular mt-0.5 text-lg font-bold text-ink">
                        {formatNumber(state.sessions.filter((s) => !s.deletedAt).length)}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-muted lg:text-sm">
                    Última sincronización:{' '}
                    <strong className="text-ink">
                      {state.lastSyncAt ? formatDateTime(state.lastSyncAt) : 'Nunca'}
                    </strong>
                    {state.catalogInfo?.sheet ? ` · ${state.catalogInfo.sheet}` : ''}
                  </p>
                  {state.syncError ? (
                    <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="flex-1">{state.syncError}</span>
                      <button type="button" onClick={() => store.dismissSyncError()} className="font-bold underline">
                        Ocultar
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    onClick={() => void store.syncNow('manual')}
                    disabled={!config.apiUrl || config.demo}
                    icon={<RefreshCw className="h-4 w-4" />}
                  >
                    Sincronizar ahora
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={syncing}
                    onClick={() => void syncCatalog()}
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
                  onClick={() => setInstallOpen((prev) => !prev)}
                  className="flex items-center gap-2 text-xs font-semibold text-ink lg:text-sm"
                >
                  <Smartphone className="h-4 w-4 text-brand" />
                  <span>Instalar en móvil o PDA para uso sin señal</span>
                  {installOpen ? <ChevronUp className="h-4 w-4 text-muted" /> : <ChevronDown className="h-4 w-4 text-muted" />}
                </button>
                {installPrompt ? (
                  <Button size="sm" onClick={() => void installApp()} icon={<Download className="h-4 w-4" />}>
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

        {/* CONFIGURACIÓN AVANZADA / ADMINISTRADOR */}
        <Card className="overflow-hidden">
          <button
            type="button"
            onClick={toggleAdvanced}
            aria-expanded={advancedOpen}
            className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-surface-2/60 lg:px-6 lg:py-5"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink">
                {!adminUnlocked ? (
                  <LockKeyhole className="h-5 w-5 text-brand" />
                ) : (
                  <SlidersHorizontal className="h-5 w-5 text-brand" />
                )}
              </div>
              <div>
                <h2 className="text-sm font-bold tracking-tight text-ink lg:text-base">
                  Configuración avanzada y administrador
                </h2>
                <p className="text-xs text-muted lg:text-sm">
                  Conexión con Google Sheets, manifiestos en Gmail, carga de Excel, códigos de acceso y respaldos.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                tone={adminUnlocked ? 'success' : 'warning'}
                icon={adminUnlocked ? <Unlock className="h-3 w-3" /> : <LockKeyhole className="h-3 w-3" />}
              >
                {adminUnlocked ? 'Admin activo' : 'Con PIN Admin'}
              </Badge>
              {advancedOpen ? (
                <ChevronUp className="h-5 w-5 text-muted" />
              ) : (
                <ChevronDown className="h-5 w-5 text-muted" />
              )}
            </div>
          </button>

          {advancedOpen && adminUnlocked ? (
            <div className="space-y-5 border-t border-line p-4 lg:p-6">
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
                      onClick={resetAccessPins}
                      disabled={adminPinDraft === DEFAULT_ADMIN_PIN && operatorPinDraft === DEFAULT_OPERATOR_PIN}
                    >
                      Restaurar {DEFAULT_ADMIN_PIN} / {DEFAULT_OPERATOR_PIN}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={saveAccessPins}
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
                  <Button size="sm" variant="secondary" onClick={saveIdentity} disabled={!identityDirty} icon={<Save className="h-4 w-4" />}>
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

              {/* Conexión Google Sheets */}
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
                      <Button size="sm" variant="secondary" onClick={() => persist()} disabled={!connectionDirty || !canManageConnection(config.role)} icon={<Save className="h-4 w-4" />}>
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
                        <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink dark:bg-[#101013]">configurar()</code> y publícalo como aplicación web (solo usa permisos de Google Sheets).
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
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setViewerModal({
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

              {/* Manifiestos en Gmail (opcional) */}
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
                        setViewerModal({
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
                      disabled={!canManageConnection(config.role)}
                      onClick={() => void copyBridgeScript()}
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
                  onChange={(gmailManifestsEnabled) =>
                    store.updateConfig({ gmailManifestsEnabled })
                  }
                  icon={<Mail className="h-4 w-4" />}
                />

                {config.gmailManifestsEnabled ? (
                  <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-4">
                    <Toggle
                      label="Auto-importar Gmail al sincronizar (solo PC oficina)"
                      description="En segundo plano busca PDFs nuevos de CorreosChile y los guarda en CONTEO_MANIFIESTOS."
                      checked={Boolean(config.autoImportGmailManifests)}
                      onChange={(autoImportGmailManifests) =>
                        store.updateConfig({ autoImportGmailManifests })
                      }
                      icon={<RefreshCw className="h-4 w-4" />}
                    />

                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        label="URL /exec de GmailBridge.gs"
                        value={draft.gmailBridgeUrl}
                        onChange={(event) =>
                          setDraft((current) => ({ ...current, gmailBridgeUrl: event.target.value }))
                        }
                        disabled={!canManageConnection(config.role)}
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
                        disabled={!canManageConnection(config.role)}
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
                          disabled={!canManageConnection(config.role)}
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
                      disabled={!canManageConnection(config.role)}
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
                        disabled={!canManageConnection(config.role)}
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
                        disabled={!canManageConnection(config.role)}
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
                        disabled={!canManageConnection(config.role)}
                        onClick={() => void testGmailBridge()}
                        icon={<Mail className="h-4 w-4" />}
                      >
                        Probar GmailBridge
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!bridgeDirty || !canManageConnection(config.role)}
                        onClick={() => void saveManifestBridgeSettings()}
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
                        disabled={!canManageConnection(config.role)}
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
                        disabled={!canManageConnection(config.role)}
                        placeholder="Ej. ANTOFAGASTA (vacío = todas)"
                        autoCapitalize="characters"
                        spellCheck={false}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!bridgeDirty || !canManageConnection(config.role)}
                      onClick={() => {
                        persist();
                        toast.success('Filtro de manifiestos guardado');
                      }}
                      icon={<Save className="h-4 w-4" />}
                    >
                      Guardar
                    </Button>
                  </div>
                )}
              </div>

              {/* Catálogo Excel */}
              <div className="space-y-3 border-t border-line pt-5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
                  <FileSpreadsheet className="h-4 w-4 text-brand" />
                  Cargar catálogo desde Excel
                </h3>
                <div className="rounded-xl border border-dashed border-brand/30 bg-brand-soft/50 p-3.5 text-xs text-muted lg:text-sm">
                  Se leen <strong className="text-ink">Código SKU</strong>, <strong className="text-ink">Descripción</strong>, <strong className="text-ink">Proveedor</strong> y <strong className="text-ink">Stock</strong>. Al cargarlo con Google Sheets conectado, se publica automáticamente para los móviles.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    loading={syncing}
                    onClick={() => excelRef.current?.click()}
                    icon={<FileSpreadsheet className="h-4 w-4" />}
                  >
                    Seleccionar archivo Excel
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void exportLearnedBarcodes()} icon={<Download className="h-4 w-4" />}>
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
                  <p className="text-xs text-muted lg:text-sm">
                    Catálogo actual: <strong className="text-ink">{state.catalogInfo.total} productos</strong> · {state.catalogInfo.sheet}
                    {state.catalogInfo.version ? ` · v${state.catalogInfo.version}` : ''}
                    {state.catalogInfo.publishedAt ? ` · ${formatDateTime(state.catalogInfo.publishedAt)}` : ''}
                  </p>
                ) : null}
                {catalogHistory.length > 0 ? (
                  <div className="rounded-xl border border-line bg-surface-2 p-3.5">
                    <p className="text-xs font-bold uppercase tracking-wide text-muted">
                      Historial en Sheets ({catalogHistory.length})
                    </p>
                    <div className="mt-2 space-y-1.5">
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

              {/* Respaldo JSON + zona protegida */}
              <div className="space-y-3 border-t border-line pt-5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink lg:text-base">
                  <FileJson className="h-4 w-4 text-brand" />
                  Respaldo y mantenimiento
                </h3>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => void exportBackup()} icon={<ArrowDownToLine className="h-4 w-4" />}>
                    Exportar respaldo JSON
                  </Button>
                  <Button variant="secondary" onClick={() => fileRef.current?.click()} icon={<ArrowUpFromLine className="h-4 w-4" />}>
                    Restaurar respaldo
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      try {
                        if ('serviceWorker' in navigator) {
                          const regs = await navigator.serviceWorker.getRegistrations();
                          for (const reg of regs) await reg.unregister();
                        }
                        if ('caches' in window) {
                          const keys = await caches.keys();
                          for (const key of keys) await caches.delete(key);
                        }
                      } finally {
                        window.location.reload();
                      }
                    }}
                    icon={<RefreshCw className="h-4 w-4" />}
                  >
                    Limpiar caché y recargar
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

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setDangerOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                    <span>Opciones de reinicio y demo</span>
                    {dangerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {dangerOpen ? (
                    <div className="mt-2.5 flex flex-wrap gap-2 rounded-xl border border-danger/25 bg-danger-soft/30 p-3">
                      {!config.demo ? (
                        <Button size="sm" variant="secondary" onClick={() => void startDemo()} icon={<FlaskConical className="h-4 w-4" />}>
                          Cargar modo demo
                        </Button>
                      ) : null}
                      <Button size="sm" variant="danger" onClick={() => void clearData()} icon={<Trash2 className="h-4 w-4" />}>
                        Borrar datos locales
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface-2/60 px-4 py-3 text-xs text-muted lg:text-sm">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4" /> Los datos viajan por HTTPS y el token se guarda solo en este dispositivo.
          </span>
          <span className={cn('inline-flex items-center gap-1.5', state.online ? 'text-success' : 'text-warning')}>
            {state.online ? <Cloud className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            {state.online ? 'Conectado' : 'Sin conexión'}
          </span>
        </div>
      </div>

      <AdminPinModal
        open={pinModalOpen}
        expectedPin={effectiveAdminPin}
        onClose={() => {
          setPinModalOpen(false);
          setPendingAdminAction(null);
        }}
        onSuccess={() => {
          setAdminUnlocked(true);
          store.updateConfig({ role: 'admin' });
          setDraft((current) => ({ ...current, role: 'admin' }));
          if (pendingAdminAction === 'expand') setAdvancedOpen(true);
          setPendingAdminAction(null);
          toast.success('Modo administrador desbloqueado');
        }}
      />

      {viewerModal ? (
        <CodeViewerModal
          open={viewerModal.open}
          onClose={() => setViewerModal(null)}
          title={viewerModal.title}
          subtitle={viewerModal.subtitle}
          filename={viewerModal.filename}
          url={viewerModal.url}
        />
      ) : null}
    </AppShell>
  );
}
