import {
  CONNECTION_COUNTS_AS_BUSY,
  APPOINTMENT_STATES,
  type ConnectionStatus,
  type ExternalStatus,
} from "./types";

import type { BusyTime } from "./available-slots";

export interface AppointmentRow {
  starts_at: string;
  ends_at: string;
  status: string;
}

export interface ExternalEventRow {
  starts_at: string;
  ends_at: string;
  transparency: string;
  status: string;
  situacaoDaConexao: string;
}

export interface BusyTimes {
  ocupados: BusyTime[];
  fontesDefasadas: ConnectionStatus[];
}

const RELEASE_THE_SLOT = new Set<string>(["cancelled", "no_show"]);

const OCCUPIES_IN_GOOGLE: Record<ExternalStatus, boolean> = {
  confirmed: true,
  tentative: true,
  cancelled: false,
};

function validInterval(isoStart: string, isoEnd: string): BusyTime | null {
  const start = new Date(isoStart);
  const end = new Date(isoEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) return null;
  return { inicio: start, fim: end };
}

export function ownerBusyTimes(
  appointments: AppointmentRow[],
  external: ExternalEventRow[],
): BusyTimes {
  const busy: BusyTime[] = [];
  const stale = new Set<ConnectionStatus>();

  for (const row of appointments) {
    if (RELEASE_THE_SLOT.has(row.status)) continue;
    const interval = validInterval(row.starts_at, row.ends_at);
    if (interval) busy.push(interval);
  }

  for (const row of external) {
    if (row.transparency === "transparent") continue;
    if (OCCUPIES_IN_GOOGLE[row.status as ExternalStatus] === false) continue;
    const interval = validInterval(row.starts_at, row.ends_at);
    if (!interval) continue;

    const status = row.situacaoDaConexao as ConnectionStatus;
    if (CONNECTION_COUNTS_AS_BUSY[status] ?? true) busy.push(interval);
    if (status !== "healthy") {
      stale.add(status);
    }
  }

  return { ocupados: busy, fontesDefasadas: [...stale] };
}

export const BUSY_STATUSES = APPOINTMENT_STATES.filter(
  (s) => !RELEASE_THE_SLOT.has(s),
);

export const FREE_STATUSES = APPOINTMENT_STATES.filter((s) =>
  RELEASE_THE_SLOT.has(s),
);

export interface ConnectionRow {
  status: string;
  last_sync_at: string | null;
}

export function hasNeverReadExternalCalendar(connections: ConnectionRow[]): boolean {
  const live = connections.filter((c) => c.status !== "disconnected");
  if (live.length === 0) return false;
  return live.every((c) => c.last_sync_at === null);
}
