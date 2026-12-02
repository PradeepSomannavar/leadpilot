
import type { SupabaseClient } from "@supabase/supabase-js";


export async function lerPoolExtra(
  admin: SupabaseClient,
  organizationId: string,
  campaignId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("campaign_channel_sessions")
    .select("channel_session_id")
    .eq("organization_id", organizationId)
    .eq("campaign_id", campaignId);
  if (error) throw new Error(`number pool: read — ${error.message}`);
  return (data ?? []).map((l) => (l as { channel_session_id: string }).channel_session_id);
}

export interface ResultadoDoPool {
  ok: boolean;

  recusados: string[];
  gravados: string[];
}


export async function gravarPool(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    campanhaId: string;
    principal: string;
    extras: readonly string[];
  },
): Promise<ResultadoDoPool> {
  const desired = [...new Set(entry.extras)].filter((id) => id !== entry.principal);



  let valid: string[] = [];
  if (desired.length > 0) {
    const { data, error } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", entry.organizationId)
      .in("id", desired);
    if (error) throw new Error(`number pool: connections — ${error.message}`);
    valid = (data ?? []).map((l) => (l as { id: string }).id);
  }
  const refused = desired.filter((id) => !valid.includes(id));

  const current = await lerPoolExtra(admin, entry.organizationId, entry.campanhaId);
  const remove = current.filter((id) => !valid.includes(id));
  const insert = valid.filter((id) => !current.includes(id));

  if (remove.length > 0) {
    const { error } = await admin
      .from("campaign_channel_sessions")
      .delete()
      .eq("organization_id", entry.organizationId)
      .eq("campaign_id", entry.campanhaId)
      .in("channel_session_id", remove);
    if (error) throw new Error(`number pool: removal — ${error.message}`);
  }
  if (insert.length > 0) {
    const { error } = await admin.from("campaign_channel_sessions").insert(
      insert.map((channel_session_id) => ({
        organization_id: entry.organizationId,
        campaign_id: entry.campanhaId,
        channel_session_id,
      })),
    );
    if (error) throw new Error(`number pool: write — ${error.message}`);
  }

  return { ok: refused.length === 0, recusados: refused, gravados: valid };
}
