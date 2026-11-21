import { z } from "zod";

/**
 * Convite para o ATENDIMENTO CONJUNTO (issue #2542) — o corpo de
 * `POST /api/v1/conversations/[id]/participants`.
 */
export const convidarParticipanteSchema = z.object({
  user_id: z.string().uuid(),
});

export type ConvidarParticipanteInput = z.infer<typeof convidarParticipanteSchema>;

/** O corpo de `DELETE /api/v1/conversations/[id]/participants` — quem sai. */
export const removerParticipanteSchema = z.object({
  user_id: z.string().uuid(),
});

export type RemoverParticipanteInput = z.infer<typeof removerParticipanteSchema>;
