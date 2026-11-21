/** O ritmo PRÓPRIO da campanha, por cima do ritmo do canal. */

import { horaNoFuso } from "./relogio";

export interface RitmoDaCampanha {
  intervaloSegundos: number | null;
  janelaInicioHora: number | null;
  janelaFimHora: number | null;
  tetoDiario: number | null;
  tetoHorario: number | null;
}

export interface EstadoDoEnvio {
  /** Quando a ÚLTIMA mensagem desta campanha saiu. `null` = nenhuma ainda. */
  ultimoEnvio: Date | null;
  /** Quantas desta campanha já saíram no dia local de hoje. */
  enviadasHoje: number;
  /** Quantas desta campanha saíram na última hora corrida. */
  enviadasNaUltimaHora: number;
}

export type MotivoDeEspera = "intervalo" | "fora_da_janela" | "teto_diario" | "teto_horario";

export type VetoDeRitmo =
  | { pode: true }
  | { pode: false; motivo: MotivoDeEspera; detalhe: string };

/** A hora local (0-23) do instante, no fuso dado. Reexportada por conveniência. */
export { horaNoFuso as horaLocal };

/** Pode mandar agora? */
export function podeMandarAgora(
  ritmo: RitmoDaCampanha,
  estado: EstadoDoEnvio,
  agora: Date,
  fuso: string,
): VetoDeRitmo {
  if (ritmo.tetoDiario !== null && estado.enviadasHoje >= ritmo.tetoDiario) {
    return {
      pode: false,
      motivo: "teto_diario",
      detalhe: `The campaign has already sent ${estado.enviadasHoje} today, which is its cap.`,
    };
  }

  if (ritmo.tetoHorario !== null && estado.enviadasNaUltimaHora >= ritmo.tetoHorario) {
    return {
      pode: false,
      motivo: "teto_horario",
      detalhe: `The campaign has already sent ${estado.enviadasNaUltimaHora} in the last hour, which is its cap.`,
    };
  }

  if (ritmo.janelaInicioHora !== null && ritmo.janelaFimHora !== null) {
    const hora = horaNoFuso(agora, fuso);
    if (hora < ritmo.janelaInicioHora || hora >= ritmo.janelaFimHora) {
      return {
        pode: false,
        motivo: "fora_da_janela",
        detalhe: `Outside the campaign's hours (${ritmo.janelaInicioHora}h-${ritmo.janelaFimHora}h).`,
      };
    }
  }

  if (ritmo.intervaloSegundos !== null && estado.ultimoEnvio) {
    const decorrido = (agora.getTime() - estado.ultimoEnvio.getTime()) / 1000;
    if (decorrido < ritmo.intervaloSegundos) {
      const faltam = Math.ceil(ritmo.intervaloSegundos - decorrido);
      return { pode: false, motivo: "intervalo", detalhe: `${faltam}s until the next send.` };
    }
  }

  return { pode: true };
}

/** Quando faz sentido tentar de novo — o `next_attempt_at` do destinatário. */
export function proximaTentativa(veto: VetoDeRitmo, agora: Date): Date | null {
  if (veto.pode) return null;
  const ms = agora.getTime();
  switch (veto.motivo) {
    case "intervalo":
      // O detalhe carrega os segundos que faltam; reconstruí-los seria duplicar
      // a conta. Um minuto é o grão do cron — abaixo disso não há ganho.
      return new Date(ms + 60_000);
    case "teto_horario":
      return new Date(ms + 10 * 60_000);
    case "fora_da_janela":
    case "teto_diario":
      return new Date(ms + 30 * 60_000);
  }
}
