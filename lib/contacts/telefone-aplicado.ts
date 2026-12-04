import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { logger } from "@/lib/logger";
import { telefoneDeFichaVaziaLigado } from "@/lib/schemas/settings";


export async function lerTelefoneDeFichaVazia(
  db: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[telefone-de-ficha-vazia] leitura do interruptor falhou", {
      organization_id: organizationId,
      error: error.message,
    });
    return false;
  }
  if (!data) return false;
  return telefoneDeFichaVaziaLigado((data as { settings?: unknown }).settings);
}

const MODULE = "crm.contatos";

export async function registrarTelefoneAplicadoNaTimeline(
  db: SupabaseClient,
  p: {
    organizationId: string;
    contactId: string;
    telefone: string;
    agentId?: string | null;
    trecho?: string | null;
  },
): Promise<boolean> {
  return registerFieldAppliedInTimeline(db, {
    organizationId: p.organizationId,
    contactId: p.contactId,
    agentId: p.agentId,
    reason: `Number applied to the profile by the assistant: ${p.telefone}`,
    payload: { campo: "phone_number", telefone: p.telefone, automatico: true, trecho: p.trecho ?? null },
  });
}

export async function registrarNomeAplicadoNaTimeline(
  db: SupabaseClient,
  p: { organizationId: string; contactId: string; nome: string; agentId?: string | null },
): Promise<boolean> {
  return registerFieldAppliedInTimeline(db, {
    organizationId: p.organizationId,
    contactId: p.contactId,
    agentId: p.agentId,
    reason: `Name applied to the profile by the assistant: ${p.nome}`,
    payload: { campo: "name", nome: p.nome, automatico: true },
  });
}

async function registerFieldAppliedInTimeline(
  db: SupabaseClient,
  p: {
    organizationId: string;
    contactId: string;
    agentId?: string | null;
    reason: string;
    payload: Record<string, unknown>;
  },
): Promise<boolean> {
  const field = p.payload.campo;
  try {
    const [{ data: leads }, { data: defaultPipeline }] = await Promise.all([
      db
        .from("crm_leads")
        .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
        .eq("organization_id", p.organizationId)
        .eq("contact_id", p.contactId),
      db
        .from("crm_pipelines")
        .select("id")
        .eq("organization_id", p.organizationId)
        .eq("is_default", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle(),
    ]);

    const target = resolveActiveLeadForContact((leads ?? []) as LeadCandidate[], {
      defaultPipelineId: (defaultPipeline as { id: string } | null)?.id ?? null,
    });

    if (!target.routed) {
      logger.info("[campo-aplicado] campo aplicado sem negócio para pendurar", {
        campo: field,
        organization_id: p.organizationId,
        contact_id: p.contactId,
        motivo_sem_rota: target.reason,
      });
      return false;
    }

    const actor: Actor = p.agentId
      ? { type: "ai_agent", id: p.agentId, agent_id: p.agentId, role: "agent" }
      : { type: "webhook_source", id: MODULE };

    const r = await emitLeadActivity(db, {
      organizationId: p.organizationId,
      leadId: target.leadId,
      contactId: p.contactId,
      type: "contact_field_auto_applied",
      sourceModule: MODULE,
      actor,
      reason: p.reason,
      payload: p.payload,
    });

    if (!r.ok) {
      logger.warn("[campo-aplicado] atividade do campo aplicado não foi gravada", {
        campo: field,
        organization_id: p.organizationId,
        contact_id: p.contactId,
        error: r.error,
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn("[campo-aplicado] atividade do campo aplicado falhou", {
      campo: field,
      organization_id: p.organizationId,
      contact_id: p.contactId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
