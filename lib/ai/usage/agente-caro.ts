
import { LIMITE_DE_ENTRADA_EM_TOKENS } from "@/lib/ai/custo-escalonado";


export const FATIA_DE_CHAMADAS_QUE_AVISA = 0.2;


export const MINIMO_DE_CHAMADAS_MEDIDAS = 20;

export interface MedidaDeTurnos {

  chamadas: number;

  acima_do_limite: number;
}

export interface AvisoDeContextoCaro {

  medido: boolean;
  chamadas: number;
  acima_do_limite: number;

  fatia: number;

  percentual: number;
  avisa: boolean;
}

const WITHOUT_MEASUREMENT: AvisoDeContextoCaro = {
  medido: false,
  chamadas: 0,
  acima_do_limite: 0,
  fatia: 0,
  percentual: 0,
  avisa: false,
};

export function avaliarContextoCaro(measurement: MedidaDeTurnos | null): AvisoDeContextoCaro {
  if (!measurement) return WITHOUT_MEASUREMENT;
  const calls = Math.max(0, measurement.chamadas);
  const above = Math.min(calls, Math.max(0, measurement.acima_do_limite));
  const share = calls > 0 ? above / calls : 0;
  const measured = calls >= MINIMO_DE_CHAMADAS_MEDIDAS;
  return {
    medido: measured,
    chamadas: calls,
    acima_do_limite: above,
    fatia: share,
    percentual: Math.round(share * 100),
    avisa: measured && share > FATIA_DE_CHAMADAS_QUE_AVISA,
  };
}


export const PROPOSITOS_DE_TURNO = ["agent_turn", "followup_turn"] as const;


export const LIMITE_DE_TOKENS_DE_ENTRADA = LIMITE_DE_ENTRADA_EM_TOKENS;
