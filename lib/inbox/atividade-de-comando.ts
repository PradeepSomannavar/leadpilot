
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";
import { logger } from "@/lib/logger";


export type AtividadeDeComando =
  | "conversation_claimed"
  | "conversation_transferred"
  | "conversation_released"
  | "conversation_ai_paused";

interface Entry {
  /**
   * Client do REQUEST — usado para ESCREVER a atividade, herdando a RLS de quem
   * clicou.
   */
  supabase: SupabaseClient;
  organizationId: string;
  conversationId: string;
  contactId: string | null;
  tipo: AtividadeDeComando;
  actor: Actor;

  motivo: string;
  payload?: Record<string, unknown>;
}

export async function registrarTrocaDeComando(entry: Entry): Promise<void> {
  const { supabase, organizationId, conversationId, contactId, tipo: type, actor, motivo: reason } = entry;
  if (!contactId) return;

  try {

    const reader = isServiceRoleConfigured() ? createAdminClient() : supabase;
    const [{ data: leadsData }, { data: defaultPipeline }] = await Promise.all([
      reader
        .from("crm_leads")
        .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId),
      reader
        .from("crm_pipelines")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("is_default", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle(),
    ]);

    const target = resolveActiveLeadForContact((leadsData ?? []) as LeadCandidate[], {
      defaultPipelineId: (defaultPipeline as { id: string } | null)?.id ?? null,
    });
    if (!target.routed) {


      logger.info("[inbox.comando] troca de comando sem negócio para pendurar", {
        conversation_id: conversationId,
        tipo: type,
        motivo_sem_rota: target.reason,
      });
      return;
    }

    const result = await emitLeadActivity(supabase, {
      organizationId,
      leadId: target.leadId,
      contactId,
      type: type satisfies AtividadeDeComando as ActivityType,
      sourceModule: "inbox.comando",
      sourceId: conversationId,
      actor,
      reason: reason,
      payload: { conversation_id: conversationId, ...(entry.payload ?? {}) },
    });
    if (!result.ok) {
      logger.warn("[inbox.comando] atividade da troca de comando não foi gravada", {
        conversation_id: conversationId,
        tipo: type,
      });
    }
  } catch (err) {
    logger.warn("[inbox.comando] atividade da troca de comando falhou", {
      conversation_id: conversationId,
      tipo: type,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}
