
import { z } from "zod";

import {
  listLeadsHandler,
  getLeadHandler,
  createLeadHandler,
  updateLeadHandler,
  moveLeadHandler,
  retomarLeadHandler,
} from "@/app/api/v1/leads/_handler";
import { createLeadSchema, updateLeadSchema } from "@/lib/schemas/leads";
import { conferirCamposPersonalizados } from "../conferencia-de-campos";
import { proporCamposDoNegocio } from "@/lib/leads/proposta-de-campos-por-documento";
import { audit } from "@/lib/audit";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";
import type { McpContext, McpToolDefinition } from "../types";
import { ApiError } from "@/lib/api/types";

/**
 * A recusa ÚNICA das leituras de negócio durante um turno: negócio de outro
 * cliente, inexistente, de outra organização ou sem contato ligado recebem …
 */
const DEAL_OUTSIDE_OF_CONVERSATION = {
  permitido: false,
  motivo: "fora_da_conversa",
  mensagem:
    "this conversation is with another person — a deal that isn't this customer's isn't yours to see; carry on the conversation with whoever is talking.",
} as const;


const DEAL_CONTACT_PERSONAL = {
  permitido: false,
  motivo: "contato_pessoal",
  mensagem:
    "this deal belongs to a contact marked as personal — outside the operation: don't read or write here; carry on the conversation with whoever is talking.",
} as const;

async function refusalIfLeadOfPersonal(
  ctx: McpContext,
  leadId: string,
): Promise<typeof DEAL_CONTACT_PERSONAL | null> {
  const { data: lead } = await ctx.supabase
    .from("crm_leads")
    .select("contact_id")
    .eq("organization_id", ctx.organizationId)
    .eq("id", leadId)
    .maybeSingle();
  const contactId = (lead as { contact_id?: string | null } | null)?.contact_id;
  if (!contactId) return null;
  const { data: contact } = await ctx.supabase
    .from("contacts")
    .select("is_personal")
    .eq("organization_id", ctx.organizationId)
    .eq("id", contactId)
    .maybeSingle();
  return (contact as { is_personal?: boolean } | null)?.is_personal === true
    ? DEAL_CONTACT_PERSONAL
    : null;
}


const VALUE_OF_DEAL =
  "deal value × 100, in ANY currency (guarani too): R$ 249.90 → 24990; ₲125,000 → 12500000. The catalog price (preco_cents) does NOT follow this rule in a currency without cents: multiply by 100.";


const VALUE_RECURRING =
  "monthly fee × 100, separate from the one-time value (setup NEVER goes here): R$ 500/month → 50000.";


const RECURRENCE = {
  recurring_value_cents: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(VALUE_RECURRING),
  recurring_period: z
    .literal("monthly")
    .optional()
    .describe("Recurrence frequency: only 'monthly' for now. Left out with a monthly fee present, it's created as monthly."),
  recurring_months: z
    .number()
    .int()
    .min(1)
    .max(600)
    .optional()
    .describe("Contract duration in months. Left out = no end date (it isn't 12)."),
};


async function enrichLeads(
  ctx: McpContext,
  leads: Array<Record<string, unknown>>,
): Promise<Array<Record<string, unknown>>> {
  if (leads.length === 0) return leads;

  const names = await nomesDosAtendentesCom(
    ctx.supabase,
    ctx.organizationId,
    leads.map((l) => l.owner_user_id as string | null),
  );

  const stageIds = [
    ...new Set(leads.map((l) => l.stage_id).filter((id): id is string => Boolean(id))),
  ];
  const stageById = new Map<string, { id: string; name: string }>();
  if (stageIds.length > 0) {
    const { data } = await ctx.supabase
      .from("crm_stages")
      .select("id, name")
      .eq("organization_id", ctx.organizationId)
      .in("id", stageIds);
    for (const s of (data ?? []) as Array<{ id: string; name: string }>) {
      stageById.set(s.id, { id: s.id, name: s.name });
    }
  }

  return leads.map((l) => ({
    ...l,
    owner_user_name: l.owner_user_id
      ? (names.get(l.owner_user_id as string) ?? null)
      : null,
    stage: l.stage_id ? (stageById.get(l.stage_id as string) ?? null) : null,
  }));
}



