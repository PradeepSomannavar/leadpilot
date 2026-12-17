import type { SupabaseClient } from "@supabase/supabase-js";

import { partsInTimeZone } from "@/lib/calendar/time-zone";
import { isUsableTimeZone } from "@/lib/time/time-zones";

const twoDigits = (n: number): string => String(n).padStart(2, "0");

/**
 * D8 — toda data de proposta (ano da numeração, "hoje" do vencimento,
 * validade padrão) passa por aqui, nunca por `new Date().toISOString()` …
 */
export function isoDateInTimeZone(instant: Date, timezone: string): string {
  const timezoneAtEffect = isUsableTimeZone(timezone);
  const p = partsInTimeZone(instant, timezoneAtEffect);
  return `${p.ano}-${twoDigits(p.mes)}-${twoDigits(p.dia)}`;
}

export function yearInTimeZone(instant: Date, timezone: string): number {
  return partsInTimeZone(instant, isUsableTimeZone(timezone)).ano;
}

export function addDaysInTimeZone(instant: Date, days: number, timezone: string): string {


  const future = new Date(`${isoDateInTimeZone(instant, timezone)}T00:00:00.000Z`);
  future.setUTCDate(future.getUTCDate() + days);
  return future.toISOString().slice(0, 10);
}

/** `organizations.timezone` não tem CHECK — nunca lança, degrada para o padrão. */
export async function organizationTimeZone(db: SupabaseClient, organizationId: string): Promise<string> {
  const { data } = await db.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  return isUsableTimeZone((data as { timezone?: string | null } | null)?.timezone);
}
