import { z } from "zod";

import { readEnvelope, type EnvelopeReadResult } from "@/lib/webhooks/contract";

const text = z.string().nullish();

const metaChangeSchema = z.looseObject({
  field: text,
  value: z.looseObject({}).nullish(),
});

const metaEntrySchema = z.looseObject({
  id: text,
  changes: z.array(metaChangeSchema).nullish(),
});

export const metaWebhookEnvelopeSchema = z.looseObject({
  object: text,
  entry: z.array(metaEntrySchema).nullish(),
});

export type MetaWebhookEnvelope = z.infer<typeof metaWebhookEnvelopeSchema>;

export function readMetaEnvelope(rawBody: string): EnvelopeReadResult<MetaWebhookEnvelope> {
  return readEnvelope(rawBody, metaWebhookEnvelopeSchema);
}
