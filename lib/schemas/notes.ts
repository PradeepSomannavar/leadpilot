import { z } from "zod";

export const noteAttachmentSchema = z.object({
  storage_path: z.string().min(1).max(512),
  media_mime: z.string().min(1).max(255),
  media_size_bytes: z.number().int().nonnegative(),
});

export const createNoteSchema = z
  .object({
    body: z.string().trim().max(4096),
    anexo: noteAttachmentSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.anexo) return;
    if (value.body.length === 0) {
      ctx.addIssue({ code: "custom", path: ["body"], message: "Note without text and without an attachment." });
    }
  });

export type CreateNoteInput = z.infer<typeof createNoteSchema>;
