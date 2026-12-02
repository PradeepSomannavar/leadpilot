/**
 * Zod schemas + cross-reference validators for the AI Agents module (mcp_agent kind).
 * Spec 10 §3.2 + §4.3 + §4.5.
 */
import { z } from "zod";
import { normalizarTags, TAMANHO_MAXIMO_DA_TAG } from "@/lib/contacts/tag-normalizada";
import { ehToolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { ESCOLHAS_NO_ENVIO } from "@/lib/agenda/escolha-no-envio";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools/catalog";
import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";
import { TETO_DO_PUBLICO } from "@/lib/agent-engine/agent/publico-do-gatilho";
import { IDS_DE_PROVEDOR } from "@/lib/ai/pontos/provedores";


export const PROVIDERS = IDS_DE_PROVEDOR;
export type Provider = (typeof PROVIDERS)[number];

const UUID = z.string().uuid();

const triggerConfigSchema = z
  .object({
    events: z.array(z.enum(["message"])).default(["message"]),
    filters: z
      .object({
        ignore_groups: z.boolean().default(true),
        ignore_self: z.boolean().default(true),
        keyword_regex: z.string().nullable().optional().default(null),
        business_hours: z
          .object({
            timezone: z.string(),
            start: z.string(),
            end: z.string(),
            weekdays: z.array(z.number().int().min(0).max(6)),


            notice: z.string().max(1000).nullable().optional(),


            notice_feriado: z.string().max(1000).nullable().optional(),


            fechado_em_feriado_nacional: z.boolean().optional(),
          })
          .nullable()
          .optional()
          .default(null),


        include_tags: z.array(z.string().trim().min(1).max(60)).max(TETO_DO_PUBLICO).default([]),
        exclude_tags: z.array(z.string().trim().min(1).max(60)).max(TETO_DO_PUBLICO).default([]),
        include_pipeline_ids: z.array(UUID).max(TETO_DO_PUBLICO).default([]),
        exclude_pipeline_ids: z.array(UUID).max(TETO_DO_PUBLICO).default([]),


        include_sources: z.array(z.string().trim().min(1).max(60)).max(TETO_DO_PUBLICO).default([]),
        exclude_sources: z.array(z.string().trim().min(1).max(60)).max(TETO_DO_PUBLICO).default([]),
      })
      .default({
        ignore_groups: true,
        ignore_self: true,
        keyword_regex: null,
        business_hours: null,
        include_tags: [],
        exclude_tags: [],
        include_pipeline_ids: [],
        exclude_pipeline_ids: [],
        include_sources: [],
        exclude_sources: [],
      }),
    concurrency: z.enum(["one_per_conversation", "one_per_contact"]).default("one_per_conversation"),
  })
  .strict();

export type TriggerConfig = z.infer<typeof triggerConfigSchema>;

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;


const followupSendWindowSchema = z
  .object({
    start: z.string().regex(HHMM),
    end: z.string().regex(HHMM),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  })
  .strict()
  .refine((window) => window.end > window.start, {
    path: ["end"],
    message: "followup_window_end_must_be_after_start",
  });


const followupConfigObjectSchema = z
  .object({
    enabled: z.boolean().default(false),
    flow_pointer_ids: z.array(UUID).max(20).default([]),
    send_window: followupSendWindowSchema.nullable().optional().default(null),
    callback_enabled: z.boolean().optional(),

    quando_ha_compromisso: z.enum(ESCOLHAS_NO_ENVIO).optional(),
  })
  .strict();

const followupConfigSchema = followupConfigObjectSchema.default({
  enabled: false,
  flow_pointer_ids: [],
  send_window: null,
});

const followupPatchSchema = followupConfigObjectSchema
  .extend({
    enabled: followupConfigObjectSchema.shape.enabled.removeDefault(),
    flow_pointer_ids: followupConfigObjectSchema.shape.flow_pointer_ids.removeDefault(),
    send_window: followupConfigObjectSchema.shape.send_window.removeDefault(),
    callback_enabled: followupConfigObjectSchema.shape.callback_enabled,
  })
  .partial();

export type FollowupConfig = z.infer<typeof followupConfigSchema>;

const versionShapeSchema = z
  .object({
    system_prompt: z.string().trim().min(10).max(20000),
    provider: z.enum(PROVIDERS),
    model: z.string().trim().min(1).max(120),

    credential_id: UUID.nullable(),
    tool_ids: z
      .array(z.string().min(1).max(120))
      // O mesmo teto que a tela mostra ("13 de 20") é o que o servidor recusa —
      // ver `lib/mcp/tools/selecao-por-pacote.ts` para o porquê do número.
      .max(TETO_TOOLS_POR_AGENTE)
      .default([])
      // Catálogo compilado OU ferramenta remota escolhida pelo agente (item 6,
      // `mcp_externo:<leitura|escrita>:<nome>`): recusar a remota aqui faria a
      // tela salvar e a publicação devolver `tool_id_invalid`.
      .refine(
        (ids) =>
          ids.every((id) =>
            ehToolIdRemoto(id) || (VALID_TOOL_IDS as readonly string[]).includes(id),
          ),
        { message: "tool_id_invalid" },
      ),
    trigger_config: triggerConfigSchema.optional(),

    channel_session_id: UUID.nullable(),
    max_steps: z.number().int().min(1).max(25).default(10),
    token_budget: z.number().int().min(1000).max(500000).default(50000),
    cost_budget_cents: z.number().int().min(1).max(10000).default(50),
    history_message_window: z.number().int().min(0).max(200).default(20),
    history_token_window: z.number().int().min(0).max(50000).default(8000),
    handoff_keywords: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .default(["talk to a human", "human agent", "real person"]),
    handoff_tool_enabled: z.boolean().default(true),


    handoff_legal_enabled: z.boolean().default(true),


    image_vision_enabled: z.boolean().default(true),
    proposal_ai_draft_enabled: z.boolean().default(true),
    cases_enabled: z.boolean().default(false),


    split_messages: z.boolean().default(false),
    split_max_chars: z.number().int().min(80).max(4000).default(600),

    inbound_debounce_ms: z.number().int().min(0).max(60000).nullable().optional(),

    reply_min_interval_ms: z.number().int().min(0).max(600000).nullable().optional(),
    followup: followupConfigSchema,

    voz_enabled: z.boolean().default(false),


    voz_quando: z.enum(["nunca", "espelhar", "sempre", "quando_pede"]).default("espelhar"),
    operator_enabled: z.boolean().default(false),


    operator_model: z.string().trim().min(1).max(120).nullable().default(null),


    operator_tool_ids: z
      .array(z.string().min(1).max(120))
      .max(TETO_TOOLS_POR_AGENTE)
      .default([])
      // Catálogo compilado OU ferramenta remota escolhida pelo agente (item 6,
      // `mcp_externo:<leitura|escrita>:<nome>`): recusar a remota aqui faria a
      // tela salvar e a publicação devolver `tool_id_invalid`.
      .refine(
        (ids) =>
          ids.every((id) =>
            ehToolIdRemoto(id) || (VALID_TOOL_IDS as readonly string[]).includes(id),
          ),
        { message: "tool_id_invalid" },
      ),

    pipeline_ids: z.array(z.string().uuid()).default([]),

    knowledge_source_ids: z.array(z.string().uuid()).default([]),

    skill_names: z
      .array(z.string().trim().min(1).max(120))
      .max(100)
      .transform((names) => [...new Set(names)])
      .nullable()
      .default(null),
  })
  .strict();

export type VersionInput = z.infer<typeof versionShapeSchema>;

export const versionCreateSchema = versionShapeSchema;

/** Edits permitted only on draft versions. Omitted fields never receive create defaults. */
export const versionPatchSchema = versionShapeSchema
  .extend({
    tool_ids: versionShapeSchema.shape.tool_ids.removeDefault(),
    max_steps: versionShapeSchema.shape.max_steps.removeDefault(),
    token_budget: versionShapeSchema.shape.token_budget.removeDefault(),
    cost_budget_cents: versionShapeSchema.shape.cost_budget_cents.removeDefault(),
    history_message_window: versionShapeSchema.shape.history_message_window.removeDefault(),
    history_token_window: versionShapeSchema.shape.history_token_window.removeDefault(),
    handoff_keywords: versionShapeSchema.shape.handoff_keywords.removeDefault(),
    handoff_tool_enabled: versionShapeSchema.shape.handoff_tool_enabled.removeDefault(),
    handoff_legal_enabled: versionShapeSchema.shape.handoff_legal_enabled.removeDefault(),
    image_vision_enabled: versionShapeSchema.shape.image_vision_enabled.removeDefault(),
    proposal_ai_draft_enabled: versionShapeSchema.shape.proposal_ai_draft_enabled.removeDefault(),
    cases_enabled: versionShapeSchema.shape.cases_enabled.removeDefault(),
    split_messages: versionShapeSchema.shape.split_messages.removeDefault(),
    split_max_chars: versionShapeSchema.shape.split_max_chars.removeDefault(),
    followup: followupPatchSchema,
    operator_enabled: versionShapeSchema.shape.operator_enabled.removeDefault(),
    operator_model: versionShapeSchema.shape.operator_model.removeDefault(),
    operator_tool_ids: versionShapeSchema.shape.operator_tool_ids.removeDefault(),
    pipeline_ids: versionShapeSchema.shape.pipeline_ids.removeDefault(),
    knowledge_source_ids: versionShapeSchema.shape.knowledge_source_ids.removeDefault(),
    skill_names: versionShapeSchema.shape.skill_names.removeDefault(),
    voz_enabled: versionShapeSchema.shape.voz_enabled.removeDefault(),
    voz_quando: versionShapeSchema.shape.voz_quando.removeDefault(),
  })
  .partial();

export const agentMcpCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    priority: z.number().int().min(0).max(1000).default(0),
    version: versionShapeSchema,
  })
  .strict();

