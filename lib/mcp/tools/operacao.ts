
import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { ApiError } from "@/lib/api/types";
import {
  arquivarEtapa,
  atualizarEtapa,
  criarEtapa,
  lerFunil,
  corpo as corpoDoFunil,
} from "@/lib/leads/stage-operations";
import {
  criarEntradaAutomatica,
  definirEntradaAtiva,
  listarEntradasAutomaticas,
  recebimentosDaEntrada,
  type DepsDaOperacao,
} from "@/lib/operacao/entradas-automaticas";
import { listarMarcadores, listarTime } from "@/lib/operacao/marcadores-e-time";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";
import {
  CHAVE_DE_VALOR_MAX,
  VALOR_DE_VARIAVEL_MAX,
  contatoDoNegocio,
  listarModelosDeMensagem,
  preencherModeloDeMensagem,
} from "@/lib/operacao/modelos-de-mensagem";
import {
  definirRegraAtiva,
  execucoesDasRegras,
  listarRegrasAutomaticas,
} from "@/lib/operacao/regras-automaticas";
import type { McpContext, McpToolDefinition } from "../types";


function deps(ctx: McpContext): DepsDaOperacao {
  return {
    supabase: ctx.supabase,
    organizationId: ctx.organizationId,
    actor: ctx.actor,
    requestId: ctx.requestId,
  };
}



const listStagesShape = {
  pipeline_id: z.string().uuid(),
};

export const crmListStages: McpToolDefinition<typeof listStagesShape> = {
  name: "crm_list_stages",
  description:
    "Lists a pipeline's active stages, in board order, with id, name, slug, position, is_won/is_lost, win_probability (win probability 0-100 or null when the stage wasn't calibrated), expected_duration_hours (cooling window in HOURS, or null when the stage uses the 24 h default), description (the stage's criterion: when a card enters it, or null), agent_stage_hint (which step of the agent's pipeline the stage corresponds to: new|contacted|qualifying|qualified|negotiating|won|lost, or null when there's no equivalent) and the authorship of the last configuration change (last_change_actor_kind: user|ai|system). Use it before moving a lead or creating a new stage, so you don't duplicate an existing column.",
  inputSchema: listStagesShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const stages = await lerFunil(ctx.supabase, ctx.organizationId, input.pipeline_id);
    if (!stages) {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, "Pipeline not found.");
    }
    return corpoDoFunil(stages);
  },
};

const createStageShape = {
  pipeline_id: z.string().uuid(),
  name: z.string().min(1).max(80),
};

export const crmCreateStage: McpToolDefinition<typeof createStageShape> = {
  name: "crm_create_stage",
  description:
    "Creates a stage at the END of the given pipeline. The slug and position are calculated on the server. Refuses a name the user would read as a duplicate (ignores accents and case). Doesn't create a won/lost stage — for that use crm_update_stage afterwards.",
  inputSchema: createStageShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { stageId, funil: pipeline } = await criarEtapa(deps(ctx), {
      pipelineId: input.pipeline_id,
      nome: input.name,
    });
    return { stage_id: stageId, ...pipeline };
  },
};

const updateStageShape = {
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  name: z.string().min(1).max(80).optional(),
  is_won: z.boolean().optional(),
  is_lost: z.boolean().optional(),

  after_stage_id: z.string().uuid().nullable().optional(),

  win_probability: z.number().int().min(0).max(100).nullable().optional(),

  expected_duration_hours: z.number().int().min(1).max(8760).nullable().optional(),
};

