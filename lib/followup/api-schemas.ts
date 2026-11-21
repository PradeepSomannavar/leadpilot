/** Zod "shape" schemas for the follow-up flows REST API (Task 3.1). */
import { z } from "zod";
import { flowGraphSchema } from "./graph-schema";
import { MAX_THRESHOLD_MINUTES, MIN_THRESHOLD_MINUTES } from "./gap-de-retorno";
import { BASES_DA_PAUSA, MAX_PAUSA_DE_REENTRADA_MINUTES } from "./pausa-de-reentrada";

/**
 * Vocabulário da coluna `surface` (0167; `atendimento` na 0394 — roteiro de
 * perguntas conduzido no turno, módulo opcional `fluxos_atendimento`).
 */
export const FOLLOWUP_FLOW_SURFACES = ["followup", "crm_automation", "atendimento"] as const;
export type FollowupFlowSurface = (typeof FOLLOWUP_FLOW_SURFACES)[number];

export const createFollowupFlowSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  // Superfície do fluxo (default do banco = 'followup'). A tela de Atendimento
  // cria com 'atendimento'; a de Follow-ups, sem o campo.
  surface: z.enum(FOLLOWUP_FLOW_SURFACES).optional(),
});

// `cancel_on_reply` (Task 5.2 — reatividade): se true, um enrollment `waiting_reply`
// desse fluxo cancela (outcome='replied') na 1ª resposta do contato em vez de …
const CANCEL_ON_REPLY = { cancel_on_reply: z.boolean().optional() };

/**
 * #3974 — "quando o cliente responder, mover o card para a etapa X", a opção
 * irmã de `cancel_on_reply` no gatilho de ETAPA.
 */
const MOVE_ON_REPLY = { move_to_stage_on_reply: z.string().uuid().optional() };


export const triggerConfigSchema = z.discriminatedUnion("kind", [
  z.strictObject({kind:z.literal("appointment_no_show"),params:z.strictObject({event_type_ids:z.array(z.string().uuid()).optional()}).optional(),...CANCEL_ON_REPLY}),
  z.strictObject({ kind: z.literal("manual"), ...CANCEL_ON_REPLY }),
  z.strictObject({ kind: z.literal("webhook"), ...CANCEL_ON_REPLY }),
  /**
   * #4587 — o filtro do gatilho "negócio criado": em QUAL funil e/ou com QUAL
   * etiqueta o card precisa nascer.
   */
  z.strictObject({
    kind: z.literal("lead_created"),
    params: z
      .strictObject({
        pipeline_id: z.string().uuid().optional(),
        tag: z.string().trim().min(1).max(40).optional(),
      })
      .optional(),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("stage_change"),
    params: z.strictObject({ stage_id: z.string().uuid() }),
    ...CANCEL_ON_REPLY,
    ...MOVE_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("silence"),
    params: z.strictObject({
      threshold_minutes: z.number().int().min(5).max(10_080),
      segments: z.array(z.string()).optional(),
      // Pausa antes de o fluxo recomeçar para quem já encerrou uma inscrição
      // nele (`lib/followup/pausa-de-reentrada.ts`). Ausente ou 0 = sem pausa.
      reentry_pause_minutes: z.number().int().min(0).max(MAX_PAUSA_DE_REENTRADA_MINUTES).optional(),
      // Teto do silêncio: com ele, o fluxo só começa enquanto o silêncio for
      // RECENTE (entre `threshold_minutes` e este valor).
      max_silence_minutes: z.number().int().min(5).max(10_080).optional(),
      // De onde a pausa conta (`pausa-de-reentrada.ts`). Ausente = `ultima_mensagem`.
      reentry_pause_basis: z.enum(BASES_DA_PAUSA).optional(),
      // Só alcança quem a EQUIPE já respondeu: na conversa que guarda o inbound
      // mais recente, tem de haver outbound DEPOIS dele.
      exige_resposta_da_equipe: z.boolean().optional(),
      /**
       * Quantas vezes NO TOTAL este fluxo pode recomeçar para o mesmo contato.
       * Ausente = sem teto (o comportamento de sempre).
       */
      max_enrollments_por_contato: z.number().int().min(1).max(50).optional(),
    }),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("inbound_after_silence"),
    params: z.strictObject({
      // Piso 1h / teto 90 dias: `lib/followup/gap-de-retorno.ts`. A tela pede
      // valor + unidade; o fio guarda só minutos.
      threshold_minutes: z.number().int().min(MIN_THRESHOLD_MINUTES).max(MAX_THRESHOLD_MINUTES),
      segments: z.array(z.string()).optional(),
    }),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("case_opened"),
    // ⚠️ `optional`, e não ausente. Um cliente que mande `params: {}` — o
    // formato dos outros kinds — tem de PARSEAR:
    params: z.strictObject({}).optional(),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("conversation_end"),
    params: z.strictObject({}),
    ...CANCEL_ON_REPLY,
  }),
]);
export type TriggerConfig = z.infer<typeof triggerConfigSchema>;

/**
 * Instalar um modelo pronto (`lib/followup/modelos/`). O corpo é mínimo de
 * propósito:
 */
export const instalarModeloSchema = z.strictObject({
  model_id: z.string().trim().min(1).max(80),
  stage_id: z.string().uuid().optional(),
  /** Renomear na hora de instalar — duas clínicas na mesma instalação, dois nomes. */
  name: z.string().trim().min(1).max(80).optional(),
});

export const patchFollowupFlowSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  draft_graph: flowGraphSchema.optional(),
  handoff_policy: z.enum(["pause", "cancel", "allow"]).optional(),
  /**
   * #3974 — "enviar mesmo com a conversa atribuída a uma pessoa". Por fluxo, e
   * o default é `false` (comportamento de sempre).
   */
  send_when_assigned: z.boolean().optional(),
  trigger_config: triggerConfigSchema.optional(),
});

export const rollbackFollowupFlowSchema = z.strictObject({
  version_id: z.string().uuid(),
});

export const createFollowupEnrollmentSchema = z.strictObject({
  pointer_id: z.string().uuid(),
  contact_id: z.string().uuid(),
  // Task 8.6: agente a fixar no enrollment (persona + fila). Opcional — se
  // ausente, resolve-se do próprio pointer (agentes que o armam).
  agent_id: z.string().uuid().optional(),
  // #3746: a conversa de onde a inscrição nasceu. Opcional porque a fila de
  // follow-ups inscreve sem ter uma conversa aberta, e porque um cliente antigo …
  conversation_id: z.string().uuid().optional(),
});
