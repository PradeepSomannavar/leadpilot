import { z } from "zod";

export const editScheduledMessageSchema = z
  .object({
    title: z.string().trim().max(120).optional().nullable(),
    body: z.string().trim().min(1, "mensagem_vazia").max(4096),
    scheduled_at: z.iso.datetime(),
    se_desconectado: z.enum(["esperar", "cancelar"]).default("esperar"),
  })
  .strict();

export const createScheduledMessageSchema = editScheduledMessageSchema.extend({ conversation_id: z.uuid() }).strict();

export function isTimeInFuture(scheduledAt: string, now: Date = new Date()): boolean {
  return new Date(scheduledAt).getTime() > now.getTime();
}
