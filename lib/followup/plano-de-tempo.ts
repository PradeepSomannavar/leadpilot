
import { timingPlanSchema, type EsperaPlanejada, type TimingPlan } from "./timing-plan";
import { duracaoLegivel } from "./eventos-legiveis";

export type { EsperaPlanejada, TimingPlan };


export function leituraDoPlano(raw: unknown): TimingPlan | null {
  if (raw === null || raw === undefined) return null;
  const parsed = timingPlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (Object.keys(parsed.data.esperas).length === 0) return null;
  return parsed.data;
}

export interface EsperaLegivel {

  escolhido: string;

  faixa: string;

  motivo: string;

  pedido: string | null;
}


export function descreveEspera(wait: EsperaPlanejada): EsperaLegivel {
  return {
    escolhido: duracaoLegivel(wait.escolhido_ms),
    faixa: `your limit: from ${duracaoLegivel(wait.min_ms)} to ${duracaoLegivel(wait.max_ms)}`,
    motivo: wait.motivo,
    pedido: wait.clampado ? duracaoLegivel(wait.proposto_ms) : null,
  };
}