export const agentMcpPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    priority: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

export const publishSchema = z.object({ version_id: UUID }).strict();


export const LIMITE_DO_HISTORICO_EM_MENSAGENS = 30;
export const LIMITE_DO_HISTORICO_EM_CARACTERES = 20_000;


export const testeHistoryMessageSchema = z
  .object({
    direction: z.enum(["inbound", "outbound"]),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

export const testRunSchema = z
  .object({
    sample_message: z.string().trim().min(1).max(4000),
    history: z
      .array(testeHistoryMessageSchema)
      .max(LIMITE_DO_HISTORICO_EM_MENSAGENS)
      .optional(),
    sample_contact: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        phone: z.string().trim().min(3).max(40).optional(),
      })
      .optional(),


    sample_tags: z
      .array(z.string().max(TAMANHO_MAXIMO_DA_TAG))
      .max(20)
      .transform((tags) => normalizarTags(tags))
      .optional(),
  })
  .strict();

export const runsListQuerySchema = z
  .object({
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    status: z
      .enum(["pending", "running", "completed", "failed", "aborted", "handoff"])
      .optional(),
  })
  .strict();

export type PublishErrorCode =
  | "agent_not_found"
  | "agent_archived"
  | "version_not_found"
  | "existing_version_requires_review"
  | "version_invalid_state"
  | "credential_missing"
  | "credential_not_found"
  | "credential_inactive"
  | "credential_not_validated"
  | "credential_provider_mismatch"
  | "channel_session_not_found"
  | "channel_session_offline"
  | "model_not_found"
  | "tool_id_invalid";

export const PUBLISH_ERROR_CODES: ReadonlySet<string> = new Set<PublishErrorCode>([
  "agent_not_found",
  "agent_archived",
  "version_not_found",
  "version_invalid_state",
  "existing_version_requires_review",
  "credential_missing",
  "credential_not_found",
  "credential_inactive",
  "credential_not_validated",
  "credential_provider_mismatch",
  "channel_session_not_found",
  "channel_session_offline",
  "model_not_found",
  "tool_id_invalid",
]);
