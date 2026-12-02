
import { z } from "zod";

import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";
import { TETO_DA_FRASE_DO_AVISO } from "@/lib/escalacao/frase-do-aviso-configurada";



export const AGENT_MODELS = [
  "anthropic/claude-sonnet-4-6",
  "anthropic/claude-haiku-4-5",
  "anthropic/claude-opus-4-7",
] as const;

export const agentModelSchema = z.enum(AGENT_MODELS);
export type AgentModel = z.infer<typeof agentModelSchema>;

// Guardrails (5 kinds — Spec 05 §8.1)

export const guardrailKindEnum = z.enum([
  "regex_output_block",
  "rag_must_hit",
  "regex_input_block",
  "window_check",
  "contact_flag",
]);
export type GuardrailKind = z.infer<typeof guardrailKindEnum>;

const guardrailRegexOutputBlock = z.object({
  kind: z.literal("regex_output_block"),
  pattern: z.string().min(1),
  flags: z.string().optional().default("i"),
  reason: z.string().min(1),
});

const guardrailRagMustHit = z.object({
  kind: z.literal("rag_must_hit"),
  min_citations: z.number().int().min(1).max(10).default(1),
  reason: z.string().min(1),
});

const guardrailRegexInputBlock = z.object({
  kind: z.literal("regex_input_block"),
  pattern: z.string().min(1),
  flags: z.string().optional().default("i"),
  reason: z.string().min(1),
});

const guardrailWindowCheck = z.object({
  kind: z.literal("window_check"),
  start_hour: z.number().int().min(0).max(23),
  end_hour: z.number().int().min(0).max(23),
  timezone: z.string().default("America/Sao_Paulo"),
  reason: z.string().min(1),
});

const guardrailContactFlag = z.object({
  kind: z.literal("contact_flag"),
  field: z.enum(["force_human", "is_blocked", "is_vip"]),
  expected: z.boolean(),
  reason: z.string().min(1),
});

export const guardrailItemSchema = z.discriminatedUnion("kind", [
  guardrailRegexOutputBlock,
  guardrailRagMustHit,
  guardrailRegexInputBlock,
  guardrailWindowCheck,
  guardrailContactFlag,
]);
export type GuardrailItem = z.infer<typeof guardrailItemSchema>;

export const guardrailsSchema = z.array(guardrailItemSchema).max(50);
export type Guardrails = z.infer<typeof guardrailsSchema>;



export const AGENT_VOICE_OPTIONS = [
  "marin",
  "cedar",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
] as const;
export const agentVoiceSchema = z.enum(AGENT_VOICE_OPTIONS);
export type AgentVoice = z.infer<typeof agentVoiceSchema>;



export const AGENT_VOICE_MODEL_OPTIONS = [
  "gpt-realtime",
  "gpt-realtime-mini",
  "gpt-realtime-2.1",
  "gpt-realtime-2.1-mini",
  "gpt-4o-realtime-preview",
  "gpt-4o-mini-realtime-preview",
] as const;
export const agentVoiceModelSchema = z.enum(AGENT_VOICE_MODEL_OPTIONS);
export type AgentVoiceModel = z.infer<typeof agentVoiceModelSchema>;

export const agentConfigSchema = z.object({
  temperature: z.number().min(0).max(2).default(0.4),
  max_tokens: z.number().int().min(64).max(4096).default(1024),
  context_message_window: z.number().int().min(1).max(50).default(20),
  rag_top_k: z.number().int().min(1).max(20).default(5),
  rag_similarity_threshold: z.number().min(0).max(1).default(0.4),


  sentiment_threshold: z.number().min(0).max(1).default(DEFAULT_SENTIMENT_THRESHOLD),


  voice: agentVoiceSchema.default("marin"),


  voice_speed: z.number().min(0.25).max(1.5).default(0.85),
  voice_model: agentVoiceModelSchema.default("gpt-realtime"),

  voz_voice_id: z.string().trim().min(1).max(200).nullable().optional(),

  agenda_na_ligacao: z.boolean().default(false),

  aceita_comandos_celular: z.boolean().default(false),

  mcp_externo_no_atendimento: z.boolean().default(false),

  knowledge_mode: z.enum(["busca", "leitura_direta"]).default("busca"),

  aviso_de_handoff: z.string().max(TETO_DA_FRASE_DO_AVISO).nullable().optional(),
});
export type AgentConfig = z.infer<typeof agentConfigSchema>;

