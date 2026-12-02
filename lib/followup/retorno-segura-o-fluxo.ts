
import type { SupabaseClient } from "@supabase/supabase-js";


export const PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS = 4 * 3_600_000;


export function folgaDepoisDoRetorno(triggerMinutes: number): number {
  return Math.max(triggerMinutes * 60_000, PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS);
}

export function reavaliarDepoisDoRetorno(whenOfReturn: string, triggerMinutesLocal: number): string {
  return new Date(Date.parse(whenOfReturn) + folgaDepoisDoRetorno(triggerMinutesLocal)).toISOString();
}

function returnsLive(admin: SupabaseClient, orgId: string) {
  return admin
    .from("cron_jobs")
    .select("contact_id, next_run_at")
    .eq("organization_id", orgId)
    .eq("kind", "at")
    .eq("job_kind", "followup_turn")
    .eq("enabled", true)
    .is("cancelled_at", null)
    .is("payload->>followup_enrollment_id", null);
}


export async function contatosComRetornoVivo(admin: SupabaseClient, orgId: string): Promise<Set<string>> {
  const { data, error } = await returnsLive(admin, orgId);
  if (error) throw new Error(`retorno_vivo_query_failed: ${error.message}`);
  const ids = new Set<string>();
  for (const row of (data ?? []) as Array<{ contact_id: string | null }>) {
    if (row.contact_id) ids.add(row.contact_id);
  }
  return ids;
}


function returnsAlreadyTriggered(admin: SupabaseClient, orgId: string, slackMs: number, now: Date) {
  return admin
    .from("cron_jobs")
    .select("contact_id, next_run_at")
    .eq("organization_id", orgId)
    .eq("kind", "at")
    .eq("job_kind", "followup_turn")
    .eq("enabled", false)
    .is("cancelled_at", null)
    .is("last_error", null)
    .is("payload->>followup_enrollment_id", null)
    .lte("next_run_at", now.toISOString())
    .gt("next_run_at", new Date(now.getTime() - slackMs).toISOString());
}


export async function contatosQueORetornoSegura(
  admin: SupabaseClient,
  orgId: string,
  slackMsLocal: number,
  nowLocal: Date = new Date(),
): Promise<Set<string>> {
  const holds = await contatosComRetornoVivo(admin, orgId);
  const { data, error } = await returnsAlreadyTriggered(admin, orgId, slackMsLocal, nowLocal);
  if (error) throw new Error(`retorno_disparado_query_failed: ${error.message}`);
  const end = nowLocal.getTime();
  const cut = end - slackMsLocal;
  for (const row of (data ?? []) as Array<{ contact_id: string | null; next_run_at: string }>) {
    if (!row.contact_id) continue;
    const when = Date.parse(row.next_run_at);
    if (Number.isNaN(when)) continue;


    if (when > end || when <= cut) continue;
    holds.add(row.contact_id);
  }
  return holds;
}


export async function quandoDoRetornoVivo(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<string | null> {
  const { data, error } = await returnsLive(admin, orgId)
    .eq("contact_id", contactId)
    .order("next_run_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`retorno_vivo_query_failed: ${error.message}`);
  const row = (data ?? [])[0] as { next_run_at: string } | undefined;
  return row?.next_run_at ?? null;
}
