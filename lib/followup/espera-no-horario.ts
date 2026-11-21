import {
  lerJanelaDeAtendimento,
  msAteAJanelaAbrir,
  type JanelaDeAtendimento,
} from "@/lib/agent-engine/agent/janela-de-atendimento";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

/** A ESPERA QUE SÓ TERMINA EM HORÁRIO COMERCIAL (`wait.ate_o_horario`). */
export interface HorarioDaEspera {
  /** `HH:MM` local. */
  start: string;
  /** `HH:MM` local, maior que `start` (janela que vira a meia-noite não é suportada). */
  end: string;
  /** 0=domingo … 6=sábado. */
  weekdays: number[];
}

/** A janela que a espera obedece, ou `null` quando não há horário (ou ele não dá para obedecer). */
export function janelaDaEspera(
  horario: HorarioDaEspera | undefined,
  fuso: string | null | undefined,
): JanelaDeAtendimento | null {
  if (!horario) return null;
  return lerJanelaDeAtendimento({
    filters: {
      business_hours: {
        timezone: fusoUtilizavel(fuso),
        start: horario.start,
        end: horario.end,
        weekdays: horario.weekdays,
      },
    },
  });
}

/** O primeiro instante, a partir de `instante`, em que o horário está aberto: */
export function primeiroInstanteNoHorario(instante: Date, janela: JanelaDeAtendimento | null): Date {
  if (janela === null) return instante;
  const falta = msAteAJanelaAbrir(janela, instante);
  return falta === null ? instante : new Date(instante.getTime() + falta);
}

/** O publish usa isto: o horário escrito no nó dá para obedecer? (o fuso não entra: é o da organização) */
export function horarioDaEsperaValido(horario: HorarioDaEspera): boolean {
  return janelaDaEspera(horario, "UTC") !== null;
}
