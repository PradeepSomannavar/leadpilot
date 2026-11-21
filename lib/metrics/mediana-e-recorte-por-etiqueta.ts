/** A MEDIANA da 1ª resposta humana e o RECORTE por ETIQUETA DO CONTATO (issue #3212). */

/**
 * A etiqueta como o recorte a entende: sem espaços nas pontas e sem a string
 * vazia. `null` = sem recorte (nenhuma conversa sai da conta).
 */
export function normalizarEtiqueta(bruta: string | null | undefined): string | null {
  if (typeof bruta !== "string") return null;
  const limpa = bruta.trim();
  return limpa === "" ? null : limpa;
}

/**
 * O contato carrega a etiqueta pedida? O par TS do `exists (... lower(btrim(t)) =
 * lower(btrim(p_excluir_etiqueta)))` da RPC — inclusive no não-caso:
 */
export function contatoCarregaEtiqueta(
  tags: readonly string[] | null | undefined,
  etiqueta: string | null | undefined,
): boolean {
  const alvo = normalizarEtiqueta(etiqueta);
  if (alvo === null || !Array.isArray(tags)) return false;
  const procurada = alvo.toLowerCase();
  return tags.some(
    (tag) => typeof tag === "string" && tag.trim().toLowerCase() === procurada,
  );
}

/** A MEDIANA de uma amostra de durações em segundos. */
export function mediana(amostra: readonly number[]): number | null {
  if (!Array.isArray(amostra) || amostra.length === 0) return null;
  const ordenada = [...amostra].sort((a, b) => a - b);
  const meio = Math.floor(ordenada.length / 2);
  if (ordenada.length % 2 === 1) return ordenada[meio]!;
  return (ordenada[meio - 1]! + ordenada[meio]!) / 2;
}
