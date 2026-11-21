/** O TEMPO QUE A IA ESCOLHEU — o lado da LEITURA do `timing_plan`. */
import { timingPlanSchema, type EsperaPlanejada, type TimingPlan } from "./timing-plan";
import { duracaoLegivel } from "./eventos-legiveis";

export type { EsperaPlanejada, TimingPlan };

/** O plano como a tela o usa, ou `null`. */
export function leituraDoPlano(bruto: unknown): TimingPlan | null {
  if (bruto === null || bruto === undefined) return null;
  const parsed = timingPlanSchema.safeParse(bruto);
  if (!parsed.success) return null;
  if (Object.keys(parsed.data.esperas).length === 0) return null;
  return parsed.data;
}

export interface EsperaLegivel {
  /** Quanto o follow-up vai de fato esperar. */
  escolhido: string;
  /** O intervalo que o dono do fluxo configurou no nó. */
  faixa: string;
  /** A frase curta que o modelo deu — o que transforma telemetria em explicação. */
  motivo: string;
  /**
   * O que a IA PEDIU, quando foi grampeada. `null` quando a escolha coube no
   * intervalo — aí não há diferença a contar.
   */
  pedido: string | null;
}

/** A espera em frases prontas para a tela. */
export function descreveEspera(espera: EsperaPlanejada): EsperaLegivel {
  return {
    escolhido: duracaoLegivel(espera.escolhido_ms),
    faixa: `your limit: from ${duracaoLegivel(espera.min_ms)} to ${duracaoLegivel(espera.max_ms)}`,
    motivo: espera.motivo,
    pedido: espera.clampado ? duracaoLegivel(espera.proposto_ms) : null,
  };
}
