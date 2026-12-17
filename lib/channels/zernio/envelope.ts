/**
 * O CONTRATO do que o canal intermediado manda — declarado, e não presumido.
 *
 * ─── O que o `unknown` custava aqui (é diferente dos outros dois canais) ────
 *
 * Este parser nunca estourou: ele lê tudo por `str()`, que devolve `null` para
 * qualquer coisa que não seja string. O preço não era exceção, era **silêncio**.
 * Um `message.conversationId` que chegasse número virava `null`, `parseZernioInbound`
 * devolvia `null`, e a rota respondia **200 `evento_sem_interesse`** — a mesma
 * resposta de um evento que de fato não nos interessa. A mensagem do cliente
 * sumia e o desfecho dizia "normal".
 *
 * Com o contrato, esse payload vira 400 com o campo nomeado, e o corpo cru fica
 * no arquivo de webhook com `status: "error"` — que é onde alguém vai procurar.
 *
 * ─── A REGRA deste arquivo (leia antes de acrescentar campo) ────────────────
 *
 * Um campo ganha tipo quando o LEITOR o normaliza: `str()` para string, `obj()`
 * para objeto (os dois em `./webhook.ts`). É o OPOSTO da regra que este
 * cabeçalho declarava antes — reservar o tipo para o campo lido **sem guarda** —,
 * e a inversão é o ponto: a normalização devolve `null` para a forma errada, e
 * é justamente esse `null` que o tipo transforma em 400 nomeado: `str()` sobre
 * um `conversationId` numérico devolve `null`, o parser devolve `null`, e a
 * rota respondia 200 como se o evento não interessasse (ver o topo).
 *
 * O tipo também segura quem lê o envelope JÁ VALIDADO, sem conferir a forma:
 * `../inbound.ts` chama `payload.event?.startsWith(...)` e lê
 * `payload.number?.phoneNumber` confiando no schema. Afrouxar `event` ou
 * `number` aqui quebra o typecheck ali — e é para quebrar.
 *
 * Sem tipo (o leitor aceita qualquer forma): `attachments`.
 *
 * `attachments` é lido por `Array.isArray(...) ? ... : []`, que trata qualquer
 * forma — exigir array aqui trocaria "anexo ignorado" por "MENSAGEM descartada",
 * que é a regressão que este arquivo existe para não causar.
 *
 * `error.code` é a exceção DECLARADA ao `str()`: chega número no payload real
 * (`"code": 131047`), então o tipo é `z.union([z.string(), z.number()])`.
 *
 * O objeto é `loose` em todo nível: campo que ninguém catalogou passa intacto.
 */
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
