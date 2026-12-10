import type { SupabaseClient } from "@supabase/supabase-js";

import { yearInTimeZone, organizationTimeZone } from "./date-in-time-zone";


export async function allocateNumber(
  admin: SupabaseClient,
  input: { orgId: string; propostaId: string; agora?: Date },
): Promise<{ numero: number; ano: number }> {
  const now = input.agora ?? new Date();
  const timezone = await organizationTimeZone(admin, input.orgId);
  const year = yearInTimeZone(now, timezone);

  const { data: number, error: numberErr } = await admin.rpc("fn_proposta_aloca_numero", {
    p_org: input.orgId,
    p_ano: year,
  });
  if (numberErr) throw numberErr;

  const { data, error } = await admin
    .from("crm_proposals")
    .update({ numero: number, ano: year })
    .eq("id", input.propostaId)
    .eq("organization_id", input.orgId)
    .is("numero", null)
    .select("id, numero, ano")
    .single();
  if (error) throw error;

  return { numero: data.numero as number, ano: data.ano as number };
}
