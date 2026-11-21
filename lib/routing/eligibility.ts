/** Elegibilidade de atendente para roteamento (spec 13 §5). */
import type { AvailabilitySchedule } from "@/lib/schemas/routing";

/**
 * Status de conversa que contam como "carga" do atendente (aberta atribuída);
 * resolved/closed/archived não. Fonte única:
 */
export const OPEN_LOAD_STATUSES = ["open", "pending", "claimed", "ai_handling"] as const;

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Momento local (dow 0-6 + "HH:MM") de `now` no timezone dado. tz-aware via
 * Intl (stdlib, sem dependência) — respeita DST do fuso.
 */
export function localMoment(now: Date, timezone: string): { dow: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dow = WEEKDAY_INDEX[get("weekday")] ?? 0;
  const hhmm = `${get("hour")}:${get("minute")}`;
  return { dow, hhmm };
}

/**
 * `now` cai dentro de alguma janela do schedule?
 * `windows` vazio (default do DB `{}`) = sem restrição de horário ⇒ true (24/7) …
 */
export function isWithinSchedule(
  schedule: Pick<AvailabilitySchedule, "timezone" | "windows"> | null | undefined,
  now: Date,
): boolean {
  const windows = schedule?.windows ?? [];
  if (windows.length === 0) return true;
  const timezone = schedule?.timezone || "America/Sao_Paulo";
  const { dow, hhmm } = localMoment(now, timezone);
  return windows.some((w) => w.dow === dow && hhmm >= w.start && hhmm < w.end);
}

/** O atendente está de plantão NESTE instante? */
export function estaDePlantao(
  input: { isAvailable: boolean; schedule?: Pick<AvailabilitySchedule, "timezone" | "windows"> | null },
  now: Date,
): boolean {
  return input.isAvailable && isWithinSchedule(input.schedule ?? null, now);
}

export interface AttendantEligibilityInput {
  isAvailable: boolean;
  capacity: number;
  /** Conversas abertas atribuídas ao atendente (carga atual). */
  currentLoad: number;
  schedule?: Pick<AvailabilitySchedule, "timezone" | "windows"> | null;
}

/** disponível ∧ com folga (carga < capacidade) ∧ dentro do horário (§5). */
export function isAttendantEligible(input: AttendantEligibilityInput, now: Date): boolean {
  return (
    input.isAvailable &&
    input.currentLoad < input.capacity &&
    isWithinSchedule(input.schedule ?? null, now)
  );
}
