import type pg from "pg";

import { buildLeadActivityRow, type ActivityEvidence } from "@/lib/leads/activity-emitter";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";
import { canOperateInPipeline } from "@/lib/leads/escopo-de-funil";

export interface AgentActivityInput {
  pool: pg.Pool;
  organizationId: string;

  contactId: string;
  type: ActivityType;
  reason: string;

  sourceModule: string;
  sourceId?: string | null;

  evidence?: ActivityEvidence | null;
  agentId?: string | null;

  usuarioId?: string | null;

  negocioEscolhido?: string | null;

  escopoDoNegocioEscolhido?: readonly string[] | null;
  payload?: Record<string, unknown>;
}

export type AgentActivityResult =
  | { routed: true; leadId: string }
  | { routed: false; reason: "no_open_lead" | "ambiguous_open_leads" };


export async function emitAgentActivityForContact(
  input: AgentActivityInput,
): Promise<AgentActivityResult> {
  const { pool, organizationId, contactId } = input;



  const { rows } = await pool.query<LeadCandidate>(
    `select l.id, l.organization_id, l.pipeline_id, l.status,
            l.last_activity_at, l.created_at, 'principal' as via
       from crm_leads l
      where l.organization_id = $1 and l.contact_id = $2
     union all
     select l.id, l.organization_id, l.pipeline_id, l.status,
            l.last_activity_at, l.created_at, 'relacionado' as via
       from crm_lead_links k
       join crm_leads l on l.id = k.lead_id
      where k.organization_id = $1
        and k.target_kind = 'contact'
        and k.link_kind = 'related'
        and k.target_id = $2
        and l.organization_id = $1`,
    [organizationId, contactId],
  );

  const { rows: defaults } = await pool.query<{ id: string }>(
    `select id from crm_pipelines
      where organization_id = $1 and is_default = true and is_archived = false
      limit 1`,
    [organizationId],
  );

  const chosen = input.negocioEscolhido
    ? rows.find(
        (r) =>
          r.id === input.negocioEscolhido &&
          r.via !== "relacionado" &&


          r.organization_id === organizationId &&
          canOperateInPipeline(input.escopoDoNegocioEscolhido, r.pipeline_id).permitido,
      )
    : undefined;
  const target = chosen
    ? ({ routed: true, leadId: chosen.id } as const)
    : resolveActiveLeadForContact(rows, { defaultPipelineId: defaults[0]?.id ?? null });

  if (!target.routed) {
    await pool.query(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, metadata)
       values ($1, 'agent.activity_unrouted', 'contact', $2, $3, $4)`,
      [
        organizationId,
        contactId,
        JSON.stringify({
          reason: target.reason,
          candidate_lead_ids: target.candidateIds,
          activity_type: input.type,
        }),
        JSON.stringify({ source_module: input.sourceModule, source_id: input.sourceId ?? null }),
      ],
    );
    return { routed: false, reason: target.reason };
  }

  const row = buildLeadActivityRow({
    organizationId,
    leadId: target.leadId,
    contactId,
    type: input.type,
    sourceModule: input.sourceModule,
    sourceId: input.sourceId ?? null,
    actor: input.usuarioId
      ?
        { type: "user", id: input.usuarioId }
      : input.agentId
        ?
          { type: "ai_agent", id: input.agentId, agent_id: input.agentId, role: "agent" }
        : { type: "webhook_source", id: input.sourceModule },
    reason: input.reason,
    evidence: input.evidence ?? null,
    payload: input.payload ?? {},
  });

  await pool.query(
    `insert into crm_lead_activities
       (organization_id, lead_id, contact_id, type, source_module, source_id,
        actor_kind, actor_agent_id, performed_by_user_id, reason, evidence, payload)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      row.organization_id,
      row.lead_id,
      row.contact_id,
      row.type,
      row.source_module,
      row.source_id,
      row.actor_kind,
      row.actor_agent_id,
      row.performed_by_user_id,
      row.reason,
      row.evidence ? JSON.stringify(row.evidence) : null,
      JSON.stringify(row.payload),
    ],
  );

  return { routed: true, leadId: target.leadId };
}