export const crmUpdateStage: McpToolDefinition<typeof updateStageShape> = {
  name: "crm_update_stage",
  description:
    "Renames, reorders, calibrates the win probability (win_probability, 0-100; null clears the calibration and the forecast starts reporting the stage without a probability), adjusts the cooling window (expected_duration_hours, in HOURS from 1 to 8760; null goes back to the 24 h default) or changes a stage's outcome role (is_won/is_lost). after_stage_id is the id of the stage to the LEFT (null = first column), not a position number. Moving the won/lost mark to another stage is allowed; REMOVING it without a replacement isn't — the pipeline would have nowhere to close deals.",
  inputSchema: updateStageShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const request: Parameters<typeof atualizarEtapa>[1]["pedido"] = {};
    if (input.name !== undefined) request.name = input.name;
    if (input.is_won !== undefined) request.is_won = input.is_won;
    if (input.is_lost !== undefined) request.is_lost = input.is_lost;
    if (input.after_stage_id !== undefined) request.depois_de = input.after_stage_id;
    if (input.win_probability !== undefined) request.win_probability = input.win_probability;
    if (input.expected_duration_hours !== undefined) {
      request.expected_duration_hours = input.expected_duration_hours;
    }
    if (Object.keys(request).length === 0) {
      throw new ApiError(
        422,
        "unprocessable_entity",
        undefined,
        ctx.requestId,
        "Say what to change in the stage: the name, the order, the cooling window or its role in the deal's outcome.",
      );
    }
    const { funil: pipeline } = await atualizarEtapa(deps(ctx), {
      pipelineId: input.pipeline_id,
      stageId: input.stage_id,
      pedido: request,
    });
    return pipeline;
  },
};

const archiveStageShape = {
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  /** Para onde vão os leads que estão nela. Obrigatório se a etapa não estiver vazia. */
  move_leads_to_stage_id: z.string().uuid().nullable().default(null),
};

export const crmArchiveStage: McpToolDefinition<typeof archiveStageShape> = {
  name: "crm_archive_stage",
  description:
    "Archives a stage (never deletes it — crm_leads_stage_id_fkey is ON DELETE RESTRICT and the history points to it). Requires move_leads_to_stage_id when the stage has leads; the destination can't be the won or lost stage (it would close the deals). Each moved lead gets an activity on its own timeline explaining why.",
  inputSchema: archiveStageShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { funil: pipeline, negociosMovidos: dealsMoved } = await arquivarEtapa(deps(ctx), {
      pipelineId: input.pipeline_id,
      stageId: input.stage_id,
      destinoId: input.move_leads_to_stage_id,
    });
    return { leads_movidos: dealsMoved, ...pipeline };
  },
};



const listTagsShape = {
  limit: z.number().int().min(1).max(200).default(60),
};

export const crmListTags: McpToolDefinition<typeof listTagsShape> = {
  name: "crm_list_tags",
  description:
    "Lists the tags the organization already uses, with each one's conversation count and whether it's in the org's canonical vocabulary. Call it BEFORE crm_manage_tags: applying 'vip-customer' when 'vip' already exists breaks the operators' filters. Sorted by most used.",
  inputSchema: listTagsShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return { marcadores: await listarMarcadores(deps(ctx), { limite: input.limit }) };
  },
};



const listTemplatesShape = {
  incluir_pessoais: z.boolean().default(false),
};

export const crmListMessageTemplates: McpToolDefinition<typeof listTemplatesShape> = {
  name: "crm_list_message_templates",
  description:
    "Lists the organization's SHARED quick replies: title, body with the {{...}} placeholders, `variaveis` (the placeholders the body uses), the shortcut and whether it's shared or personal. Use it when the company has already decided how it says something, instead of writing from scratch. Each agent's PERSONAL templates do NOT go in the list — `incluir_pessoais` only shows the calling user's own, and an integration token has no personal template at all.",
  inputSchema: listTemplatesShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return {
      modelos: await listarModelosDeMensagem(deps(ctx), {
        incluirPessoais: input.incluir_pessoais,
      }),
    };
  },
};

const renderTemplateShape = {
  template_id: z.string().uuid(),
  contact_id: z.string().uuid().optional(),
  lead_id: z.string().uuid().optional(),
  valores: z
    .record(
      z.string().regex(/^[a-z_]+$/).max(CHAVE_DE_VALOR_MAX),
      z.string().max(VALOR_DE_VARIAVEL_MAX),
    )
    .optional()
    .describe(
      "Values for the placeholders that DON'T come from the contact or the deal — form link, open amount, protocol number: { link_formulario: \"https://…\" }. The keys are the placeholders the template uses (see `variaveis` in crm_list_message_templates).",
    ),
};


