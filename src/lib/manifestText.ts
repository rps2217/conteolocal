export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = globalThis.atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function normalizeManifestMatchText(value?: string): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_,.;:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesFilterField(entryValue: string | undefined, filterValue: string | undefined): boolean {
  const normFilter = normalizeManifestMatchText(filterValue);
  if (!normFilter) return true;
  const normEntry = normalizeManifestMatchText(entryValue);
  if (!normEntry) return false;
  if (` ${normEntry} `.includes(` ${normFilter} `)) return true;

  const entryTokens = normEntry.split(' ').filter(Boolean);
  const filterTokens = normFilter.split(' ').filter(Boolean);
  if (filterTokens.length <= 1) {
    if (/^\d+$/.test(normFilter)) return entryTokens.includes(normFilter);
    return normEntry.includes(normFilter);
  }

  const hasKnopAndNumber =
    filterTokens.includes('knop') && filterTokens.some((tok) => /^\d+$/.test(tok));

  for (const token of filterTokens) {
    if (hasKnopAndNumber && token === 'local') {
      continue;
    }
    if (/^\d+$/.test(token)) {
      if (!entryTokens.includes(token)) return false;
      continue;
    }
    if (token === 'farmacias' || token === 'farmacia') {
      const hasFarmacia = entryTokens.some(
        (et) => et === 'farmacia' || et === 'farmacias',
      );
      if (!hasFarmacia) return false;
      continue;
    }
    const found = entryTokens.some((et) => et === token || et.includes(token));
    if (!found) return false;
  }

  return true;
}

export function matchesManifestTarget(
  entry: { recipient?: string; commune?: string },
  recipientFilter?: string,
  communeFilter?: string,
): boolean {
  return (
    matchesFilterField(entry.recipient, recipientFilter) &&
    matchesFilterField(entry.commune, communeFilter)
  );
}

const SPANISH_MONTHS: Record<string, number> = {
  ene: 1,
  enero: 1,
  feb: 2,
  febrero: 2,
  mar: 3,
  marzo: 3,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  junio: 6,
  jul: 7,
  julio: 7,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  set: 9,
  septiembre: 9,
  oct: 10,
  octubre: 10,
  nov: 11,
  noviembre: 11,
  dic: 12,
  diciembre: 12,
};

function toValidDateMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  if (fullYear < 1990 || fullYear > 2100) return null;
  const d = new Date(fullYear, month - 1, day, hour, minute, second);
  if (d.getFullYear() !== fullYear || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d.getTime();
}

export function parseManifestDateMs(value?: string): number | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;

  // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY (opcional HH:mm[:ss])
  const dmy = raw.match(
    /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (dmy) {
    return toValidDateMs(
      Number(dmy[3]),
      Number(dmy[2]),
      Number(dmy[1]),
      dmy[4] ? Number(dmy[4]) : 0,
      dmy[5] ? Number(dmy[5]) : 0,
      dmy[6] ? Number(dmy[6]) : 0,
    );
  }

  // YYYY-MM-DD / YYYY/MM/DD (con o sin hora o sufijo ISO)
  const ymd = raw.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (ymd) {
    return toValidDateMs(
      Number(ymd[1]),
      Number(ymd[2]),
      Number(ymd[3]),
      ymd[4] ? Number(ymd[4]) : 0,
      ymd[5] ? Number(ymd[5]) : 0,
      ymd[6] ? Number(ymd[6]) : 0,
    );
  }

  // Ej: "16 dic 2026" o "16-dic-2026"
  const norm = normalizeManifestMatchText(raw);
  const textual = norm.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{2,4})$/);
  if (textual) {
    const month = SPANISH_MONTHS[textual[2]];
    if (month) {
      return toValidDateMs(Number(textual[3]), month, Number(textual[1]));
    }
  }

  return null;
}

export function compareManifestGroupsByDate(
  a: { manifestDate?: string; importedAt: number },
  b: { manifestDate?: string; importedAt: number },
): number {
  const aKey = parseManifestDateMs(a.manifestDate) ?? a.importedAt;
  const bKey = parseManifestDateMs(b.manifestDate) ?? b.importedAt;
  if (bKey !== aKey) return bKey - aKey;
  return b.importedAt - a.importedAt;
}

