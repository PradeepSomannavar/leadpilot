import type { Lead } from "@/lib/types/leads";




export const MIN_CUTOFF_DAYS = 1;


export const MAX_CUTOFF_DAYS = 3650;


export const DEFAULT_CUTOFF_DAYS = 30;

const MILLISECONDS_BY_DAY = 24 * 60 * 60 * 1000;


export function cutoffDays(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const raw = settings?.ocultar_encerrados_dias;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null;
  if (raw < MIN_CUTOFF_DAYS || raw > MAX_CUTOFF_DAYS) return null;
  return raw;
}


export function filterOutOldClosedDeals<
  T extends Pick<Lead, "id" | "status" | "closed_at">,
>(
  leads: readonly T[],
  days: number | null | undefined,
  now: Date = new Date(),
  keep: string | null = null,
): T[] {
  if (!isDaysValidItems(days)) return [...leads];
  const cutoff = now.getTime() - days * MILLISECONDS_BY_DAY;

  return leads.filter((lead) => {
    if (lead.status === "open") return true;
    if (keep !== null && lead.id === keep) return true;
    if (!lead.closed_at) return true;
    const closedIn = Date.parse(lead.closed_at);

    if (Number.isNaN(closedIn)) return true;
    return closedIn >= cutoff;
  });
}

function isDaysValidItems(days: number | null | undefined): days is number {
  return (
    typeof days === "number" &&
    Number.isInteger(days) &&
    days >= MIN_CUTOFF_DAYS &&
    days <= MAX_CUTOFF_DAYS
  );
}
