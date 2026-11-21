/** A ORDEM DA RESPOSTA RÁPIDA — a conta que a rota e a tela compartilham (#3244). */

/** O passo entre duas posições — o mesmo `STEP` de `lib/kanban/fractional-indexing.ts`. */
export const PASSO_DA_ORDEM = 1000;

/** A posição de quem se solta ENTRE `anterior` e `proxima`. */
export function posicaoEntre(anterior: number | null, proxima: number | null): number | null {
  if (anterior === null && proxima === null) return PASSO_DA_ORDEM;
  if (anterior === null) return proxima! - PASSO_DA_ORDEM;
  if (proxima === null) return anterior + PASSO_DA_ORDEM;
  if (anterior >= proxima) return null;
  const media = (anterior + proxima) / 2;
  // A média tem de caber ESTRITAMENTE entre as duas: com `anterior` e `proxima`
  // colados no último bit do double, `(a + b) / 2` arredonda para um dos dois.
  if (media <= anterior || media >= proxima) return null;
  return media;
}

/**
 * A posição de quem está no índice `i` da lista RE-NUMERADA — quando a média não
 * existe, a lista visível inteira ganha posições espaçadas e na ordem pedida.
 */
export function ordemDaRenumeracao(indice: number): number {
  return (indice + 1) * PASSO_DA_ORDEM;
}
