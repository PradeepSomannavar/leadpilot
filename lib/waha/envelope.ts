/** O CONTRATO do que chega no webhook deste canal — declarado, e não presumido. */
import { z } from "zod";

import { conferirEnvelope, lerEnvelope, type LeituraDeEnvelope } from "@/lib/webhooks/contrato";

/** Texto do fio: string, ausente ou `null`. Nunca outro tipo. */
const texto = z.string().nullish();
const numero = z.number().nullish();
const booleano = z.boolean().nullish();

/** WAHA >= 2026.x (NOWEB): a mídia vem aninhada aqui. */
const wahaMediaSchema = z.looseObject({
  url: texto,
  mimetype: texto,
  /** Nome ORIGINAL do arquivo, só quando a mensagem TEM um (`"some-file.pdf"`; */
  filename: texto,
});

/** A chave do Baileys — e o achado que o passo 2 da spec 17 mediu. */
const wahaKeySchema = z.looseObject({
  remoteJidAlt: texto,
  participantAlt: texto,
  /** Quem escreveu, em GRUPO (forma do Baileys). `unknown` e não `texto`: */
  participant: z.unknown().optional(),
});

export const wahaPayloadSchema = z.looseObject({
  id: texto,
  from: texto,
  to: texto,
  fromMe: booleano,
  body: texto,
  type: texto,
  hasMedia: booleano,
  ack: numero,
  ackName: texto,
  status: texto,
  timestamp: numero,
  mediaUrl: texto,
  mimetype: texto,
  media: wahaMediaSchema.nullish(),
  /**
   * O autor de uma mensagem de GRUPO — a doutrina: "Sender é `p.author`, não
   * `p.from`" (em grupo, `from` é o próprio grupo).
   */
  participant: z.unknown().optional(),
  author: z.unknown().optional(),
  /** A mensagem que esta responde — o "responder em cima" do WhatsApp. */
  replyTo: z.unknown().optional(),
  /** Id da mensagem ORIGINAL nos eventos `message.edited` / `message.revoked`. */
  editedMessageId: texto,
  revokedMessageId: texto,
  /**
   * O miolo do evento `message.reaction` — `{ text, messageId }` medido na doc
   * do WAHA ("Receive messages" > message.reaction):
   */
  reaction: z.unknown().optional(),
  /**
   * O pino (`WALocation` do WAHA: latitude, longitude, name, address…). `unknown`
   * de propósito, como `replyTo`:
   */
  location: z.unknown().optional(),
  _data: z.looseObject({
    notifyName: texto,
    pushName: texto,
    /**
     * O conteúdo NOWEB (`imageMessage`, `stickerMessage`, …). Fica sem tipo de
     * propósito:
     */
    message: z.unknown().optional(),
    key: wahaKeySchema.nullish(),
  }).nullish(),
});

export const wahaEnvelopeSchema = z.looseObject({
  event: texto,
  session: texto,
  payload: wahaPayloadSchema.nullish(),
});

export type WahaPayload = z.infer<typeof wahaPayloadSchema>;
export type WahaEnvelope = z.infer<typeof wahaEnvelopeSchema>;

/** `docs/prd/03-prd-whatsapp-waha.md` §3.3 tem um AC explícito: */
export const wahaRoteamentoPorTokenSchema = z.looseObject({
  event: texto,
  payload: z.looseObject({ id: texto }).nullish(),
});

export const wahaRoteamentoSchema = z.looseObject({
  ...wahaRoteamentoPorTokenSchema.shape,
  session: texto,
});

export type WahaRoteamentoPorToken = z.infer<typeof wahaRoteamentoPorTokenSchema>;
export type WahaRoteamento = z.infer<typeof wahaRoteamentoSchema>;

/** Estágio 1 da rota global — o mínimo para resolver o tenant pela sessão e arquivar o corpo. */
export function lerRoteamentoWaha(rawBody: string): LeituraDeEnvelope<WahaRoteamento> {
  return lerEnvelope(rawBody, wahaRoteamentoSchema);
}

/** Estágio 1 da rota por token — o tenant já vem do caminho; só o que vai para o arquivo. */
export function lerRoteamentoWahaPorToken(rawBody: string): LeituraDeEnvelope<WahaRoteamentoPorToken> {
  return lerEnvelope(rawBody, wahaRoteamentoPorTokenSchema);
}

/** Estágio 2 — o contrato completo, sobre o que o estágio 1 já desserializou. */
export function conferirContratoWaha(
  roteado: WahaRoteamento | WahaRoteamentoPorToken,
): LeituraDeEnvelope<WahaEnvelope> {
  return conferirEnvelope(roteado, wahaEnvelopeSchema);
}
