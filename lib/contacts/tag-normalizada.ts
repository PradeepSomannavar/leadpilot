export const MAX_TAG_SIZE = 40;

export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase().slice(0, MAX_TAG_SIZE);
}

export function normalizeTags(rawItems: readonly string[]): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const rawLocal of rawItems) {
    const tag = normalizeTag(rawLocal);
    if (tag === "" || seenItems.has(tag)) continue;
    seenItems.add(tag);
    output.push(tag);
  }
  return output;
}
