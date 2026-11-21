/**
 * AS ETIQUETAS DO CONTATO — a comparação, o vocabulário e o autocompletar que a
 * ficha do contato oferece (issue #2732).
 */
import { normalizarTag } from "@/lib/contacts/tag-normalizada";

/** A chave de comparação: sem caixa e sem acento. */
export function chaveDeComparacaoDeEtiqueta(tag: string): string {
  return tag
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * As `canonical_tags` do funil — a MESMA leitura do card do Kanban
 * (`components/kanban/KanbanBoard`): só strings, nunca inventa campo.
 */
export function canonicalTagsDoFunil(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  const raw = settings?.canonical_tags;
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
}

/**
 * A união do vocabulário da organização com as `canonical_tags` do funil, sem
 * repetir pela chave de comparação.
 */
export function etiquetasConhecidas(fontes: {
  vocabulario?: readonly string[] | null;
  canonicalTags?: readonly string[] | null;
}): string[] {
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const fonte of [fontes.vocabulario ?? [], fontes.canonicalTags ?? []]) {
    for (const crua of fonte) {
      const nome = crua.trim();
      if (nome === "") continue;
      const k = chaveDeComparacaoDeEtiqueta(nome);
      if (vistas.has(k)) continue;
      vistas.add(k);
      saida.push(nome);
    }
  }
  return saida;
}

/**
 * A etiqueta CONHECIDA que casa com o texto digitado, ou `null` quando o texto
 * é novo. É o coração do critério "gravar reusa a etiqueta existente":
 */
export function etiquetaExistentePara(
  conhecidas: readonly string[],
  digitado: string,
): string | null {
  const k = chaveDeComparacaoDeEtiqueta(digitado);
  if (k === "") return null;
  return conhecidas.find((t) => chaveDeComparacaoDeEtiqueta(t) === k) ?? null;
}

/** As sugestões do autocompletar para o texto digitado. */
export function sugestoesDeEtiqueta(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
  limite?: number;
}): string[] {
  const jaTem = new Set(args.selecionadas.map(chaveDeComparacaoDeEtiqueta));
  const k = chaveDeComparacaoDeEtiqueta(args.digitado);
  return args.conhecidas
    .filter((t) => {
      const ck = chaveDeComparacaoDeEtiqueta(t);
      if (ck === "" || jaTem.has(ck)) return false;
      return k === "" ? true : ck.includes(k);
    })
    .slice(0, args.limite ?? 8);
}

/**
 * O rótulo da etiqueta NOVA que a opção "Criar «…»" oferece, ou `null` quando
 * não há o que criar (#3180, critério 3).
 */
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

/** O que o campo deve gravar para um texto digitado, ou `null` se nada. */
export function etiquetaParaGravar(args: {
  conhecidas: readonly string[];
  selecionadas: readonly string[];
  digitado: string;
}): string | null {
  const k = chaveDeComparacaoDeEtiqueta(args.digitado);
  if (k === "") return null;
  const jaTem = new Set(args.selecionadas.map(chaveDeComparacaoDeEtiqueta));
  if (jaTem.has(k)) return null;
  const existente = etiquetaExistentePara(args.conhecidas, args.digitado);
  if (existente) return existente;
  // A grafia de uma etiqueta NOVA passa pela régua do banco (a mesma do PATCH):
  // o que o autocompletar cria é o que o filtro `?tag=` casa.
  return normalizarTag(args.digitado);
}
