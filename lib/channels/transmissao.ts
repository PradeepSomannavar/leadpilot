/**
 * A TRANSMISSÃO DO PROVEDOR (migration 0712): o provedor recebe a lista inteira
 * e um modelo aprovado, manda a todos de uma vez e devolve o relatório por …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { canalTemTransmissao } from "./capabilities";
import type { EscopoDaTransmissao, OpsDeTransmissao } from "./transmissao-tipos";
import { transmissaoDoParceiro } from "./zernio/transmissao";

export * from "./transmissao-tipos";

/** A transmissão da conexão, ou `null` quando o número não faz transmissão. */
export async function transmissaoDaConexao(
  admin: SupabaseClient,
  escopo: EscopoDaTransmissao,
): Promise<OpsDeTransmissao | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("organization_id", escopo.organizationId)
    .eq("id", escopo.channelSessionId)
    .maybeSingle();
  const provider = (data as { provider?: string | null } | null)?.provider ?? null;
  if (!canalTemTransmissao(provider)) return null;
  return transmissaoDoParceiro(admin, escopo);
}
