import { z } from "zod";

export const convidarParticipanteSchema = z.object({
  user_id: z.string().uuid(),
});

export type ConvidarParticipanteInput = z.infer<typeof convidarParticipanteSchema>;

export const removerParticipanteSchema = z.object({
  user_id: z.string().uuid(),
});

export type RemoverParticipanteInput = z.infer<typeof removerParticipanteSchema>;
