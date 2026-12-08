
import { timingPlanSchema, type PlannedWait, type TimingPlan } from "./timing-plan";
import { readableDuration } from "./eventos-legiveis";

export type { PlannedWait, TimingPlan };


export function leituraDoPlano(raw: unknown): TimingPlan | null {
  if (raw === null || raw === undefined) return null;
  const parsed = timingPlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (Object.keys(parsed.data.esperas).length === 0) return null;
  return parsed.data;
}

export interface ReadableWait {

  escolhido: string;

  faixa: string;

  motivo: string;

  pedido: string | null;
}


export function describeWait(wait: PlannedWait): ReadableWait {
  return {
    escolhido: readableDuration(wait.escolhido_ms),
    faixa: `your limit: from ${readableDuration(wait.min_ms)} to ${readableDuration(wait.max_ms)}`,
    motivo: wait.motivo,
    pedido: wait.clampado ? readableDuration(wait.proposto_ms) : null,
  };
}
