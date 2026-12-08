import { z } from "zod";

export const inviteParticipantSchema = z.object({
  user_id: z.string().uuid(),
});

export type InviteParticipantInput = z.infer<typeof inviteParticipantSchema>;

export const removeParticipantSchema = z.object({
  user_id: z.string().uuid(),
});

export type RemoveParticipantInput = z.infer<typeof removeParticipantSchema>;
