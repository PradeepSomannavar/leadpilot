import { z } from "zod";

/** O anexo da nota interna (#1863, F3) — trio derivado do upload, não do form. */
export const anexoDeNotaSchema = z.object({
  storage_path: z.string().min(1).max(512),
  media_mime: z.string().min(1).max(255),
  media_size_bytes: z.number().int().nonnegative(),
});

/** Nota com texto OU com anexo. */
export const createNoteSchema = z
  .object({
    body: z.string().trim().max(4096),
    anexo: anexoDeNotaSchema.optional(),
  })
  .superRefine((valor, ctx) => {
    if (valor.anexo) return; // anexo sem legenda é nota válida
    if (valor.body.length === 0) {
      ctx.addIssue({ code: "custom", path: ["body"], message: "Note without text and without an attachment." });
    }
  });

export type CreateNoteInput = z.infer<typeof createNoteSchema>;
