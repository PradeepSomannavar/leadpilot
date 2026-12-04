
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

interface SourceRow {
  id: string;
  agent_id: string | null;
  source_type: string;
  last_index_status: string | null;
}

export interface ResultadoDaFila {
  total: number;
  prioridade1: number;
  prioridade2: number;
  emitidos: number;
}

export async function enfileirarTodosOsMateriais(p: {

  leitura: SupabaseClient;
  /** Service role: emitir evento e limpar o erro anterior. Filtro de org explícito. */
  admin: SupabaseClient;
  organizationId: string;
  requestId: string;
  motivo: "manual_reindex_all" | "troca_de_provedor";
}): Promise<ResultadoDaFila> {
  const { data, error } = await p.leitura
    .from("ai_knowledge_sources")
    .select("id, agent_id, source_type, last_index_status")
    .eq("organization_id", p.organizationId)
    .neq("status", "archived");
  if (error) {
    throw new Error(`listar_materiais_falhou: ${error.message}`);
  }

  const sources = (data ?? []) as SourceRow[];
  if (sources.length === 0) {
    return { total: 0, prioridade1: 0, prioridade2: 0, emitidos: 0 };
  }



  const priority1 = sources.filter((f) => f.last_index_status !== "success");
  const priority2 = sources.filter((f) => f.last_index_status === "success");



  const { error: clearErr } = await p.admin
    .from("ai_knowledge_sources")
    .update({ last_index_error: null })
    .eq("organization_id", p.organizationId)
    .neq("status", "archived");
  if (clearErr) {
    logger.warn("[ai-knowledge-reindex-all] não limpei o erro anterior dos materiais", {
      error: clearErr.message,
      requestId: p.requestId,
    });
  }

  let emitted = 0;
  for (const f of [...priority1, ...priority2]) {
    const { error: emitErr } = await p.admin.rpc("emit_event" as never, {
      p_event_type: "knowledge_source.updated",
      p_entity_kind: "ai_knowledge_source",
      p_entity_id: f.id,
      p_payload: {
        knowledge_source_id: f.id,
        agent_id: f.agent_id,
        source_type: f.source_type,
        triggered_by: p.motivo,
      },
      p_organization_id: p.organizationId,
    } as never);
    if (emitErr) {


      logger.warn("[ai-knowledge-reindex-all] evento de reindexação não emitido", {
        knowledge_source_id: f.id,
        error: emitErr.message,
        requestId: p.requestId,
      });
    } else {
      emitted += 1;
    }
  }

  return {
    total: sources.length,
    prioridade1: priority1.length,
    prioridade2: priority2.length,
    emitidos: emitted,
  };
}
