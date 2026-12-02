/** Zod "shape" schemas for the follow-up flows REST API (Task 3.1). */
import { z } from "zod";
import { flowGraphSchema } from "./graph-schema";
import { MAX_THRESHOLD_MINUTES, MIN_THRESHOLD_MINUTES } from "./gap-de-retorno";
import { BASES_DA_PAUSA, MAX_PAUSA_DE_REENTRADA_MINUTES } from "./pausa-de-reentrada";


export const FOLLOWUP_FLOW_SURFACES = ["followup", "crm_automation", "atendimento"] as const;
export type FollowupFlowSurface = (typeof FOLLOWUP_FLOW_SURFACES)[number];

export const createFollowupFlowSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),


  surface: z.enum(FOLLOWUP_FLOW_SURFACES).optional(),
});



const CANCEL_ON_REPLY = { cancel_on_reply: z.boolean().optional() };


const MOVE_ON_REPLY = { move_to_stage_on_reply: z.string().uuid().optional() };


export const triggerConfigSchema = z.discriminatedUnion("kind", [
  z.strictObject({kind:z.literal("appointment_no_show"),params:z.strictObject({event_type_ids:z.array(z.string().uuid()).optional()}).optional(),...CANCEL_ON_REPLY}),
  z.strictObject({ kind: z.literal("manual"), ...CANCEL_ON_REPLY }),
  z.strictObject({ kind: z.literal("webhook"), ...CANCEL_ON_REPLY }),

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


      reentry_pause_minutes: z.number().int().min(0).max(MAX_PAUSA_DE_REENTRADA_MINUTES).optional(),


      max_silence_minutes: z.number().int().min(5).max(10_080).optional(),

      reentry_pause_basis: z.enum(BASES_DA_PAUSA).optional(),


      exige_resposta_da_equipe: z.boolean().optional(),

      max_enrollments_por_contato: z.number().int().min(1).max(50).optional(),
    }),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("inbound_after_silence"),
    params: z.strictObject({


      threshold_minutes: z.number().int().min(MIN_THRESHOLD_MINUTES).max(MAX_THRESHOLD_MINUTES),
      segments: z.array(z.string()).optional(),
    }),
    ...CANCEL_ON_REPLY,
  }),
  z.strictObject({
    kind: z.literal("case_opened"),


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


export const instalarModeloSchema = z.strictObject({
  model_id: z.string().trim().min(1).max(80),
  stage_id: z.string().uuid().optional(),

  name: z.string().trim().min(1).max(80).optional(),
});

export const patchFollowupFlowSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  draft_graph: flowGraphSchema.optional(),
  handoff_policy: z.enum(["pause", "cancel", "allow"]).optional(),

  send_when_assigned: z.boolean().optional(),
  trigger_config: triggerConfigSchema.optional(),
});

export const rollbackFollowupFlowSchema = z.strictObject({
  version_id: z.string().uuid(),
});

export const createFollowupEnrollmentSchema = z.strictObject({
  pointer_id: z.string().uuid(),
  contact_id: z.string().uuid(),


  agent_id: z.string().uuid().optional(),


  conversation_id: z.string().uuid().optional(),
});
