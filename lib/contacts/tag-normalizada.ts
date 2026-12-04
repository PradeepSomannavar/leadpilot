export const TAMANHO_MAXIMO_DA_TAG = 40;

export function normalizarTag(raw: string): string {
  return raw.trim().toLowerCase().slice(0, TAMANHO_MAXIMO_DA_TAG);
}

export function normalizarTags(rawItems: readonly string[]): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const rawLocal of rawItems) {
    const tag = normalizarTag(rawLocal);
    if (tag === "" || seenItems.has(tag)) continue;
    seenItems.add(tag);
    output.push(tag);
  }
  return output;
}
