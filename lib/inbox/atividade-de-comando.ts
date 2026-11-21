/** A troca de comando de uma conversa vira linha na linha do tempo. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";
import { logger } from "@/lib/logger";

/** Só os tipos que descrevem troca de comando — o resto do vocabulário não entra. */
export type AtividadeDeComando =
  | "conversation_claimed"
  | "conversation_transferred"
  | "conversation_released"
  | "conversation_ai_paused";

interface Entrada {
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
  /**
   * O PORQUÊ legível. Quando a pessoa escreveu um motivo ao transferir, é ELE que
   * vem aqui — hoje esse texto morre no `metadata` do audit log, que só `admin` …
   */
  motivo: string;
  payload?: Record<string, unknown>;
}

export async function registrarTrocaDeComando(entrada: Entrada): Promise<void> {
  const { supabase, organizationId, conversationId, contactId, tipo, actor, motivo } = entrada;
  if (!contactId) return;

  try {
    /** A BUSCA DOS CANDIDATOS USA O ADMIN CLIENT, e isso não é atalho. */
    const leitor = isServiceRoleConfigured() ? createAdminClient() : supabase;
    const [{ data: leadsData }, { data: defaultPipeline }] = await Promise.all([
      leitor
        .from("crm_leads")
        .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId),
      leitor
        .from("crm_pipelines")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("is_default", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle(),
    ]);

    const alvo = resolveActiveLeadForContact((leadsData ?? []) as LeadCandidate[], {
      defaultPipelineId: (defaultPipeline as { id: string } | null)?.id ?? null,
    });
    if (!alvo.routed) {
      // Não é erro: é a conversa que ainda não virou negócio. Fica no log para a
      // ausência na timeline ter explicação quando alguém a procurar.
      logger.info("[inbox.comando] troca de comando sem negócio para pendurar", {
        conversation_id: conversationId,
        tipo,
        motivo_sem_rota: alvo.reason,
      });
      return;
    }

    const resultado = await emitLeadActivity(supabase, {
      organizationId,
      leadId: alvo.leadId,
      contactId,
      type: tipo satisfies AtividadeDeComando as ActivityType,
      sourceModule: "inbox.comando",
      sourceId: conversationId,
      actor,
      reason: motivo,
      payload: { conversation_id: conversationId, ...(entrada.payload ?? {}) },
    });
    if (!resultado.ok) {
      logger.warn("[inbox.comando] atividade da troca de comando não foi gravada", {
        conversation_id: conversationId,
        tipo,
      });
    }
  } catch (err) {
    logger.warn("[inbox.comando] atividade da troca de comando falhou", {
      conversation_id: conversationId,
      tipo,
      erro: err instanceof Error ? err.message : String(err),
    });
  }
}
