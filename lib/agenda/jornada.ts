import { availabilityScheduleSchema } from "@/lib/schemas/routing";

import type { JornadaDaAgenda } from "./horarios-livres";

export const RECUSA_PARA_O_CLIENTE =
  "The service hours aren't available yet. Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time.";

export type LeituraDaJornada =
  | {
      ok: true;
      jornada: JornadaDaAgenda;
      fusoSuposto: boolean;
      publicouHorarios: boolean;
    }
  | {
      ok: false;
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

export function lerJornadaDoBanco(databaseSchedule: unknown): LeituraDaJornada {
  if (databaseSchedule === null || databaseSchedule === undefined) {
    return {
      ok: false,
      motivoParaOperador: "hasn't been set up yet. Set it up in Team → Service.",
      motivoParaCliente: RECUSA_PARA_O_CLIENTE,
    };
  }

  const raw = databaseSchedule as { timezone?: unknown };
  const assumedTimezone = typeof raw.timezone !== "string" || raw.timezone.trim() === "";

  const read = availabilityScheduleSchema.safeParse(databaseSchedule);

  if (!read.success) {
    const first = read.error.issues[0];
    const where = first?.path?.length ? ` (em \`${first.path.join(".")}\`)` : "";
    return {
      ok: false,
      motivoParaOperador: `is misconfigured: ${first?.message ?? "formato inesperado"}${where}`,
      motivoParaCliente: RECUSA_PARA_O_CLIENTE,
    };
  }

  return {
    ok: true,
    jornada: { timezone: read.data.timezone, windows: read.data.windows },
    publicouHorarios: read.data.windows.length > 0,
    fusoSuposto: assumedTimezone,
  };
}
