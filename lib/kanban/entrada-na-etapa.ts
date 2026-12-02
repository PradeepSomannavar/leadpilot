import type { Lead } from "@/lib/types/leads";
import { midpoint } from "./fractional-indexing";


type CardInStage = Pick<Lead, "id" | "position_in_stage">;


export function posicaoDeEntradaNaEtapa(firstPositionOfStage: number | null): number {
  return midpoint(null, firstPositionOfStage);
}


export function compararNaEtapa(a: CardInStage, b: CardInStage): number {
  if (a.position_in_stage !== b.position_in_stage) {
    return a.position_in_stage - b.position_in_stage;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}


export function posicaoNoTopoDaEtapa(stage: readonly CardInStage[], leadId: string): number {
  const first = stage.reduce<number | null>(
    (min, l) => (l.id === leadId || (min !== null && min <= l.position_in_stage) ? min : l.position_in_stage),
    null,
  );
  return posicaoDeEntradaNaEtapa(first);
}
