
export const MAX_ADDRESS_LENGTH = 300;
export const MAX_LIST_SIZE = 30;

export function normalizeAddress(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function isKnownAddress(list: readonly string[], candidate: string): boolean {
  const n = normalizeAddress(candidate).toLowerCase();
  if (n.length === 0) return false;
  return list.some((item) => normalizeAddress(item).toLowerCase() === n);
}

export function mergeAddresses(
  saved: readonly string[],
  used: readonly string[],
  q = "",
): string[] {
  const term = normalizeAddress(q).toLowerCase();
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of [...saved, ...used]) {
    const n = normalizeAddress(raw);
    if (n.length === 0) continue;
    const key = n.toLowerCase();
    if (seen.has(key)) continue;
    if (term.length > 0 && !key.includes(term)) continue;
    seen.add(key);
    output.push(n);
    if (output.length >= MAX_LIST_SIZE) break;
  }
  return output;
}

export function canSaveAddress(known: readonly string[], entered: string): boolean {
  const n = normalizeAddress(entered);
  return n.length > 0 && n.length <= MAX_ADDRESS_LENGTH && !isKnownAddress(known, n);
}
