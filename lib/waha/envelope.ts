import { z } from "zod";

import { checkEnvelope, readEnvelope, type EnvelopeReadResult } from "@/lib/webhooks/contrato";

const text = z.string().nullish();
const numberLocal = z.number().nullish();
const booleanLocal = z.boolean().nullish();

const wahaMediaSchema = z.looseObject({
  url: text,
  mimetype: text,
  filename: text,
});

const wahaKeySchema = z.looseObject({
  remoteJidAlt: text,
  participantAlt: text,
  participant: z.unknown().optional(),
});

export const wahaPayloadSchema = z.looseObject({
  id: text,
  from: text,
  to: text,
  fromMe: booleanLocal,
  body: text,
  type: text,
  hasMedia: booleanLocal,
  ack: numberLocal,
  ackName: text,
  status: text,
  timestamp: numberLocal,
  mediaUrl: text,
  mimetype: text,
  media: wahaMediaSchema.nullish(),
  participant: z.unknown().optional(),
  author: z.unknown().optional(),
  replyTo: z.unknown().optional(),
  editedMessageId: text,
  revokedMessageId: text,
  reaction: z.unknown().optional(),
  location: z.unknown().optional(),
  _data: z.looseObject({
    notifyName: text,
    pushName: text,
    message: z.unknown().optional(),
    key: wahaKeySchema.nullish(),
  }).nullish(),
});

export const wahaEnvelopeSchema = z.looseObject({
  event: text,
  session: text,
  payload: wahaPayloadSchema.nullish(),
});

export type WahaPayload = z.infer<typeof wahaPayloadSchema>;
export type WahaEnvelope = z.infer<typeof wahaEnvelopeSchema>;

export const wahaRoutingByTokenSchema = z.looseObject({
  event: text,
  payload: z.looseObject({ id: text }).nullish(),
});

export const wahaRoutingSchema = z.looseObject({
  ...wahaRoutingByTokenSchema.shape,
  session: text,
});

export type WahaRoutingByToken = z.infer<typeof wahaRoutingByTokenSchema>;
export type WahaRouting = z.infer<typeof wahaRoutingSchema>;

export function readWahaRouting(rawBody: string): EnvelopeReadResult<WahaRouting> {
  return readEnvelope(rawBody, wahaRoutingSchema);
}

export function readWahaRoutingByToken(rawBody: string): EnvelopeReadResult<WahaRoutingByToken> {
  return readEnvelope(rawBody, wahaRoutingByTokenSchema);
}

export function checkWahaContract(
  routed: WahaRouting | WahaRoutingByToken,
): EnvelopeReadResult<WahaEnvelope> {
  return checkEnvelope(routed, wahaEnvelopeSchema);
}