const listInputShape = {
  pipeline_id: z.string().uuid().optional(),
  stage_id: z.string().uuid().optional(),
  status: z.enum(["open", "won", "lost"]).optional(),
  owner_user_id: z.string().uuid().optional(),

  lost_reason: z.string().min(1).max(500).optional(),

  lost_reason_category: z.string().min(1).max(40).optional(),
  limit: z.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
};

export const crmListLeads: McpToolDefinition<typeof listInputShape> = {
  name: "crm_list_leads",
  description:
    "Lists CRM leads filtering by pipeline, stage, status and owner. Base64 cursor for pagination. Governance per lead: owner_user_id + owner_user_name (only the owner's name, without email/phone), stage ({ id, name } readable besides stage_id) and tags[]. In a support conversation, it lists only the deals of this conversation's contact.",
  inputSchema: listInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const result = await listLeadsHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      {
        pipeline_id: input.pipeline_id,
        stage_id: input.stage_id,
        status: input.status,
        owner_user_id: input.owner_user_id,
        lost_reason: input.lost_reason,
        lost_reason_category: input.lost_reason_category,
        // Escopo do turno NA CONSULTA, antes do limite: filtrar a página depois

        contact_id: ctx.contatoDoTurno,
        limit: input.limit,
        cursor: input.cursor,
      },
    );
    return {
      leads: await enrichLeads(ctx, result.leads),
      cursor: result.cursor,
      has_more: result.has_more,
    };
  },
};



const getInputShape = {
  lead_id: z.string().uuid(),
};

export const crmGetLead: McpToolDefinition<typeof getInputShape> = {
  name: "crm_get_lead",
  description:
    "Returns a lead by UUID. Includes pipeline_id, stage_id, status, owner. Governance: owner_user_id + owner_user_name (only the name, without email/phone), stage ({ id, name } readable) and tags[]. In a support conversation, it only opens deals of this conversation's contact.",
  inputSchema: getInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const ofShift = ctx.contatoDoTurno;
    let lead: Record<string, unknown> | null = null;
    try {
      lead = await getLeadHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        input.lead_id,
      );
    } catch (e: unknown) {

      if (!(e instanceof ApiError) || e.status !== 404) throw e;


      const refusal = await refusalIfLeadOfPersonal(ctx, input.lead_id);
      if (refusal) return refusal;
      if (!ofShift) throw e;
      lead = null;
    }
    if (ofShift && (!lead || lead.contact_id !== ofShift)) return DEAL_OUTSIDE_OF_CONVERSATION;
    if (!lead) throw new Error("not_found");
    if ((lead as { organization_id?: string }).organization_id !== ctx.organizationId) {
      // Defesa em profundidade — service-role bypassa RLS.
      throw new Error("not_found");
    }
    const [enriched] = await enrichLeads(ctx, [lead]);
    return { lead: enriched };
  },
};



const createInputShape = {
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  title: z.string().min(2).max(200),
  description: z.string().max(2000).optional(),
  contact_id: z.string().uuid().optional(),
  value_cents: z.number().int().nonnegative().optional().describe(VALUE_OF_DEAL),
  ...RECURRENCE,
  currency: z.string().length(3).optional(),
  owner_user_id: z.string().uuid().optional(),

  owner_agent_id: z.string().uuid().optional(),
  expected_close_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  tags: z.array(z.string()).optional(),
  source: z.string().optional(),

  custom_fields: z.record(z.string(), z.unknown()).optional(),
};

