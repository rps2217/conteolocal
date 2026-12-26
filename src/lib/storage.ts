import type { AppConfig } from '../types';

const CONFIG_KEY = 'conteopro.config.v1';
const DEVICE_KEY = 'conteopro.device.v1';
export const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwfnsmXOv5GOtIRJ8om4UE6VzWY6CJtWuw9BdwSDNMlsJE4NbMEl6Ev5Nd7DqTo6FJ9/exec';
export const DEFAULT_GMAIL_BRIDGE_URL =
  'https://script.google.com/macros/s/AKfycbxGcTS_tJdolxKBSo3W-ooQqI0wbzecl-KCvzolKgeTGDMMqTd4Z62rec3dC7sOxrQ/exec';
export const DEFAULT_GMAIL_BRIDGE_TOKEN = 'DBFNFCQAHHJHEDPKJLBPPCQFGGAKCCRK';
export const DEFAULT_MANIFEST_FILTER_RECIPIENT = 'FARMACIAS KNOP LOCAL 121';
export const DEFAULT_MANIFEST_FILTER_COMMUNE = 'ANTOFAGASTA';
export const DEFAULT_GMAIL_MANIFEST_QUERY =
  '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) (subject:manifiesto OR subject:manifiestos) has:attachment filename:pdf';
const LEGACY_DEFAULT_GMAIL_QUERY = 'Manifiesto has:attachment filename:pdf';

export const DEFAULT_ADMIN_PIN = '2410';
export const DEFAULT_OPERATOR_PIN = '4321';

export function resolveAccessPins(
  config: Pick<AppConfig, 'adminPin' | 'operatorPin'>,
): { adminPin: string; operatorPin: string } {
  const rawAdmin = config.adminPin?.replace(/\D/g, '').trim() ?? '';
  const rawOperator = config.operatorPin?.replace(/\D/g, '').trim() ?? '';
  const adminPin = rawAdmin.length >= 4 ? rawAdmin : DEFAULT_ADMIN_PIN;
  let operatorPin = rawOperator.length >= 4 ? rawOperator : DEFAULT_OPERATOR_PIN;
  if (operatorPin === adminPin) {
    operatorPin = adminPin === DEFAULT_OPERATOR_PIN ? DEFAULT_ADMIN_PIN : DEFAULT_OPERATOR_PIN;
  }
  return { adminPin, operatorPin };
}

export const DEFAULT_CONFIG: AppConfig = {
  apiUrl: DEFAULT_APPS_SCRIPT_URL,
  token: '',
  userName: '',
  role: 'admin',
  deviceName: '',
  theme: 'system',
  sound: true,
  vibrate: true,
  continuousScan: true,
  simpleMode: true,
  askQuantityOnScan: false,
  autoSync: true,
  cameraFacing: 'environment',
  catalogSheet: '',
  demo: false,
  onboarded: false,
  adminPin: '',
  operatorPin: '',
  boxSizeBySku: {},
  blockDuplicatePackages: true,
  packageExpectedByShipment: {},
  gmailManifestsEnabled: true,
  gmailBridgeUrl: DEFAULT_GMAIL_BRIDGE_URL,
  gmailBridgeToken: DEFAULT_GMAIL_BRIDGE_TOKEN,
  autoImportGmailManifests: false,
  gmailManifestQuery: DEFAULT_GMAIL_MANIFEST_QUERY,
  manifestFilterRecipient: DEFAULT_MANIFEST_FILTER_RECIPIENT,
  manifestFilterCommune: DEFAULT_MANIFEST_FILTER_COMMUNE,
};

export function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const role = parsed.role === 'supervisor' || parsed.role === 'operator' ? parsed.role : 'admin';
    const rawQuery = parsed.gmailManifestQuery?.trim() ?? '';
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      role,
      // Las configuraciones antiguas podían tener la URL vacía. En ese caso
      // usamos la implementación integrada de ConteoPro.
      apiUrl: parsed.apiUrl?.trim() || DEFAULT_APPS_SCRIPT_URL,
      gmailBridgeUrl: parsed.gmailBridgeUrl?.trim() || DEFAULT_GMAIL_BRIDGE_URL,
      gmailBridgeToken: parsed.gmailBridgeToken?.trim() || DEFAULT_GMAIL_BRIDGE_TOKEN,
      gmailManifestQuery:
        rawQuery && rawQuery !== LEGACY_DEFAULT_GMAIL_QUERY
          ? rawQuery
          : DEFAULT_GMAIL_MANIFEST_QUERY,
      manifestFilterRecipient:
        parsed.manifestFilterRecipient !== undefined
          ? parsed.manifestFilterRecipient
          : DEFAULT_MANIFEST_FILTER_RECIPIENT,
      manifestFilterCommune:
        parsed.manifestFilterCommune !== undefined
          ? parsed.manifestFilterCommune
          : DEFAULT_MANIFEST_FILTER_COMMUNE,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(config: AppConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // El almacenamiento local puede estar bloqueado (modo privado). La app
    // sigue funcionando durante la sesión actual.
  }
}

export function loadDeviceName(): string {
  try {
    return localStorage.getItem(DEVICE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveDeviceName(name: string): void {
  try {
    localStorage.setItem(DEVICE_KEY, name);
  } catch {
    /* best-effort */
  }
}
