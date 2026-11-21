/** Snapshot da fila de atendimento por org (G6-01, crm_get_queue_status). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { orgTemAutomatico } from "@/lib/ai/agents/org-tem-automatico";
import { ORDEM_DA_ESPERA, comandosDaFila } from "@/lib/inbox/comando-da-conversa";

import { loadEligibleAttendants } from "./eligibles";

/** Payload do crm_get_queue_status: - queue_size: */
export interface QueueStatus {
  queue_size: number;
  avg_wait_seconds: number;
  online_eligible_count: number;
}

export async function getQueueStatus(
  supabase: SupabaseClient,
  organizationId: string,
  now: Date,
): Promise<QueueStatus> {
  const naFila = comandosDaFila(await orgTemAutomatico(supabase, organizationId));
  const { data: queueRows } = await supabase
    .from("conversations")
    .select("awaiting_since")
    .eq("organization_id", organizationId)
    .in("comando_da_conversa", naFila);

  const rows = (queueRows ?? []) as Array<{ awaiting_since: string | null }>;
  const queueSize = rows.length;

  let totalWaitMs = 0;
  for (const r of rows) {
    if (r.awaiting_since) {
      const waited = now.getTime() - new Date(r.awaiting_since).getTime();
      if (waited > 0) totalWaitMs += waited;
    }
  }
  const avgWaitSeconds = queueSize === 0 ? 0 : Math.round(totalWaitMs / queueSize / 1000);

  const eligibles = await loadEligibleAttendants(supabase, organizationId, now, { kind: "organization_summary" });

  return {
    queue_size: queueSize,
    avg_wait_seconds: avgWaitSeconds,
    online_eligible_count: eligibles.length,
  };
}

/**
 * Mapa id→posição (1-based) da fila de atendimento, na MESMA fonte e ordenação
 * que o inbox vê (G5-03 / gov-5d):
 */
export async function getQueuePositions(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<Map<string, number>> {
  const naFila = comandosDaFila(await orgTemAutomatico(supabase, organizationId));
  const { data } = await supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .in("comando_da_conversa", naFila)
    .order(ORDEM_DA_ESPERA.coluna, ORDEM_DA_ESPERA.opcoes)
    .order("id", { ascending: true });

  const rows = (data ?? []) as Array<{ id: string }>;
  const map = new Map<string, number>();
  rows.forEach((r, i) => map.set(r.id, i + 1));
  return map;
}

/** Posição de uma conversa na fila de espera humana (handoff v2 fallback). */
export async function getQueuePosition(
  supabase: SupabaseClient,
  organizationId: string,
  awaitingSince: string | null,
  now: Date,
): Promise<number> {
  const naFila = comandosDaFila(await orgTemAutomatico(supabase, organizationId));
  const ref = awaitingSince ?? now.toISOString();
  const { count } = await supabase
    .from("conversations")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("comando_da_conversa", naFila)
    .lte("awaiting_since", ref);
  return count ?? 1;
}
