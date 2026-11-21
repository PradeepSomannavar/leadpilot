import type { Lead } from "@/lib/types/leads";
import { midpoint } from "./fractional-indexing";

/** O que a ordem precisa saber de um card: identidade e posição na etapa. */
type CardNaEtapa = Pick<Lead, "id" | "position_in_stage">;

/**
 * A posição de quem ENTRA numa etapa vindo de fora — e o defeito que ela
 * conserta (issue #3461, item 1).
 */
export function posicaoDeEntradaNaEtapa(primeiraPosicaoDaEtapa: number | null): number {
  return midpoint(null, primeiraPosicaoDaEtapa);
}

/**
 * Comparador canônico de cards DENTRO de uma etapa: posição crescente e, no
 * EMPATE, `id`.
 */
export function compararNaEtapa(a: CardNaEtapa, b: CardNaEtapa): number {
  if (a.position_in_stage !== b.position_in_stage) {
    return a.position_in_stage - b.position_in_stage;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * A posição de quem CHEGA à etapa pelo menu ("Mover para…" do card, seletor de
 * etapa do dossiê) — o topo, pela mesma regra do `moveLeadHandler`.
 */
export function posicaoNoTopoDaEtapa(etapa: readonly CardNaEtapa[], leadId: string): number {
  const primeira = etapa.reduce<number | null>(
    (min, l) => (l.id === leadId || (min !== null && min <= l.position_in_stage) ? min : l.position_in_stage),
    null,
  );
  return posicaoDeEntradaNaEtapa(primeira);
}
