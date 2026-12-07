/** Identificadores únicos, códigos de sesión y dispositivo. */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function uid(prefix = ''): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}${raw}`;
}

export function deviceId(): string {
  const key = 'conteopro.device.v1';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = uid('dev_');
    localStorage.setItem(key, created);
    return created;
  } catch {
    return uid('dev_mem_');
  }
}

export function sessionCode(existing: Iterable<string> = []): string {
  const taken = new Set(existing);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let code = '';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    if (!taken.has(code)) return code;
  }
  return uid('').replace(/[^A-Z0-9]/gi, '').slice(0, 7).toUpperCase();
}

export function normalizeJoinCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
