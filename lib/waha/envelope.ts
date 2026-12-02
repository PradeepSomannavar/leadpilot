import { z } from "zod";

import { conferirEnvelope, lerEnvelope, type LeituraDeEnvelope } from "@/lib/webhooks/contrato";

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

export const wahaRoteamentoPorTokenSchema = z.looseObject({
  event: text,
  payload: z.looseObject({ id: text }).nullish(),
});

export const wahaRoteamentoSchema = z.looseObject({
  ...wahaRoteamentoPorTokenSchema.shape,
  session: text,
});

export type WahaRoteamentoPorToken = z.infer<typeof wahaRoteamentoPorTokenSchema>;
export type WahaRoteamento = z.infer<typeof wahaRoteamentoSchema>;

export function lerRoteamentoWaha(rawBody: string): LeituraDeEnvelope<WahaRoteamento> {
  return lerEnvelope(rawBody, wahaRoteamentoSchema);
}

export function lerRoteamentoWahaPorToken(rawBody: string): LeituraDeEnvelope<WahaRoteamentoPorToken> {
  return lerEnvelope(rawBody, wahaRoteamentoPorTokenSchema);
}

export function conferirContratoWaha(
  routed: WahaRoteamento | WahaRoteamentoPorToken,
): LeituraDeEnvelope<WahaEnvelope> {
  return conferirEnvelope(routed, wahaEnvelopeSchema);
}
