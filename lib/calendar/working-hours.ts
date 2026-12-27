import { availabilityScheduleSchema } from "@/lib/schemas/routing";

import type { CalendarWorkingHours } from "./available-slots";

export const CUSTOMER_REJECTION_MESSAGE =
  "The service hours aren't available yet. Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time.";

export type WorkingHoursRead =
  | {
      ok: true;
      jornada: CalendarWorkingHours;
      fusoSuposto: boolean;
      publicouHorarios: boolean;
    }
  | {
      ok: false;
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

export function readWorkingHoursFromDb(databaseSchedule: unknown): WorkingHoursRead {
  if (databaseSchedule === null || databaseSchedule === undefined) {
    return {
      ok: false,
      motivoParaOperador: "hasn't been set up yet. Set it up in Team → Service.",
      motivoParaCliente: CUSTOMER_REJECTION_MESSAGE,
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
      motivoParaCliente: CUSTOMER_REJECTION_MESSAGE,
    };
  }

  return {
    ok: true,
    jornada: { timezone: read.data.timezone, windows: read.data.windows },
    publicouHorarios: read.data.windows.length > 0,
    fusoSuposto: assumedTimezone,
  };
}
