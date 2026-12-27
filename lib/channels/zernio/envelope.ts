import { z } from "zod";

import { readEnvelope, type EnvelopeReadResult } from "@/lib/webhooks/contract";

const textLocal = z.string().nullish();

const zernioSenderSchema = z.looseObject({
  phoneNumber: textLocal,
  businessScopedUserId: textLocal,
  whatsappUsername: textLocal,
  name: textLocal,
  displayName: textLocal,
});

const zernioMessageSchema = z.looseObject({
  id: textLocal,
  conversationId: textLocal,
  platform: textLocal,
  platformMessageId: textLocal,
  direction: textLocal,
  text: textLocal,
  content: textLocal,
  body: textLocal,
  sentAt: textLocal,
  sender: zernioSenderSchema.nullish(),
  attachments: z.unknown().optional(),
});

export const zernioEnvelopeSchema = z.looseObject({
  event: textLocal,
  accountId: textLocal,
  reason: textLocal,
  account: z.looseObject({ id: textLocal, accountId: textLocal }).nullish(),
  conversation: z.looseObject({ participantId: textLocal, participantName: textLocal }).nullish(),
  template: z.looseObject({ name: textLocal, status: textLocal, reason: textLocal }).nullish(),
  number: z.looseObject({ reason: textLocal, phoneNumber: textLocal }).nullish(),
  error: z
    .looseObject({
      code: z.union([z.string(), z.number()]).nullish(),
      title: textLocal,
      explanation: textLocal,
    })
    .nullish(),
  message: zernioMessageSchema.nullish(),
});

export type ZernioEnvelope = z.infer<typeof zernioEnvelopeSchema>;

export function readZernioEnvelope(rawBody: string): EnvelopeReadResult<ZernioEnvelope> {
  return readEnvelope(rawBody, zernioEnvelopeSchema);
}
