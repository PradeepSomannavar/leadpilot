import { normalizarTag } from "@/lib/contacts/tag-normalizada";

export function chaveDeComparacaoDeEtiqueta(tag: string): string {
  return tag
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function canonicalTagsDoFunil(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  const raw = settings?.canonical_tags;
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
}

export function etiquetasConhecidas(sources: {
  vocabulario?: readonly string[] | null;
  canonicalTags?: readonly string[] | null;
}): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const source of [sources.vocabulario ?? [], sources.canonicalTags ?? []]) {
    for (const rawLocal of source) {
      const name = rawLocal.trim();
      if (name === "") continue;
      const k = chaveDeComparacaoDeEtiqueta(name);
      if (seenItems.has(k)) continue;
      seenItems.add(k);
      output.push(name);
    }
  }
  return output;
}

export function etiquetaExistentePara(
  known: readonly string[],
  typed: string,
): string | null {
  const k = chaveDeComparacaoDeEtiqueta(typed);
  if (k === "") return null;
  return known.find((t) => chaveDeComparacaoDeEtiqueta(t) === k) ?? null;
}

export function sugestoesDeEtiqueta(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
  limite?: number;
}): string[] {
  const alreadyHas = new Set(args.selecionadas.map(chaveDeComparacaoDeEtiqueta));
  const k = chaveDeComparacaoDeEtiqueta(args.digitado);
  return args.conhecidas
    .filter((t) => {
      const ck = chaveDeComparacaoDeEtiqueta(t);
      if (ck === "" || alreadyHas.has(ck)) return false;
      return k === "" ? true : ck.includes(k);
    })
    .slice(0, args.limite ?? 8);
}

export function opcaoDeCriar(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
}): string | null {
  const k = chaveDeComparacaoDeEtiqueta(args.digitado);
  if (k === "") return null;
  if (etiquetaExistentePara(args.conhecidas, args.digitado) !== null) return null;
  if (args.selecionadas.some((t) => chaveDeComparacaoDeEtiqueta(t) === k)) return null;
  return normalizarTag(args.digitado);
}

export function etiquetaParaGravar(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
}): string | null {
  const k = chaveDeComparacaoDeEtiqueta(args.digitado);
  if (k === "") return null;
  const alreadyHasLocal = new Set(args.selecionadas.map(chaveDeComparacaoDeEtiqueta));
  if (alreadyHasLocal.has(k)) return null;
  const existing = etiquetaExistentePara(args.conhecidas, args.digitado);
  if (existing) return existing;
  return normalizarTag(args.digitado);
}