export const crmCreateLead: McpToolDefinition<typeof createInputShape> = {
  name: "crm_create_lead",
  description:
    "Creates a lead in the given pipeline. Use it after qualifying a contact. Position is managed by the server.",
  inputSchema: createInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const parsed = createLeadSchema.parse({
      pipeline_id: input.pipeline_id,
      stage_id: input.stage_id,
      title: input.title,
      description: input.description ?? null,
      contact_id: input.contact_id ?? null,
      value_cents: input.value_cents ?? null,

      recurring_value_cents: input.recurring_value_cents ?? null,
      recurring_period: input.recurring_period,
      recurring_months: input.recurring_months ?? null,
      // Ausente, a moeda é a da organização (`createLeadHandler` a lê): um

      currency: input.currency,
      owner_user_id: input.owner_user_id ?? null,
      owner_agent_id: input.owner_agent_id ?? null,
      expected_close_date: input.expected_close_date ?? null,
      tags: input.tags ?? [],
      source: input.source ?? "ai_agent",
    });

    const conference = await conferirCamposPersonalizados(
      ctx,
      { pipelineId: input.pipeline_id },
      input.custom_fields,
    );
    const custom_fields = conference.custom_fields ?? input.custom_fields;
    const lead = await createLeadHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },


      {
        ...parsed,
        ...(custom_fields === undefined ? {} : { custom_fields }),
      },
    );
    return {
      lead,
      ...(conference.recusados.length > 0
        ? {
            campos_nao_gravados: conference.recusados,
            erro_de_ensino: conference.recusados.map((r) => r.mensagem).join(" "),
          }
        : {}),
    };
  },
};



const updateInputShape = {
  lead_id: z.string().uuid(),
  title: z.string().min(2).max(200).optional(),
  description: z.string().max(2000).optional(),
  contact_id: z.string().uuid().optional(),
  value_cents: z.number().int().nonnegative().optional().describe(VALUE_OF_DEAL),
  ...RECURRENCE,
  currency: z.string().length(3).optional(),
  owner_user_id: z.string().uuid().optional(),

  owner_agent_id: z.string().uuid().optional(),
  expected_close_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  tags: z.array(z.string()).optional(),

  custom_fields: z.record(z.string(), z.unknown()).optional(),
};

export const crmUpdateLead: McpToolDefinition<typeof updateInputShape> = {
  name: "crm_update_lead",
  description:
    "Updates a lead's editable fields. Stage transitions are via crm_move_lead_stage; status is managed by triggers.",
  inputSchema: updateInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { lead_id, ...rest } = input;
    const parsed = updateLeadSchema.parse(rest);


    const conference = await conferirCamposPersonalizados(ctx, { leadId: lead_id }, parsed.custom_fields);
    const lead = await updateLeadHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      lead_id,
      conference.custom_fields === undefined
        ? parsed
        : { ...parsed, custom_fields: conference.custom_fields },
    );
    return {
      lead,
      ...(conference.recusados.length > 0
        ? {
            campos_nao_gravados: conference.recusados,
            erro_de_ensino: conference.recusados.map((r) => r.mensagem).join(" "),
          }
        : {}),
    };
  },
};



const moveInputShape = {
  lead_id: z.string().uuid(),
  to_stage_id: z.string().uuid(),
  position_in_stage: z.number().finite().optional(),
  reason: z.string().max(500).optional(),
  /**
   * O motivo do ganho, quando o destino fecha o negócio como ganho (issue #1536).
   * Obrigatório só se o funil ligar `won_reason_required`;
   */
  won_reason: z.string().max(500).optional(),

  lost_reason: z.string().max(500).optional(),
};

export const crmMoveLeadStage: McpToolDefinition<typeof moveInputShape> = {
  name: "crm_move_lead_stage",
  description:
    "Moves a lead to another stage within the SAME pipeline. Audit records the from/to stage and reason. Moving to a loss stage requires lost_reason, with a reason from the pipeline's vocabulary. Taking the deal to ANOTHER pipeline is forbidden here and isn't one of your tools yet: don't promise the customer you'll change the pipeline — say you'll pass it to the team.",
  inputSchema: moveInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const lead = await moveLeadHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      input.lead_id,
      {
        to_stage_id: input.to_stage_id,
        position_in_stage: input.position_in_stage,
        reason: input.reason,
        won_reason: input.won_reason,
        lost_reason: input.lost_reason,
      },
    );
    return { lead };
  },
};




const resumeInputShape = {
  lead_id: z.string().uuid(),

  stage_id: z.string().uuid().optional(),
};

