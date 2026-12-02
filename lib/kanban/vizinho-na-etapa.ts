import type { Lead } from "@/lib/types/leads";
import { midpoint } from "./fractional-indexing";
import { compararNaEtapa } from "./entrada-na-etapa";


type CardInStage = Pick<Lead, "id" | "position_in_stage">;


export function proximoNaEtapaInteira<C extends CardInStage>(
  above: C | null,
  belowVisible: C | null,
  stageWhole: readonly C[] | null,
  draggedId: string,
): C | null {
  if (!stageWhole) return belowVisible;
  const all = stageWhole
    .filter((l) => l.id !== draggedId)
    .sort(compararNaEtapa);
  if (!above) return all[0] ?? null;
  const i = all.findIndex((l) => l.id === above.id);
  if (i < 0) return belowVisible;
  const tied = (l: C) => l.position_in_stage === above.position_in_stage;
  return all.slice(i + 1).find((l) => l.id === belowVisible?.id || !tied(l)) ?? null;
}


export function posicaoNoFimDaEtapa(stage: readonly CardInStage[], leadId: string): number {
  const last = stage.reduce<number | null>(
    (max, l) => (l.id === leadId || (max !== null && max >= l.position_in_stage) ? max : l.position_in_stage),
    null,
  );
  return midpoint(last, null);
}
