const PIN_UNLOCK_STORAGE_KEY = 'conteopro.pin.unlocked';

type Listener = (unlocked: boolean) => void;
const listeners = new Set<Listener>();

export function isDeviceUnlocked(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(PIN_UNLOCK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function unlockDevice(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(PIN_UNLOCK_STORAGE_KEY, '1');
    }
  } catch {
    /* noop */
  }
  for (const listener of listeners) listener(true);
}

export function lockDevice(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(PIN_UNLOCK_STORAGE_KEY);
    }
  } catch {
    /* noop */
  }
  for (const listener of listeners) listener(false);
}

export function subscribeAuthLock(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
