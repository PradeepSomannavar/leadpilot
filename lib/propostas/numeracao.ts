import type { SupabaseClient } from "@supabase/supabase-js";

import { anoNoFuso, fusoDaOrganizacao } from "./data-no-fuso";

/**
 * Aloca numero/ano chamando o contador atômico (`fn_proposta_aloca_numero`,
 * D9, migration 0401):
 */
export async function alocarNumero(
  admin: SupabaseClient,
  input: { orgId: string; propostaId: string; agora?: Date },
): Promise<{ numero: number; ano: number }> {
  const agora = input.agora ?? new Date();
  const fuso = await fusoDaOrganizacao(admin, input.orgId);
  const ano = anoNoFuso(agora, fuso);

  const { data: numero, error: numeroErr } = await admin.rpc("fn_proposta_aloca_numero", {
    p_org: input.orgId,
    p_ano: ano,
  });
  if (numeroErr) throw numeroErr;

  const { data, error } = await admin
    .from("crm_proposals")
    .update({ numero, ano })
    .eq("id", input.propostaId)
    .eq("organization_id", input.orgId)
    .is("numero", null)
    .select("id, numero, ano")
    .single();
  if (error) throw error;

  return { numero: data.numero as number, ano: data.ano as number };
}
