import type { SupabaseClient } from "@supabase/supabase-js";


export interface FalhaDeAtividade {
  organizationId: string;
  leadId: string;

  tipo: string;

  origem: string;
  erro: string | undefined;
  requestId?: string;
}


export async function registraFalhaDeAtividade(
  supabase: SupabaseClient,
  f: FalhaDeAtividade,
): Promise<void> {
  const { error } = await supabase.rpc("emit_event", {
    p_event_type: "crm.activity_write_failed",
    p_entity_kind: "crm_lead",
    p_entity_id: f.leadId,
    p_payload: {
      activity_type: f.tipo,
      origem: f.origem,
      erro: f.erro ?? null,
    },
    p_metadata: { request_id: f.requestId ?? null, severity: "warn" },
    p_organization_id: f.organizationId,
  });

  if (error) {


    console.error("[activity] perdi o rastro E o aviso", {
      lead: f.leadId,
      tipo: f.tipo,
      origem: f.origem,
      erro: f.erro,
      aviso: error.message,
    });
  }
}
