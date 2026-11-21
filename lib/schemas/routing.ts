/** Zod schemas do roteamento de atendimento (G5-01 — spec 13 §3.4/§3.5/§5). */
import { z } from "zod";

import { VISIBILITY_MODES as MODOS_DE_VISIBILIDADE } from "@/lib/auth/types";
import { PRAZO_MAX_MINUTOS, PRAZO_MAX_MINUTOS_DEVOLUCAO, PRAZO_MIN_MINUTOS } from "@/lib/escalacao/devolucao-automatica";
import { fusoValido } from "@/lib/tempo/fusos";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Modos de roteamento. `manual` e `round_robin` são o MVP (decisão G1-06b); */
export const ROUTING_MODES = ["manual", "round_robin", "load"] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

/**
 * organizations.settings.routing. Default mode = "manual" (round_robin é opt-in,
 * derivado de G1-06b). Defaults dos knobs = spec 13 §3.5.
 */
export const routingConfigSchema = z.object({
  mode: z.enum(ROUTING_MODES).default("manual"),
  max_retries: z.number().int().min(0).max(20).default(5),
  backoff_seconds: z.number().int().min(1).max(3600).default(60),
  /**
   * Prazo, em minutos, para devolver ao agente de IA uma conversa que ficou
   * com uma pessoa e não teve mais nenhum sinal dela.
   */
  handoff_return_after_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS_DEVOLUCAO)
    .nullable()
    .default(null),
  /**
   * Quantos minutos a IA fica calada numa conversa depois que alguém da equipe
   * responde por FORA do CRM (pelo celular, no próprio aplicativo do canal). …
   */
  manual_reply_silence_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS)
    .nullable()
    .default(null),
  /**
   * Prazo, em minutos, para DEVOLVER AO RODÍZIO a conversa que o rodízio
   * entregou e ninguém respondeu (issue #2985, fatia 1).
   */
  unanswered_return_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS)
    .nullable()
    .default(null),
  /**
   * "A conversa fica com quem atendeu" (ideia de @gustavorodcruz96, #1527).
   * Desligado = o comportamento de sempre:
   */
  conversation_stays_with_attendant: z.boolean().default(false),
});
export type RoutingConfig = z.infer<typeof routingConfigSchema>;

/** Lê o ajuste "a conversa fica com quem atendeu" sem nunca lançar. */
export function conversaFicaComQuemAtendeu(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const routing = (settings as Record<string, unknown>).routing;
  if (!routing || typeof routing !== "object") return false;
  return (routing as Record<string, unknown>).conversation_stays_with_attendant === true;
}

/**
 * `organizations.settings.visibility_mode` — o escopo de leitura do role
 * `agent` em conversas, mensagens e leads (spec 13 §3.5, decisão G1-06a).
 */
export const VISIBILITY_MODES = MODOS_DE_VISIBILIDADE;
export type VisibilityModeInput = (typeof VISIBILITY_MODES)[number];

/** Corpo do PATCH de `/api/v1/settings/routing`. */
export const atendimentoConfigPatchSchema = routingConfigSchema.extend({
  visibility_mode: z.enum(VISIBILITY_MODES).optional(),
  /**
   * Opcional pela MESMA razão de `visibility_mode`: a rota preserva o prazo em
   * vigor quando a chave não vem — um cliente antigo, que só conhece o modo de …
   */
  handoff_return_after_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS_DEVOLUCAO)
    .nullable()
    .optional(),
  /** Opcional pela mesma razão: cliente antigo não desliga o ajuste por omissão. */
  conversation_stays_with_attendant: z.boolean().optional(),
  /** Opcional pela mesma razão: cliente antigo não volta o prazo para 60 por omissão. */
  manual_reply_silence_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS)
    .nullable()
    .optional(),
  /**
   * Opcional pela mesma razão: cliente antigo que só conhece o modo de
   * roteamento não pode LIGAR a devolução ao rodízio por omissão.
   */
  unanswered_return_minutes: z
    .number()
    .int()
    .min(PRAZO_MIN_MINUTOS)
    .max(PRAZO_MAX_MINUTOS)
    .nullable()
    .optional(),
});
export type AtendimentoConfigPatch = z.infer<typeof atendimentoConfigPatchSchema>;

/**
 * O `settings` da organização depois de um PATCH — a regra num lugar só, para
 * a rota e o teste lerem a MESMA mescla (o teste era uma cópia da rota, e cópia …
 */
export function mesclarSettingsDeAtendimento(
  atual: Record<string, unknown>,
  input: AtendimentoConfigPatch,
): { settings: Record<string, unknown>; routing: RoutingConfig } {
  const {
    visibility_mode,
    handoff_return_after_minutes,
    conversation_stays_with_attendant,
    manual_reply_silence_minutes,
    unanswered_return_minutes,
    ...routingInput
  } = input;
  const routingAtual = routingConfigSchema
    .catch(routingConfigSchema.parse({}))
    .parse(atual.routing ?? {});
  const routing: RoutingConfig = {
    ...routingInput,
    handoff_return_after_minutes:
      handoff_return_after_minutes !== undefined
        ? handoff_return_after_minutes
        : routingAtual.handoff_return_after_minutes,
    conversation_stays_with_attendant:
      conversation_stays_with_attendant ?? routingAtual.conversation_stays_with_attendant,
    manual_reply_silence_minutes:
      manual_reply_silence_minutes !== undefined
        ? manual_reply_silence_minutes
        : routingAtual.manual_reply_silence_minutes,
    unanswered_return_minutes:
      unanswered_return_minutes !== undefined
        ? unanswered_return_minutes
        : routingAtual.unanswered_return_minutes,
  };
  const settings: Record<string, unknown> = { ...atual, routing };
  if (visibility_mode !== undefined) settings.visibility_mode = visibility_mode;
  return { settings, routing };
}

