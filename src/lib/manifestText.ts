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
