import {
  lerJanelaDeAtendimento,
  msAteAJanelaAbrir,
  type JanelaDeAtendimento,
} from "@/lib/agent-engine/agent/janela-de-atendimento";
import { fusoUtilizavel } from "@/lib/tempo/fusos";


export interface HorarioDaEspera {
  /** `HH:MM` local. */
  start: string;

  end: string;

  weekdays: number[];
}


export function janelaDaEspera(
  time: HorarioDaEspera | undefined,
  timeZone: string | null | undefined,
): JanelaDeAtendimento | null {
  if (!time) return null;
  return lerJanelaDeAtendimento({
    filters: {
      business_hours: {
        timezone: fusoUtilizavel(timeZone),
        start: time.start,
        end: time.end,
        weekdays: time.weekdays,
      },
    },
  });
}


export function primeiroInstanteNoHorario(instant: Date, window: JanelaDeAtendimento | null): Date {
  if (window === null) return instant;
  const missing = msAteAJanelaAbrir(window, instant);
  return missing === null ? instant : new Date(instant.getTime() + missing);
}


export function horarioDaEsperaValido(timeLocal: HorarioDaEspera): boolean {
  return janelaDaEspera(timeLocal, "UTC") !== null;
}