function writeValues(args: Record<string, unknown>): Record<string, unknown> {
  const values = args.valores;
  if (!values || typeof values !== "object") return args;
  return { ...args, valores: Object.keys(values).sort() };
}

export const crmRenderMessageTemplate: McpToolDefinition<typeof renderTemplateShape> = {
  name: "crm_render_message_template",
  description:
    "Fills in a quick reply with the given contact/lead data and returns the TEXT — it doesn't send anything. `valores` fills in what only the caller knows (link, amount, protocol); a variable outside the format, outside the contact/deal or that the template doesn't use is REFUSED with its name. It also returns `lacunas`: the placeholders left without a value. If there's a gap, DON'T send the text as it is: 'Hello , how are you?' reaches the customer like that. In a support conversation, it only fills in with this conversation's contact's data (without contact_id or lead_id, it uses that contact).",
  inputSchema: renderTemplateShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  redigirParaAuditoria: writeValues,
  handler: async (input, ctx) => {

    // contexto de CONFIANÇA (injetado pelo runtime, nunca escrito pelo …
    const ofShift = ctx.contatoDoTurno;
    const leadId = ofShift && input.lead_id === ofShift ? undefined : input.lead_id;
    if (ofShift) {
      const outsideOfShift =
        (input.contact_id !== undefined && input.contact_id !== ofShift) ||
        (leadId !== undefined && (await contatoDoNegocio(deps(ctx), leadId)) !== ofShift);
      if (outsideOfShift) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — filling in a quick reply with the data of someone who isn't this customer isn't yours to do; carry on the conversation with whoever is talking.",
        };
      }
    }
    return preencherModeloDeMensagem(deps(ctx), {
      templateId: input.template_id,
      contactId: input.contact_id ?? ofShift,
      leadId,
      valores: input.valores,
    });
  },
};



const listSourcesShape = {
  only_active: z.boolean().default(false),
};

export const crmListWebhookSources: McpToolDefinition<typeof listSourcesShape> = {
  name: "crm_list_webhook_sources",
  description:
    "Lists the org's automatic contact inputs: name, whether it's active, which pipeline/stage it sends to, when it last received and the authorship of the last change. The secret never comes out — only `has_secret`.",
  inputSchema: listSourcesShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return { entradas: await listarEntradasAutomaticas(deps(ctx), { apenasAtivas: input.only_active }) };
  },
};

const sourceEventsShape = {
  source_id: z.string().uuid(),
  limit: z.number().int().min(1).max(50).default(20),
};

export const crmListWebhookSourceEvents: McpToolDefinition<typeof sourceEventsShape> = {
  name: "crm_list_webhook_source_events",
  description:
    "An automatic input's latest receipts: when it arrived, whether the signature was valid, the status and the NAMES of the fields that came. The VALUES aren't returned (they're the personal data of whoever filled in the form) — to diagnose 'the site sends full_name and the input expects name', the names are enough.",
  inputSchema: sourceEventsShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return {
      recebimentos: await recebimentosDaEntrada(deps(ctx), {
        id: input.source_id,
        limite: input.limit,
      }),
    };
  },
};

const createSourceShape = {
  name: z.string().min(1).max(120),
  default_pipeline_id: z.string().uuid(),
  default_stage_id: z.string().uuid(),
  /** Segredo opcional de assinatura. Cifrado no servidor; nunca volta em leitura. */
  secret: z.string().min(16).max(200).optional(),
};

export const crmCreateWebhookSource: McpToolDefinition<typeof createSourceShape> = {
  name: "crm_create_webhook_source",
  description:
    "Creates an automatic contact input and returns the path_token of the capture URL. The pipeline and stage have to be from the SAME organization and the stage has to belong to the pipeline; an archived stage is refused (the contacts would land in a column off the board). The input is created ACTIVE: from then on, any POST to the URL becomes a contact.",
  inputSchema: createSourceShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // Segredo nunca fica em claro no banco (migration 0041). Sem chave de cifra

    let secretEncrypted: string | null = null;
    if (input.secret) {
      secretEncrypted = await encryptWebhookSecret(createAdminClient(), input.secret);
      if (secretEncrypted === null) {
        throw new ApiError(
          422,
          "encryption_unavailable",
          undefined,
          ctx.requestId,
          "Couldn't store the secret securely. Create the input without a secret or ask for the database encryption key to be set up.",
        );
      }
    }

    return criarEntradaAutomatica(deps(ctx), {
      name: input.name,
      default_pipeline_id: input.default_pipeline_id,
      default_stage_id: input.default_stage_id,
      secret_encrypted: secretEncrypted,
    });
  },
};

