
import type { SupabaseClient } from "@supabase/supabase-js";

import { instantFor, partsInTimeZone } from "@/lib/calendar/time-zone";
import { DEFAULT_VISIBILITY_MODE, VISIBILITY_MODES, type VisibilityMode } from "@/lib/auth/types";
import { formatDealValue } from "@/lib/money";
import { isUsableTimeZone } from "@/lib/time/time-zones";

export type DealValue = { readonly cents: number; readonly moeda: string };

export type DailySummary = { readonly quantidade: number; readonly totalCents: number };

type RowOfValue = { value_cents?: number | string | null; currency?: string | null };

/**
 * Os negócios que alguém enxerga: `null` é a organização inteira; senão, os
 * dele e, com `semDono`, os sem dono.
 */
export type DealScope = { readonly dono: string; readonly semDono: boolean } | null;


export function visibilityMode(settings: unknown): VisibilityMode {
  const mode = (settings as { visibility_mode?: unknown } | null)?.visibility_mode;
  if (mode === null || mode === undefined) return DEFAULT_VISIBILITY_MODE;
  return (VISIBILITY_MODES as readonly unknown[]).includes(mode) ? (mode as VisibilityMode) : "own";
}


export function roleScope(role: string | null, mode: VisibilityMode, userId: string): DealScope {
  if (role === "viewer" || role === "manager" || role === "admin" || mode === "all") return null;
  return { dono: userId, semDono: mode === "own_and_unassigned" };
}

/**
 * O escopo de `userId` na organização. Leitura do papel que falha restringe ao
 * próprio: na dúvida, o push diz menos, nunca mais.
 */
export async function recipientScope(
  admin: SupabaseClient,
  orgId: string,
  userId: string,
  mode: VisibilityMode,
): Promise<DealScope> {
  if (mode === "all") return null;
  try {
    const { data, error } = await admin
      .from("user_organizations")
      .select("role")
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .is("revoked_at", null)
      .maybeSingle();
    const role = error ? null : ((data as { role?: string | null } | null)?.role ?? null);
    return roleScope(role, mode, userId);
  } catch {
    return roleScope(null, mode, userId);
  }
}


export function dealValue(row: RowOfValue | null | undefined): DealValue | null {
  const cents = Number(row?.value_cents ?? 0);
  const currency = row?.currency?.trim();
  if (!Number.isFinite(cents) || cents <= 0 || !currency) return null;
  return { cents, moeda: currency };
}


export function titleWithValue(title: string, value: DealValue | null): string {
  return value ? `${title} · ${formatDealValue(value.cents, value.moeda)}` : title;
}


export function dayRow(sentence: string, today: DailySummary | null, currency: string | null): string | null {
  if (!today || today.quantidade <= 0) return null;
  const count = sentence.replace("{quantidade}", String(today.quantidade));
  if (!currency || today.totalCents <= 0) return count;
  return `${count} (${formatDealValue(today.totalCents, currency)})`;
}

/** Meia-noite de hoje, no fuso da organização (fuso inválido cai no padrão). */
export function startOfDay(now: Date, timezone: string | null | undefined): Date {
  const tz = isUsableTimeZone(timezone);
  const p = partsInTimeZone(now, tz);
  return instantFor({ ano: p.ano, mes: p.mes, dia: p.dia, hora: 0, minuto: 0, segundo: 0 }, tz);
}

function sumInCurrency(rows: RowOfValue[], currency: string | null): number {
  if (!currency) return 0;
  return rows.reduce((sum, l) => (l.currency === currency ? sum + (Number(l.value_cents) || 0) : sum), 0);
}


export async function todaysEntries(
  admin: SupabaseClient,
  orgId: string,
  titleOfNotice: string,
  currency: string | null,
  since: Date,
): Promise<DailySummary | null> {
  try {
    const { data, error } = await admin
      .from("agent_inbox_items")
      .select("ref_id")
      .eq("organization_id", orgId)
      .eq("kind", "other")
      .eq("ref_kind", "lead")
      .eq("title", titleOfNotice)
      .gte("created_at", since.toISOString())
      .limit(1000);
    if (error || !data) return null;
    const ids = [
      ...new Set((data as Array<{ ref_id: string | null }>).map((d) => d.ref_id).filter((id): id is string => !!id)),
    ];
    if (ids.length === 0) return null;
    const { data: leads, error: errorOfDeals } = await admin
      .from("crm_leads")
      .select("value_cents, currency")
      .eq("organization_id", orgId)
      .in("id", ids);
    if (errorOfDeals) return { quantidade: ids.length, totalCents: 0 };
    return { quantidade: ids.length, totalCents: sumInCurrency((leads ?? []) as RowOfValue[], currency) };
  } catch {
    return null;
  }
}

/** Os negócios GANHOS hoje, desde a meia-noite da organização, que `escopo` enxerga. */
export async function todaysWins(
  admin: SupabaseClient,
  orgId: string,
  currency: string | null,
  since: Date,
  scope: DealScope,
): Promise<DailySummary | null> {
  try {
    let query = admin
      .from("crm_leads")
      .select("value_cents, currency")
      .eq("organization_id", orgId)
      .eq("status", "won")
      .gte("closed_at", since.toISOString());
    if (scope) {
      query = scope.semDono
        ? query.or(`owner_user_id.eq.${scope.dono},owner_user_id.is.null`)
        : query.eq("owner_user_id", scope.dono);
    }
    const { data, error } = await query.limit(1000);
    if (error || !data) return null;
    const rows = data as RowOfValue[];
    if (rows.length === 0) return null;
    return { quantidade: rows.length, totalCents: sumInCurrency(rows, currency) };
  } catch {
    return null;
  }
}
