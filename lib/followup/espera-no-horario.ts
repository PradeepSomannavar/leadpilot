import {
  readCustomerServiceWindow,
  msUntilWindowOpens,
  type CustomerServiceWindow,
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
): CustomerServiceWindow | null {
  if (!time) return null;
  return readCustomerServiceWindow({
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


export function primeiroInstanteNoHorario(instant: Date, window: CustomerServiceWindow | null): Date {
  if (window === null) return instant;
  const missing = msUntilWindowOpens(window, instant);
  return missing === null ? instant : new Date(instant.getTime() + missing);
}


export function horarioDaEsperaValido(timeLocal: HorarioDaEspera): boolean {
  return janelaDaEspera(timeLocal, "UTC") !== null;
}
