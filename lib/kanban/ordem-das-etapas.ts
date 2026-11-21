import type { Stage } from "./types";

/** A RÉGUA ÚNICA da ordem das etapas (#3874). */
export function compararEtapasDoFunil(a: Stage, b: Stage): number {
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** As etapas na ordem do funil. Não filtra nada: quem filtra é quem chama. */
export function ordenarEtapasDoFunil<T extends Stage>(etapas: readonly T[]): T[] {
  return [...etapas].sort(compararEtapasDoFunil);
}

/**
 * As etapas que o seletor do card pode oferecer — as MESMAS colunas do quadro,
 * na mesma ordem, sem a etapa em que o negócio já está.
 */
export function etapasParaMover<T extends Stage>(
  etapas: readonly T[],
  etapaAtualId: string | null | undefined,
): T[] {
  return ordenarEtapasDoFunil(etapas).filter(
    (e) => e.id !== etapaAtualId && !e.is_archived,
  );
}