const setSourceActiveShape = {
  source_id: z.string().uuid(),
  is_active: z.boolean(),
};

export const crmSetWebhookSourceActive: McpToolDefinition<typeof setSourceActiveShape> = {
  name: "crm_set_webhook_source_active",
  description:
    "Turns an automatic contact input on or off. Turning it off makes the form already published on the customer's site STOP becoming contacts immediately — nobody on the other side is notified. Confirm with a human before turning it off.",
  inputSchema: setSourceActiveShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    return definirEntradaAtiva(deps(ctx), { id: input.source_id, ativa: input.is_active });
  },
};



const listRulesShape = {
  only_active: z.boolean().default(false),
};

export const crmListAutomationRules: McpToolDefinition<typeof listRulesShape> = {
  name: "crm_list_automation_rules",
  description:
    "Lists the org's automatic rules: name, whether it's on, which event triggers it, the TYPES of action it executes, how many conditions it has, when it last ran and how many times. The actions' configuration (destination URL, secret, text) isn't returned.",
  inputSchema: listRulesShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return { regras: await listarRegrasAutomaticas(deps(ctx), { apenasAtivas: input.only_active }) };
  },
};

const listRunsShape = {
  rule_id: z.string().uuid().optional(),
  only_failures: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(20),
};

export const crmListAutomationRuns: McpToolDefinition<typeof listRunsShape> = {
  name: "crm_list_automation_runs",
  description:
    "History of what the automatic rules triggered (most recent first): which rule, status (success|partial|failed), when, and the detail ONLY of the actions that failed. Use only_failures=true to answer 'what stopped working?'. Without rule_id, it brings the whole org.",
  inputSchema: listRunsShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return {
      execucoes: await execucoesDasRegras(deps(ctx), {
        ruleId: input.rule_id,
        limite: input.limit,
        apenasFalhas: input.only_failures,
      }),
    };
  },
};

const setRuleActiveShape = {
  rule_id: z.string().uuid(),
  is_active: z.boolean(),
};

export const crmSetAutomationRuleActive: McpToolDefinition<typeof setRuleActiveShape> = {
  name: "crm_set_automation_rule_active",
  description:
    "Turns an automatic rule on or off. TURNING IT ON makes the rule run on its own on EVERY matching event, indefinitely, with nobody watching — and the actions can send messages to the customer or send data outside the company. Check the actions with crm_list_automation_rules first, and confirm with a human. Creating, editing and deleting rules isn't possible here, on purpose.",
  inputSchema: setRuleActiveShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    return definirRegraAtiva(deps(ctx), { id: input.rule_id, ativa: input.is_active });
  },
};



const listTeamShape = {};

export const crmListTeamMembers: McpToolDefinition<typeof listTeamShape> = {
  name: "crm_list_team_members",
  description:
    "Lists who works in the organization: user_id, name, role (viewer|agent|manager|admin) and whether the invite is still pending. It's the user_id that crm_assign_conversation consumes; the `nome` exists so the AI can write a routing rule citing people, not UUIDs (issue #1539). It stays WITHOUT email: what comes out of here goes into a model's context, and each person's personal identity takes no part in any routing decision (LGPD minimum of team/assignable). Read only: changing roles isn't possible here.",
  inputSchema: listTeamShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (_input, ctx) => {
    const time = await listarTime(deps(ctx));


    const names = await nomesDosAtendentesCom(
      ctx.supabase,
      ctx.organizationId,
      time.map((p) => p.user_id),
    );
    return { time: time.map((p) => ({ ...p, nome: names.get(p.user_id) ?? null })) };
  },
};
