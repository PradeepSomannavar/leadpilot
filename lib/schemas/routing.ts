import { z } from "zod";

import { VISIBILITY_MODES as MODOS_DE_VISIBILIDADE } from "@/lib/auth/types";
import { MAX_DEADLINE_MINUTES, MAX_RETURN_DEADLINE_MINUTES, MIN_DEADLINE_MINUTES } from "@/lib/escalation/automatic-return";
import { validTimeZone } from "@/lib/time/time-zones";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ROUTING_MODES = ["manual", "round_robin", "load"] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const routingConfigSchema = z.object({
  mode: z.enum(ROUTING_MODES).default("manual"),
  max_retries: z.number().int().min(0).max(20).default(5),
  backoff_seconds: z.number().int().min(1).max(3600).default(60),
  handoff_return_after_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_RETURN_DEADLINE_MINUTES)
    .nullable()
    .default(null),
  manual_reply_silence_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_DEADLINE_MINUTES)
    .nullable()
    .default(null),
  unanswered_return_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_DEADLINE_MINUTES)
    .nullable()
    .default(null),
  conversation_stays_with_attendant: z.boolean().default(false),
});
export type RoutingConfig = z.infer<typeof routingConfigSchema>;

export function shouldKeepConversationWithHandlingAgent(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const routing = (settings as Record<string, unknown>).routing;
  if (!routing || typeof routing !== "object") return false;
  return (routing as Record<string, unknown>).conversation_stays_with_attendant === true;
}

export const VISIBILITY_MODES = MODOS_DE_VISIBILIDADE;
export type VisibilityModeInput = (typeof VISIBILITY_MODES)[number];

export const customerServiceConfigPatchSchema = routingConfigSchema.extend({
  visibility_mode: z.enum(VISIBILITY_MODES).optional(),
  handoff_return_after_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_RETURN_DEADLINE_MINUTES)
    .nullable()
    .optional(),
  conversation_stays_with_attendant: z.boolean().optional(),
  manual_reply_silence_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_DEADLINE_MINUTES)
    .nullable()
    .optional(),
  unanswered_return_minutes: z
    .number()
    .int()
    .min(MIN_DEADLINE_MINUTES)
    .max(MAX_DEADLINE_MINUTES)
    .nullable()
    .optional(),
});
export type CustomerServiceConfigPatch = z.infer<typeof customerServiceConfigPatchSchema>;

export function mergeCustomerServiceSettings(
  current: Record<string, unknown>,
  input: CustomerServiceConfigPatch,
): { settings: Record<string, unknown>; routing: RoutingConfig } {
  const {
    visibility_mode,
    handoff_return_after_minutes,
    conversation_stays_with_attendant,
    manual_reply_silence_minutes,
    unanswered_return_minutes,
    ...routingInput
  } = input;
  const routingCurrent = routingConfigSchema
    .catch(routingConfigSchema.parse({}))
    .parse(current.routing ?? {});
  const routing: RoutingConfig = {
    ...routingInput,
    handoff_return_after_minutes:
      handoff_return_after_minutes !== undefined
        ? handoff_return_after_minutes
        : routingCurrent.handoff_return_after_minutes,
    conversation_stays_with_attendant:
      conversation_stays_with_attendant ?? routingCurrent.conversation_stays_with_attendant,
    manual_reply_silence_minutes:
      manual_reply_silence_minutes !== undefined
        ? manual_reply_silence_minutes
        : routingCurrent.manual_reply_silence_minutes,
    unanswered_return_minutes:
      unanswered_return_minutes !== undefined
        ? unanswered_return_minutes
        : routingCurrent.unanswered_return_minutes,
  };
  const settings: Record<string, unknown> = { ...current, routing };
  if (visibility_mode !== undefined) settings.visibility_mode = visibility_mode;
  return { settings, routing };
}

export const scheduleWindowSchema = z
  .object({
    dow: z.number().int().min(0).max(6),
    start: z.string().regex(HHMM, "start deve ser HH:MM"),
    end: z.string().regex(HHMM, "end deve ser HH:MM"),
  })
  .refine((w) => w.start < w.end, { message: "start must be before end" });
export type ScheduleWindow = z.infer<typeof scheduleWindowSchema>;

export const availabilityScheduleSchema = z.object({
  timezone: z
    .string()
    .min(1)
    .max(64)
    .refine(validTimeZone, "invalid time zone (e.g.: America/New_York)")
    .default("America/Sao_Paulo"),
  windows: z.array(scheduleWindowSchema).max(50).default([]),
});
export type AvailabilitySchedule = z.infer<typeof availabilityScheduleSchema>;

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

export const SECTOR_NAME_MAX = 60;
export const SECTOR_DESCRIPTION_MAX = 280;

export const QUEUE_COLOR = /^#[0-9a-fA-F]{6}$/;

export const queueColorSchema = z
  .string()
  .regex(QUEUE_COLOR, "The queue's color must be a six-digit hexadecimal, like #1a2b3c.")
  .nullable();

export const sectorCreateSchema = z
  .object({
    name: z.string().trim().min(1, "Give the department a name.").max(SECTOR_NAME_MAX),
    description: z
      .string()
      .trim()
      .max(SECTOR_DESCRIPTION_MAX)
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    schedule: availabilityScheduleSchema.optional(),
  })
  .strict();
export type SectorCreate = z.infer<typeof sectorCreateSchema>;

export const sectorPatchSchema = z
  .object({
    name: z.string().trim().min(1, "Give the department a name.").max(SECTOR_NAME_MAX),
    description: z
      .string()
      .trim()
      .max(SECTOR_DESCRIPTION_MAX)
      .nullable()
      .transform((v) => (v ? v : null)),
    schedule: availabilityScheduleSchema,
    color: queueColorSchema,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field (name, description, schedule or color).",
  });
export type SectorPatch = z.infer<typeof sectorPatchSchema>;

export const sectorAssignmentSchema = z
  .object({ sector_ids: z.array(z.string().uuid()).max(50) })
  .strict();
export type SectorAssignment = z.infer<typeof sectorAssignmentSchema>;

export const conversationSectorSchema = z
  .object({ sector_id: z.string().uuid().nullable() })
  .strict();
export type ConversationSector = z.infer<typeof conversationSectorSchema>;

export const MIN_AI_WAIT_MINUTES = 15;
export const MAX_AI_WAIT_MINUTES = 10_080;

export const channelRoutingPatchSchema = z.object({
  channel_session_id: z.string().uuid(),
  user_ids: z.array(z.string().uuid()).max(1000),
  reset: z.boolean().default(false),
  distribution_mode: z.enum(ROUTING_MODES).nullable().optional(),
  default_assignee_user_id: z.string().uuid().nullable().optional(),
  ai_wait_minutes: z
    .number()
    .int()
    .min(MIN_AI_WAIT_MINUTES)
    .max(MAX_AI_WAIT_MINUTES)
    .nullable()
    .optional(),
}).strict();
