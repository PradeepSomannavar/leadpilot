import type { SupabaseClient } from "@supabase/supabase-js";

import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";

import type { EstadoDoEnvio } from "./ritmo";


export async function estadoDeEnvio(
  admin: SupabaseClient,
  campaignId: string,
  now: Date,
  timezone: string,
): Promise<EstadoDoEnvio> {


  const startOfDay = dayStartInTz(now, timezone).toISOString();
  const howManySince = async (cutoff: string): Promise<number> => {
    const { count, error } = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .gte("sent_at", cutoff);

    if (error) throw new Error(`campaign sends: ${error.message}`);
    return count ?? 0;
  };
  const { data, error } = await admin
    .from("campaign_recipients")
    .select("sent_at")
    .eq("campaign_id", campaignId)
    .gte("sent_at", startOfDay)
    .order("sent_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`campaign's last send: ${error.message}`);
  const last = (data ?? [])[0] as { sent_at: string } | undefined;
  return {
    ultimoEnvio: last ? new Date(last.sent_at) : null,
    enviadasHoje: await howManySince(startOfDay),
    enviadasNaUltimaHora: await howManySince(new Date(now.getTime() - 3_600_000).toISOString()),
  };
}
