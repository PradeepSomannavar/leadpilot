/** O CONTRATO do que a Cloud API manda — declarado, e não presumido. */
import { z } from "zod";

import { lerEnvelope, type LeituraDeEnvelope } from "@/lib/webhooks/contrato";

const texto = z.string().nullish();

const metaChangeSchema = z.looseObject({
  field: texto,
  /**
   * O corpo do evento. Objeto, e nada além disso: quem o lê (`parseMetaWebhook`)
   * já checa tipo campo a campo — ver o cabeçalho.
   */
  value: z.looseObject({}).nullish(),
});

const metaEntrySchema = z.looseObject({
  id: texto,
  changes: z.array(metaChangeSchema).nullish(),
});

export const metaWebhookEnvelopeSchema = z.looseObject({
  object: texto,
  entry: z.array(metaEntrySchema).nullish(),
});

export type MetaWebhookEnvelope = z.infer<typeof metaWebhookEnvelopeSchema>;

export function lerEnvelopeMeta(rawBody: string): LeituraDeEnvelope<MetaWebhookEnvelope> {
  return lerEnvelope(rawBody, metaWebhookEnvelopeSchema);
}
