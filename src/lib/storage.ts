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
export const DEFAULT_MANIFEST_SENDERS: string[] = [
  'bodegamaquilas@farmaciasknop.cl',
  'recetario1@farmaciasknop.cl',
];
export const DEFAULT_EXPIRY_BRIDGE_URL =
  'https://script.google.com/macros/s/AKfycbwg4ajjgx-fU2pjqY9HPqGMKI08LGtlZRabSfe0ONT1EX64yirG44FM4Oi6NTUTkeAD/exec';
export const DEFAULT_EXPIRY_SPREADSHEET_ID =
  '1a4jGo-7pduH4fue73F_67sQYJS0LJqI7hiXYpyWVA8o';

export function parseManifestSenders(raw: string | string[] | undefined): string[] {
  const tokens = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\s,;]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    const clean = token
      .trim()
      .replace(/^from:/i, '')
      .replace(/[<>'"()]/g, '')
      .toLowerCase();
    if (!clean || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

export function buildGmailManifestQuery(
  senders: string[],
  requireManifestWord = false,
): string {
  const clean = parseManifestSenders(senders);
  if (clean.length === 0) {
    return '(manifiesto OR manifiestos) has:attachment filename:pdf';
  }
  const fromClause =
    clean.length === 1
      ? `from:${clean[0]}`
      : `(${clean.map((email) => `from:${email}`).join(' OR ')})`;
  return requireManifestWord
    ? `${fromClause} (manifiesto OR manifiestos) has:attachment filename:pdf`
    : `${fromClause} has:attachment filename:pdf`;
}

export const DEFAULT_GMAIL_MANIFEST_QUERY = buildGmailManifestQuery(DEFAULT_MANIFEST_SENDERS, false);
export const DEFAULT_KNOP_DISPATCH_SENDER = 'aclientes@knop.cl';
export const DEFAULT_KNOP_DISPATCH_SUBJECT = 'Aviso de despacho de la orden Nro.';

export function buildGmailDispatchQuery(
  orderNumbers?: string[],
  sender = DEFAULT_KNOP_DISPATCH_SENDER,
): string {
  const cleanSender = parseManifestSenders(sender)[0] || DEFAULT_KNOP_DISPATCH_SENDER;
  const cleanOrders = [
    ...new Set(
      (orderNumbers ?? [])
        .map((n) => n.replace(/\D+/g, '').trim())
        .filter((n) => n.length >= 4 && n.length <= 10),
    ),
  ];
  if (cleanOrders.length === 1) {
    return `from:${cleanSender} "${cleanOrders[0]}" has:attachment filename:pdf`;
  }
  if (cleanOrders.length > 1) {
    return `from:${cleanSender} (${cleanOrders.map((n) => `"${n}"`).join(' OR ')}) has:attachment filename:pdf`;
  }
  return `from:${cleanSender} "${DEFAULT_KNOP_DISPATCH_SUBJECT}" has:attachment filename:pdf`;
}
const LEGACY_DEFAULT_GMAIL_QUERY = 'Manifiesto has:attachment filename:pdf';
const PREV_DEFAULT_GMAIL_QUERY =
  '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) (subject:manifiesto OR subject:manifiestos) has:attachment filename:pdf';
const PREV_V2_DEFAULT_GMAIL_QUERY =
  '(from:bodegamaquilas@farmaciasknop.cl OR from:recetario1@farmaciasknop.cl) (manifiesto OR manifiestos) has:attachment filename:pdf';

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
  autoPipelineOnScan: true,
  manifestEmailSenders: [...DEFAULT_MANIFEST_SENDERS],
  manifestRequireWord: false,
  gmailManifestQuery: DEFAULT_GMAIL_MANIFEST_QUERY,
  manifestFilterRecipient: DEFAULT_MANIFEST_FILTER_RECIPIENT,
  manifestFilterCommune: DEFAULT_MANIFEST_FILTER_COMMUNE,
  expiryBridgeEnabled: true,
  expiryBridgeUrl: DEFAULT_EXPIRY_BRIDGE_URL,
  expiryBridgeSpreadsheetId: DEFAULT_EXPIRY_SPREADSHEET_ID,
  expiryBridgeToken: '',
};

export function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    const role = parsed.role === 'supervisor' || parsed.role === 'operator' ? parsed.role : 'admin';
    const rawQuery = parsed.gmailManifestQuery?.trim() ?? '';
    const extractedFromLegacyQuery = rawQuery
      ? parseManifestSenders(
          rawQuery.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [],
        )
      : [];
    const manifestEmailSenders =
      Array.isArray(parsed.manifestEmailSenders)
        ? parseManifestSenders(parsed.manifestEmailSenders)
        : extractedFromLegacyQuery.length > 0
          ? extractedFromLegacyQuery
          : [...DEFAULT_MANIFEST_SENDERS];
    const requireWord = Boolean(parsed.manifestRequireWord);
    const resolvedQuery =
      rawQuery &&
      rawQuery !== LEGACY_DEFAULT_GMAIL_QUERY &&
      rawQuery !== PREV_DEFAULT_GMAIL_QUERY &&
      rawQuery !== PREV_V2_DEFAULT_GMAIL_QUERY &&
      extractedFromLegacyQuery.length === 0
        ? rawQuery
        : buildGmailManifestQuery(manifestEmailSenders, requireWord);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      role,
      // Las configuraciones antiguas podían tener la URL vacía. En ese caso
      // usamos la implementación integrada de ConteoPro.
      apiUrl: parsed.apiUrl?.trim() || DEFAULT_APPS_SCRIPT_URL,
      gmailBridgeUrl: parsed.gmailBridgeUrl?.trim() || DEFAULT_GMAIL_BRIDGE_URL,
      gmailBridgeToken: parsed.gmailBridgeToken?.trim() || DEFAULT_GMAIL_BRIDGE_TOKEN,
      manifestEmailSenders,
      manifestRequireWord: requireWord,
      gmailManifestQuery: resolvedQuery,
      manifestFilterRecipient:
        parsed.manifestFilterRecipient !== undefined
          ? parsed.manifestFilterRecipient
          : DEFAULT_MANIFEST_FILTER_RECIPIENT,
      manifestFilterCommune:
        parsed.manifestFilterCommune !== undefined
          ? parsed.manifestFilterCommune
          : DEFAULT_MANIFEST_FILTER_COMMUNE,
      expiryBridgeEnabled:
        parsed.expiryBridgeEnabled !== undefined ? Boolean(parsed.expiryBridgeEnabled) : true,
      expiryBridgeUrl: parsed.expiryBridgeUrl?.trim() || DEFAULT_EXPIRY_BRIDGE_URL,
      expiryBridgeSpreadsheetId:
        parsed.expiryBridgeSpreadsheetId?.trim() || DEFAULT_EXPIRY_SPREADSHEET_ID,
      expiryBridgeToken: parsed.expiryBridgeToken?.trim() ?? '',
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
