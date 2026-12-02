import { z } from "zod";

import { MAXIMO_DE_MIDIAS } from "@/lib/templates/midias";

export const midiaDoTemplateSchema = z.object({
  storage_path: z.string().min(1).max(300),
  media_mime: z.string().min(1).max(100),
  media_size_bytes: z.number().int().min(0),
});

export const snapshotDeMidiasSchema = z
  .array(midiaDoTemplateSchema.passthrough())
  .max(MAXIMO_DE_MIDIAS);

export const camposDoUploadDeTemplateSchema = z.object({
  substituir_audio: z.string().min(1).max(300).optional(),
  midias_esperadas: snapshotDeMidiasSchema.optional(),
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
    midias: z.array(midiaDoTemplateSchema).max(MAXIMO_DE_MIDIAS).optional(),
    midias_esperadas: snapshotDeMidiasSchema.optional(),
    mostrar_na_barra: z.boolean().optional(),
    grupo_id: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .partial()
  .refine((d) => Object.keys(d).some((field) => field !== "midias_esperadas"), {
    message: "Provide at least one field.",
  });
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

export const moverTemplateSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoverTemplateInput = z.infer<typeof moverTemplateSchema>;

export const createGrupoSchema = z.object({
  name: z.string().trim().min(1).max(60),
});
export type CreateGrupoInput = z.infer<typeof createGrupoSchema>;

export const updateGrupoSchema = createGrupoSchema;
export type UpdateGrupoInput = z.infer<typeof updateGrupoSchema>;

export const moverGrupoSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoverGrupoInput = z.infer<typeof moverGrupoSchema>;
