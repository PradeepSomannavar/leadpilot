import type { SupabaseClient } from "@supabase/supabase-js";

import { posicaoDeEntradaNaEtapa } from "@/lib/kanban/entrada-na-etapa";
import { logger } from "@/lib/logger";


export async function lerPosicaoDeEntrada(
  admin: SupabaseClient,
  organizationId: string,
  stageId: string,
): Promise<number | null> {
  const { data, error } = await admin
    .from("crm_leads")
    .select("position_in_stage")
    .eq("organization_id", organizationId)
    .eq("stage_id", stageId)
    .order("position_in_stage", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("[posicao-de-entrada] leitura do topo da etapa falhou; move sem posição", {
      organization_id: organizationId,
      stage_id: stageId,
      erro: error.message,
    });
    return null;
  }
  const first = (data as { position_in_stage?: number | string | null } | null)?.position_in_stage;
  return posicaoDeEntradaNaEtapa(first == null ? null : Number(first));
}
