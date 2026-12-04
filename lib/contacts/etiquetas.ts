import { normalizeTag } from "@/lib/contacts/tag-normalizada";

export function tagComparisonKey(tag: string): string {
  return tag
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function canonicalPipelineTags(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  const raw = settings?.canonical_tags;
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
}

export function knownTags(sources: {
  vocabulario?: readonly string[] | null;
  canonicalTags?: readonly string[] | null;
}): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const source of [sources.vocabulario ?? [], sources.canonicalTags ?? []]) {
    for (const rawLocal of source) {
      const name = rawLocal.trim();
      if (name === "") continue;
      const k = tagComparisonKey(name);
      if (seenItems.has(k)) continue;
      seenItems.add(k);
      output.push(name);
    }
  }
  return output;
}

export function existingTagFor(
  known: readonly string[],
  typed: string,
): string | null {
  const k = tagComparisonKey(typed);
  if (k === "") return null;
  return known.find((t) => tagComparisonKey(t) === k) ?? null;
}

export function tagSuggestions(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
  limite?: number;
}): string[] {
  const alreadyHas = new Set(args.selecionadas.map(tagComparisonKey));
  const k = tagComparisonKey(args.digitado);
  return args.conhecidas
    .filter((t) => {
      const ck = tagComparisonKey(t);
      if (ck === "" || alreadyHas.has(ck)) return false;
      return k === "" ? true : ck.includes(k);
    })
    .slice(0, args.limite ?? 8);
}

export function createOption(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
}): string | null {
  const k = tagComparisonKey(args.digitado);
  if (k === "") return null;
  if (existingTagFor(args.conhecidas, args.digitado) !== null) return null;
  if (args.selecionadas.some((t) => tagComparisonKey(t) === k)) return null;
  return normalizeTag(args.digitado);
}

export function tagToWrite(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
}): string | null {
  const k = tagComparisonKey(args.digitado);
  if (k === "") return null;
  const alreadyHasLocal = new Set(args.selecionadas.map(tagComparisonKey));
  if (alreadyHasLocal.has(k)) return null;
  const existing = existingTagFor(args.conhecidas, args.digitado);
  if (existing) return existing;
  return normalizeTag(args.digitado);
}
