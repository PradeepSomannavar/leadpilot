
import { INPUT_TOKEN_THRESHOLD } from "@/lib/ai/custo-escalonado";


export const CALL_SHARE_NOTICE_THRESHOLD = 0.2;


export const MIN_MEASURED_CALLS = 20;

export interface TurnMeasurement {

  chamadas: number;

  acima_do_limite: number;
}

export interface ExpensiveContextNotice {

  medido: boolean;
  chamadas: number;
  acima_do_limite: number;

  fatia: number;

  percentual: number;
  avisa: boolean;
}

const WITHOUT_MEASUREMENT: ExpensiveContextNotice = {
  medido: false,
  chamadas: 0,
  acima_do_limite: 0,
  fatia: 0,
  percentual: 0,
  avisa: false,
};

export function evaluateExpensiveContext(measurement: TurnMeasurement | null): ExpensiveContextNotice {
  if (!measurement) return WITHOUT_MEASUREMENT;
  const calls = Math.max(0, measurement.chamadas);
  const above = Math.min(calls, Math.max(0, measurement.acima_do_limite));
  const share = calls > 0 ? above / calls : 0;
  const measured = calls >= MIN_MEASURED_CALLS;
  return {
    medido: measured,
    chamadas: calls,
    acima_do_limite: above,
    fatia: share,
    percentual: Math.round(share * 100),
    avisa: measured && share > CALL_SHARE_NOTICE_THRESHOLD,
  };
}


export const TURN_PURPOSES = ["agent_turn", "followup_turn"] as const;


export const INPUT_TOKEN_LIMIT = INPUT_TOKEN_THRESHOLD;
