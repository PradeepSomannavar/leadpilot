

import { hourInTimeZone } from "./relogio";

export interface CampaignPacing {
  intervaloSegundos: number | null;
  janelaInicioHora: number | null;
  janelaFimHora: number | null;
  tetoDiario: number | null;
  tetoHorario: number | null;
}

export interface SendState {

  ultimoEnvio: Date | null;

  enviadasHoje: number;

  enviadasNaUltimaHora: number;
}

export type WaitReason = "intervalo" | "fora_da_janela" | "teto_diario" | "teto_horario";

export type PacingVeto =
  | { pode: true }
  | { pode: false; motivo: WaitReason; detalhe: string };


export { hourInTimeZone as horaLocal };


export function canSendNow(
  pacing: CampaignPacing,
  state: SendState,
  now: Date,
  timezone: string,
): PacingVeto {
  if (pacing.tetoDiario !== null && state.enviadasHoje >= pacing.tetoDiario) {
    return {
      pode: false,
      motivo: "teto_diario",
      detalhe: `The campaign has already sent ${state.enviadasHoje} today, which is its cap.`,
    };
  }

  if (pacing.tetoHorario !== null && state.enviadasNaUltimaHora >= pacing.tetoHorario) {
    return {
      pode: false,
      motivo: "teto_horario",
      detalhe: `The campaign has already sent ${state.enviadasNaUltimaHora} in the last hour, which is its cap.`,
    };
  }

  if (pacing.janelaInicioHora !== null && pacing.janelaFimHora !== null) {
    const time = hourInTimeZone(now, timezone);
    if (time < pacing.janelaInicioHora || time >= pacing.janelaFimHora) {
      return {
        pode: false,
        motivo: "fora_da_janela",
        detalhe: `Outside the campaign's hours (${pacing.janelaInicioHora}h-${pacing.janelaFimHora}h).`,
      };
    }
  }

  if (pacing.intervaloSegundos !== null && state.ultimoEnvio) {
    const elapsed = (now.getTime() - state.ultimoEnvio.getTime()) / 1000;
    if (elapsed < pacing.intervaloSegundos) {
      const missing = Math.ceil(pacing.intervaloSegundos - elapsed);
      return { pode: false, motivo: "intervalo", detalhe: `${missing}s until the next send.` };
    }
  }

  return { pode: true };
}


export function nextAttempt(veto: PacingVeto, now: Date): Date | null {
  if (veto.pode) return null;
  const ms = now.getTime();
  switch (veto.motivo) {
    case "intervalo":


      return new Date(ms + 60_000);
    case "teto_horario":
      return new Date(ms + 10 * 60_000);
    case "fora_da_janela":
    case "teto_diario":
      return new Date(ms + 30 * 60_000);
  }
}
