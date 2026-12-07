import type { AppConfig } from '../types';

const CONFIG_KEY = 'conteopro.config.v1';
const DEVICE_KEY = 'conteopro.device.v1';

export const DEFAULT_CONFIG: AppConfig = {
  apiUrl: '',
  token: '',
  userName: '',
  deviceName: '',
  theme: 'system',
  sound: true,
  vibrate: true,
  continuousScan: true,
  autoSync: true,
  cameraFacing: 'environment',
  catalogSheet: '',
  demo: false,
  onboarded: false,
};

export function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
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
