/** A aritmética da seleção múltipla no quadro — pura, sem React. */

/** Quanto o lote de UMA chamada à API pode levar (o handler recusa acima de 50). */
export const LEADS_POR_REQUISICAO = 50;

/** Quebra a seleção em lotes do tamanho que a API aceita. */
export function lotesDeIds<T>(ids: readonly T[]): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < ids.length; i += LEADS_POR_REQUISICAO) {
    lotes.push(ids.slice(i, i + LEADS_POR_REQUISICAO));
  }
  return lotes;
}

/** Os ids entre a âncora e o alvo, inclusive, na ordem em que a coluna os mostra. */
export function intervaloDaColuna(
  ordenados: readonly string[],
  ancoraId: string | null,
  alvoId: string,
): string[] {
  const alvo = ordenados.indexOf(alvoId);
  if (alvo < 0) return [];
  const ancora = ancoraId == null ? -1 : ordenados.indexOf(ancoraId);
  if (ancora < 0) return [alvoId];
  const inicio = Math.min(ancora, alvo);
  const fim = Math.max(ancora, alvo);
  return ordenados.slice(inicio, fim + 1);
}
