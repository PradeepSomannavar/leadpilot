import type { SupabaseClient } from "@supabase/supabase-js";

/** O que fazer quando GRAVAR A ATIVIDADE falha — e o rastro não pode sumir. */
export interface FalhaDeAtividade {
  organizationId: string;
  leadId: string;
  /** O tipo que se tentou gravar — sem ele, o alerta não diz o que se perdeu. */
  tipo: string;
  /** Onde aconteceu, para o alerta apontar o caminho e não só a tabela. */
  origem: string;
  erro: string | undefined;
  requestId?: string;
}

/**
 * Registra a perda em `event_log`. Fire-and-forget de propósito: a mutação
 * principal já aconteceu e não pode ser desfeita por causa do aviso.
 */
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
    // Segunda linha: o event_log também caiu. Aqui o log do processo é tudo o
    // que sobra, e ele existe para o caso em que o próprio canal de aviso …
    console.error("[activity] perdi o rastro E o aviso", {
      lead: f.leadId,
      tipo: f.tipo,
      origem: f.origem,
      erro: f.erro,
      aviso: error.message,
    });
  }
}
