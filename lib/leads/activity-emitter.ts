import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";

export type ActivityActorKind = "user" | "ai" | "system" | "rule" | "contact";


export interface ActivityEvidence {
  /** → `ai_agent_runs` */
  run_ids?: string[];
  trace_ids?: string[];
  /** → `llm_calls` (0072) */
  llm_call_ids?: string[];
}

export interface EmitLeadActivityInput {
  organizationId: string;
  leadId: string;
  contactId?: string | null;

  type: ActivityType;

  sourceModule: string;
  sourceId?: string | null;
  actor: Actor;
  /** O PORQUÊ, legível por humano. Sem PII: aparece na tela e no export LGPD. */
  reason: string;

  evidence?: ActivityEvidence | null;
  payload?: Record<string, unknown>;
}



export interface LeadActivityRow {
  organization_id: string;
  lead_id: string;
  contact_id: string | null;
  type: ActivityType;
  source_module: string;
  source_id: string | null;
  actor_kind: ActivityActorKind;
  actor_agent_id: string | null;
  performed_by_user_id: string | null;
  reason: string;
  evidence: ActivityEvidence | null;
  payload: Record<string, unknown>;
}


export function buildLeadActivityRow(input: EmitLeadActivityInput): LeadActivityRow {
  const { kind, agentId, userId } = actorParaAtividade(input.actor);
  const hasEvidence =
    (input.evidence?.run_ids?.length ?? 0) > 0 ||
    (input.evidence?.trace_ids?.length ?? 0) > 0 ||
    (input.evidence?.llm_call_ids?.length ?? 0) > 0;


  const actorKind: ActivityActorKind = kind === "ai" && !hasEvidence ? "system" : kind;

  return {
    organization_id: input.organizationId,
    lead_id: input.leadId,
    contact_id: input.contactId ?? null,
    type: input.type,
    source_module: input.sourceModule,
    source_id: input.sourceId ?? null,
    actor_kind: actorKind,
    actor_agent_id: agentId,
    performed_by_user_id: userId,
    reason: input.reason,
    evidence: hasEvidence ? (input.evidence ?? null) : null,
    payload: input.payload ?? {},
  };
}

export async function emitLeadActivity(
  supabase: SupabaseClient,
  input: EmitLeadActivityInput,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from("crm_lead_activities")
    .insert(buildLeadActivityRow(input));

  return error ? { ok: false, error: error.message } : { ok: true };
}


export function actorParaAtividade(actor: Actor): {
  kind: ActivityActorKind;
  userId: string | null;
  agentId: string | null;
} {
  if (actor.type === "user") {
    return { kind: "user", userId: actor.id, agentId: null };
  }
  if (actor.type === "ai_agent") {
    // ⚠️ `agent_id`, NUNCA `id`. `id` carrega o run (ou o token, ou a string
    // 'agent-engine') dependendo de quem chamou, e `actor_agent_id` tem FK para …
    return { kind: "ai", userId: null, agentId: actor.agent_id ?? null };
  }

  return { kind: "system", userId: null, agentId: null };
}


export function stageChangeReason(fromStageName: string | null, toStageName: string | null): string {
  if (fromStageName && toStageName) return `Moved from ${fromStageName} to ${toStageName}`;
  if (toStageName) return `Moved to ${toStageName}`;
  return "Changed stage";
}