export const crmRetomarLead: McpToolDefinition<typeof resumeInputShape> = {
  name: "crm_retomar_lead",
  description:
    "Reopens a CLOSED deal (lost or won) as a NEW deal in the same pipeline, with the same contact, source='retomada' and retomado_de_lead_id pointing to the original — which is NOT changed (status and reason stay intact). It's what to do when the customer comes back after a closed sale and the team wants a new attempt recorded: in pipelines with reopening 'novo_negocio', crm_move_lead_stage returns 409 reabertura_cria_novo and this is the door that solves it. The original deal must be closed; an OPEN deal is refused (reabertura_lead_aberto).",
  inputSchema: resumeInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const lead = await retomarLeadHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      input.lead_id,
      { stage_id: input.stage_id },
    );
    return { lead };
  },
};



const fieldsOfDocumentShape = {
  lead_id: z.string().uuid(),

  attachment_id: z.string().uuid().optional(),
  campos: z
    .array(
      z.object({
        campo: z
          .string()
          .min(1)
          .max(40)
          .describe("The field's key IN THE deal's PIPELINE (pipeline.settings.fields)."),
        valor: z.string().min(1).max(2000).describe("The value read in the document, as text."),
        trecho: z
          .string()
          .max(500)
          .optional()
          .describe("The document excerpt the value came from. WITHOUT an excerpt the proposal is refused."),
      }),
    )
    .min(1)
    .max(25),
};


export const crmProposeLeadFieldsFromDocument: McpToolDefinition<typeof fieldsOfDocumentShape> = {
  name: "crm_propose_lead_fields_from_document",
  description:
    "Records, from a DOCUMENT you read (voucher, ticket, policy, hotel confirmation), PROPOSED values for a deal card's fields — the proposal waits for a PERSON to check and confirm field by field on a review screen, with the current value, the proposed one and the document excerpt in view. NOTHING is saved on the card by this call: never tell the customer the profile was updated — say the document's data was set aside for the team to check. Pass ONLY fields that exist in the deal's pipeline (pipeline.settings.fields, the CARD's fields), each value WITH the excerpt it came from (without an excerpt the proposal is refused). Refuses a field outside the pipeline, a contact profile field, a value equal to what's already on the card, a value outside the option list or outside the field's pattern, and a repeated proposal for the same field while another is waiting for a decision.",
  inputSchema: fieldsOfDocumentShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {


    const personal = await refusalIfLeadOfPersonal(ctx, input.lead_id);
    if (personal) return personal;

    const r = await proporCamposDoNegocio(ctx.supabase, {
      organizationId: ctx.organizationId,
      leadId: input.lead_id,
      campos: input.campos.map((c) => ({ campo: c.campo, valor: c.valor, trecho: c.trecho ?? null })),
      attachmentId: input.attachment_id ?? null,
      // ⚠️ `agent_id`, NUNCA `actor.id` — a coluna tem FK para `ai_agents`, e o
      // id do run/token quebraria o INSERT (a mesma decisão da proposta de …
      agentId: ctx.actor.type === "ai_agent" ? (ctx.actor.agent_id ?? null) : null,
    });

    if (r.criadas.length > 0) {
      // SÓ METADADO, e o comentário é o contrato: ids e campos, nunca os valores

      await audit({
        action: "lead.field_proposed",
        actorUserId: ctx.actor.type === "user" ? (ctx.actor.id as string) : null,
        organizationId: ctx.organizationId,
        resourceType: "crm_lead",
        resourceId: input.lead_id,
        requestId: ctx.requestId,
        metadata: {
          proposal_ids: r.criadas.map((c) => c.id),
          campos: r.criadas.map((c) => c.campo),
          attachment_id: input.attachment_id ?? null,
          origem: "documento",
        },
      });
    }

    return {
      propostas_criadas: r.criadas,
      recusadas: r.recusadas,
      mensagem:
        "The proposals went into the deal's review QUEUE; nobody saved the card yet. Tell the customer the document's data was set aside for the team to check — don't say the profile was updated.",
    };
  },
};