export const AGENT_CONFIG_DEFAULTS: AgentConfig = {
  temperature: 0.4,
  max_tokens: 1024,
  context_message_window: 20,
  rag_top_k: 5,
  rag_similarity_threshold: 0.4,
  voice: "marin",
  voice_speed: 0.85,
  voice_model: "gpt-realtime",
  aceita_comandos_celular: false,
  mcp_externo_no_atendimento: false,
  agenda_na_ligacao: false,
  knowledge_mode: "busca",
  sentiment_threshold: DEFAULT_SENTIMENT_THRESHOLD,
};

// PATCH / CREATE schemas



const cfg = agentConfigSchema.shape;
export const agentConfigPatchSchema = agentConfigSchema
  .extend({
    temperature: cfg.temperature.removeDefault(),
    max_tokens: cfg.max_tokens.removeDefault(),
    context_message_window: cfg.context_message_window.removeDefault(),
    rag_top_k: cfg.rag_top_k.removeDefault(),
    rag_similarity_threshold: cfg.rag_similarity_threshold.removeDefault(),
    voice: cfg.voice.removeDefault(),
    voice_speed: cfg.voice_speed.removeDefault(),
    voice_model: cfg.voice_model.removeDefault(),
    aceita_comandos_celular: cfg.aceita_comandos_celular.removeDefault(),
    mcp_externo_no_atendimento: cfg.mcp_externo_no_atendimento.removeDefault(),
    agenda_na_ligacao: cfg.agenda_na_ligacao.removeDefault(),


    knowledge_mode: cfg.knowledge_mode.removeDefault(),


    sentiment_threshold: cfg.sentiment_threshold.removeDefault(),
  })
  .partial();

export const agentPatchSchema = z
  .object({
    operation_mode: z.enum(["automatic", "assisted"]).optional(),
    paused_at: z.iso.datetime().nullable().optional(),
    name: z.string().min(2).max(120).optional(),
    description: z.string().max(500).nullable().optional(),
    is_active: z.boolean().optional(),
    model: agentModelSchema.optional(),
    system_prompt: z.string().min(20).max(10000).optional(),
    config: agentConfigPatchSchema.optional(),
    guardrails: guardrailsSchema.optional(),
  })
  .strict();
export type AgentPatch = z.infer<typeof agentPatchSchema>;

export const agentCreateSchema = z
  .object({
    name: z.string().min(2).max(120),
    description: z.string().max(500).nullable().optional(),
    model: agentModelSchema.optional(),
    system_prompt: z
      .string()
      .min(20)
      .max(10000)
      .default(
        "You're a store assistant. Reply clearly and courteously, in English. Use the knowledge base below when relevant.",
      ),
  })
  .strict();
export type AgentCreate = z.infer<typeof agentCreateSchema>;



export const SYSTEM_PROMPT_PLACEHOLDERS: Array<{ token: string; description: string }> = [
  { token: "{{vocabulary.lead}}", description: "Tenant vocabulary for 'lead' (e.g., customer)" },
  { token: "{{vocabulary.deal}}", description: "Tenant vocabulary for 'deal' (e.g., order)" },
  { token: "{{vocabulary.won}}", description: "Tenant vocabulary for 'won' (e.g., paid)" },
  {
    token: "{{vocabulary.lost}}",
    description: "Tenant vocabulary for 'lost' (e.g., canceled)",
  },
  { token: "{{contact_name}}", description: "Name of the contact in support" },
  { token: "{{contact_locale}}", description: "Contact's locale (e.g., pt-BR)" },
  { token: "{{recent_messages}}", description: "Last N messages in the conversation" },
  { token: "{{retrieved_chunks}}", description: "Knowledge base excerpts (RAG)" },
];
