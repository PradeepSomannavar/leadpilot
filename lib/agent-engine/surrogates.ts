
import { z } from 'zod';


const surrogateBaseSchema = z.object({
  /** `orgs.id` do harness (mapeado do `organization_id` do CRM no pareamento). */
  org_id: z.string().uuid(),

  lead_id: z.string().uuid(),

  observed_at: z.string().datetime({ offset: true }),
});


export const leadRepliedSchema = surrogateBaseSchema.extend({
  metric: z.literal('lead_replied'),
  source: z.object({

    crm_event_log_id: z.string().uuid(),

    crm_inbound_message_id: z.string().uuid(),
  }),
});
export type LeadReplied = z.infer<typeof leadRepliedSchema>;


export const stageAdvancedSchema = surrogateBaseSchema.extend({
  metric: z.literal('stage_advanced'),

  from_stage: z.string().min(1).nullable(),
  to_stage: z.string().min(1),
  source: z.object({

    crm_lead_id: z.string().uuid(),
  }),
});
export type StageAdvanced = z.infer<typeof stageAdvancedSchema>;

/** Lead pediu STOP: transição de `contacts.is_blocked` para true (irrevogável). */
export const stopRequestedSchema = surrogateBaseSchema.extend({
  metric: z.literal('stop_requested'),
  source: z.object({
    /** `contacts.id` do CRM cuja coluna `is_blocked` virou true. */
    crm_contact_id: z.string().uuid(),
  }),
});
export type StopRequested = z.infer<typeof stopRequestedSchema>;


export const dropoffSchema = surrogateBaseSchema.extend({
  metric: z.literal('dropoff'),

  silence_days: z.number().int().positive(),
  source: z.object({

    crm_last_outbound_message_id: z.string().uuid(),

    crm_last_outbound_at: z.string().datetime({ offset: true }),
  }),
});
export type Dropoff = z.infer<typeof dropoffSchema>;


export const timeToReplySchema = surrogateBaseSchema.extend({
  metric: z.literal('time_to_reply'),
  seconds: z.number().nonnegative(),
  source: z.object({

    crm_outbound_message_id: z.string().uuid(),

    crm_inbound_message_id: z.string().uuid(),
  }),
});
export type TimeToReply = z.infer<typeof timeToReplySchema>;


export const surrogateEventSchema = z.discriminatedUnion('metric', [
  leadRepliedSchema,
  stageAdvancedSchema,
  stopRequestedSchema,
  dropoffSchema,
  timeToReplySchema,
]);
export type SurrogateEvent = z.infer<typeof surrogateEventSchema>;
