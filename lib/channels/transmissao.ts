import type { SupabaseClient } from "@supabase/supabase-js";

import { canalTemTransmissao } from "./capabilities";
import type { EscopoDaTransmissao, OpsDeTransmissao } from "./transmissao-tipos";
import { transmissaoDoParceiro } from "./zernio/transmissao";

export * from "./transmissao-tipos";

export async function transmissaoDaConexao(
  admin: SupabaseClient,
  scope: EscopoDaTransmissao,
): Promise<OpsDeTransmissao | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("organization_id", scope.organizationId)
    .eq("id", scope.channelSessionId)
    .maybeSingle();
  const provider = (data as { provider?: string | null } | null)?.provider ?? null;
  if (!canalTemTransmissao(provider)) return null;
  return transmissaoDoParceiro(admin, scope);
}