/** Uma janela de disponibilidade: dow 0=domingo … 6=sábado, "HH:MM"–"HH:MM". */
export const scheduleWindowSchema = z
  .object({
    dow: z.number().int().min(0).max(6),
    start: z.string().regex(HHMM, "start deve ser HH:MM"),
    end: z.string().regex(HHMM, "end deve ser HH:MM"),
  })
  .refine((w) => w.start < w.end, { message: "start must be before end" });
export type ScheduleWindow = z.infer<typeof scheduleWindowSchema>;

/**
 * schedule tz-aware. `windows` vazio = sem restrição de horário (24/7) — o
 * default do DB é `{}`, então um atendente recém-criado não fica inelegível por …
 */
export const availabilityScheduleSchema = z.object({
  /** VALIDADO contra o runtime, e não só por tamanho. */
  timezone: z
    .string()
    .min(1)
    .max(64)
    .refine(fusoValido, "invalid time zone (e.g.: America/New_York)")
    .default("America/Sao_Paulo"),
  windows: z.array(scheduleWindowSchema).max(50).default([]),
});
export type AvailabilitySchedule = z.infer<typeof availabilityScheduleSchema>;

/** PATCH parcial de disponibilidade (o atendente muda a sua; manager, de todos). */
export const availabilityPatchSchema = z
  .object({
    is_available: z.boolean(),
    capacity: z.number().int().min(1).max(1000),
    schedule: availabilityScheduleSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field (is_available, capacity or schedule).",
  });
export type AvailabilityPatch = z.infer<typeof availabilityPatchSchema>;

/**
 * Setores de atendimento (migration 0801). Os limites são os CHECKs da tabela
 * `attendant_sectors` — o Zod recusa antes, com mensagem para a pessoa, o que o …
 */
export const SETOR_NOME_MAX = 60;
export const SETOR_DESCRICAO_MAX = 280;

/** A cor de identificação da FILA (#3876 F3, migration 9084): `#rrggbb` ou `null`. */
export const COR_DA_FILA = /^#[0-9a-fA-F]{6}$/;

export const corDaFilaSchema = z
  .string()
  .regex(COR_DA_FILA, "The queue's color must be a six-digit hexadecimal, like #1a2b3c.")
  .nullable();

export const sectorCreateSchema = z
  .object({
    name: z.string().trim().min(1, "Give the department a name.").max(SETOR_NOME_MAX),
    description: z
      .string()
      .trim()
      .max(SETOR_DESCRICAO_MAX)
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    /**
     * Horário da FILA (migration 9062). O MESMO shape da jornada do atendente —
     * um formato por pergunta, não dois. Omitir = `{}` no banco = 24/7.
     */
    schedule: availabilityScheduleSchema.optional(),
  })
  .strict();
export type SectorCreate = z.infer<typeof sectorCreateSchema>;

export const sectorPatchSchema = z
  .object({
    name: z.string().trim().min(1, "Give the department a name.").max(SETOR_NOME_MAX),
    description: z
      .string()
      .trim()
      .max(SETOR_DESCRICAO_MAX)
      .nullable()
      .transform((v) => (v ? v : null)),
    /** Horário da fila (migration 9062): casa com `isWithinSchedule`. */
    schedule: availabilityScheduleSchema,
    /**
     * Cor da fila (migration 9084). `null` = sem cor, o visual de antes desta
     * fatia — apagar a cor é intenção explícita, não campo ausente.
     */
    color: corDaFilaSchema,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field (name, description, schedule or color).",
  });
export type SectorPatch = z.infer<typeof sectorPatchSchema>;

/** PUT das filas de um atendente (migration 9062). Lista VAZIA = sem fila. */
export const sectorAssignmentSchema = z
  .object({ sector_ids: z.array(z.string().uuid()).max(50) })
  .strict();
export type SectorAssignment = z.infer<typeof sectorAssignmentSchema>;

/** PUT da fila de uma conversa (migration 9062) — o DESTINO. */
export const conversationSectorSchema = z
  .object({ sector_id: z.string().uuid().nullable() })
  .strict();
export type ConversationSector = z.infer<typeof conversationSectorSchema>;

/**
 * Corpo do PATCH de `/api/v1/settings/routing/channels` (regras POR NÚMERO,
 * issue #2331).
 */
/**
 * Faixa do prazo máximo de "esperar a IA qualificar antes de distribuir"
 * (#3966, doc 311): 15 minutos a 7 dias — a mesma faixa que o #4064 de
 */
export const ESPERA_PELA_IA_MIN_MINUTOS = 15;
export const ESPERA_PELA_IA_MAX_MINUTOS = 10_080;

export const channelRoutingPatchSchema = z.object({
  channel_session_id: z.string().uuid(),
  user_ids: z.array(z.string().uuid()).max(1000),
  reset: z.boolean().default(false),
  distribution_mode: z.enum(ROUTING_MODES).nullable().optional(),
  default_assignee_user_id: z.string().uuid().nullable().optional(),
  /**
   * "Esperar a IA qualificar antes de distribuir" (#3966) — o prazo máximo da
   * espera, em minutos. Um campo só de propósito:
   */
  ai_wait_minutes: z
    .number()
    .int()
    .min(ESPERA_PELA_IA_MIN_MINUTOS)
    .max(ESPERA_PELA_IA_MAX_MINUTOS)
    .nullable()
    .optional(),
}).strict();
