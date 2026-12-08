import { z } from "zod";

import { MAX_MEDIA } from "@/lib/templates/midias";

export const templateMediaSchema = z.object({
  storage_path: z.string().min(1).max(300),
  media_mime: z.string().min(1).max(100),
  media_size_bytes: z.number().int().min(0),
});

export const mediaSnapshotSchema = z
  .array(templateMediaSchema.passthrough())
  .max(MAX_MEDIA);

export const templateUploadFieldsSchema = z.object({
  substituir_audio: z.string().min(1).max(300).optional(),
  midias_esperadas: mediaSnapshotSchema.optional(),
});

export const createTemplateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(4096).default(""),
  shortcut: z.string().trim().min(1).max(40).optional(),
  shared: z.boolean().default(false),
  mostrar_na_barra: z.boolean().optional(),
  grupo_id: z.string().trim().min(1).max(64).nullable().optional(),
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

export const updateTemplateSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().max(4096),
    shortcut: z.string().trim().min(1).max(40).nullable(),
    midias: z.array(templateMediaSchema).max(MAX_MEDIA).optional(),
    midias_esperadas: mediaSnapshotSchema.optional(),
    mostrar_na_barra: z.boolean().optional(),
    grupo_id: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .partial()
  .refine((d) => Object.keys(d).some((field) => field !== "midias_esperadas"), {
    message: "Provide at least one field.",
  });
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

export const moveTemplateSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoveTemplateInput = z.infer<typeof moveTemplateSchema>;

export const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(60),
});
export type CreateGroupInput = z.infer<typeof createGroupSchema>;

export const updateGroupSchema = createGroupSchema;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;

export const moveGroupSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoveGroupInput = z.infer<typeof moveGroupSchema>;
