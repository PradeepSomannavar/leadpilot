import { channelDisabled } from "@/lib/channels/desativado";

export type ScheduleStatus = "scheduled" | "running" | "done" | "cancelled";

export type PauseSchedule = {
  starts_at: string;
  ends_at: string;
  status: ScheduleStatus | string;
};

export type ScheduleAction =
  | "aguardando"
  | "pausar"
  | "retomar"
  | "nada"
  | "expirada";

const instantOf = (value: string | Date): number =>
  value instanceof Date ? value.getTime() : new Date(value).getTime();

export function scheduleAction(calendar: PauseSchedule, now: Date): ScheduleAction {
  const start = instantOf(calendar.starts_at);
  const end = instantOf(calendar.ends_at);
  const t = now.getTime();

  if (calendar.status === "cancelled" || calendar.status === "done") return "nada";

  if (calendar.status === "running") {
    return t < end ? "nada" : "retomar";
  }

  if (t < start) return "aguardando";
  if (t < end) return "pausar";
  return "expirada";
}

export function channelEligibleForPause(metadata: unknown): boolean {
  return !channelDisabled(metadata);
}

export function channelEligibleForResume(metadata: unknown, calendarId: string): boolean {
  if (!channelDisabled(metadata)) return false;
  const m = (metadata ?? {}) as Record<string, unknown>;
  if (m.disabled_by !== "schedule") return false;
  return m.disabled_schedule_id === calendarId;
}

export function windowInheritingPause<
  T extends PauseSchedule & { id: string; organization_id: string; channel_session_id: string | null },
>(calendarLocal: T, channelId: string, liveItems: readonly T[], nowLocal: Date): T | undefined {
  const t = nowLocal.getTime();
  return liveItems.find(
    (other) =>
      other.id !== calendarLocal.id &&
      other.organization_id === calendarLocal.organization_id &&
      (other.channel_session_id === null || other.channel_session_id === channelId) &&
      (other.status === "scheduled" || other.status === "running") &&
      instantOf(other.starts_at) <= t &&
      t < instantOf(other.ends_at),
  );
}
