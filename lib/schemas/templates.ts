import { z } from "zod";

import { MAXIMO_DE_MIDIAS } from "@/lib/templates/midias";

/**
 * Uma mídia carregada pelo OPERADOR na resposta rápida (#2526) — uma imagem, ou
 * o áudio de um recurso (#2833): os dois são entradas da MESMA coluna.
 */
export const midiaDoTemplateSchema = z.object({
  storage_path: z.string().min(1).max(300),
  media_mime: z.string().min(1).max(100),
  media_size_bytes: z.number().int().min(0),
});

/** Só precondição: conserva o JSON completo recebido da linha, sem autorizar caminhos. */
export const snapshotDeMidiasSchema = z
  .array(midiaDoTemplateSchema.passthrough())
  .max(MAXIMO_DE_MIDIAS);

export const camposDoUploadDeTemplateSchema = z.object({
  substituir_audio: z.string().min(1).max(300).optional(),
  midias_esperadas: snapshotDeMidiasSchema.optional(),
});

/**
 * Criação (#2833). `body` pode ser VAZIO porque um recurso de áudio é uma
 * linha sem texto:
 */
export const createTemplateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(4096).default(""),
  shortcut: z.string().trim().min(1).max(40).optional(),
  /** true = compartilhado da org (owner null, exige manager+); false = pessoal. */
  shared: z.boolean().default(false),
  /**
   * "Mostrar na barra do Inbox" (#3282). Ausente = LIGADO: a resposta nasce
   * aparecendo na barra, como o produto sempre fez.
   */
  mostrar_na_barra: z.boolean().optional(),
  /**
   * O GRUPO da resposta rápida (#3245) — `null`/ausente é "sem grupo", a lista
   * plana de sempre.
   */
  grupo_id: z.string().trim().min(1).max(64).nullable().optional(),
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

/**
 * `midias` entra só na EDIÇÃO: a mídia nova é gravada pela rota de upload,
 * que gera o caminho e confere os bytes sabendo o id do template — um POST de …
 */
export const updateTemplateSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().max(4096),
    shortcut: z.string().trim().min(1).max(40).nullable(),
    midias: z.array(midiaDoTemplateSchema).max(MAXIMO_DE_MIDIAS).optional(),
    midias_esperadas: snapshotDeMidiasSchema.optional(),
    /** "Mostrar na barra do Inbox" (#3282) — o liga/desliga da tela. */
    mostrar_na_barra: z.boolean().optional(),
    /**
     * O GRUPO da resposta rápida (#3245). `null` DESVINCULA (volta à lista
     * plana);
     */
    grupo_id: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .partial()
  .refine((d) => Object.keys(d).some((campo) => campo !== "midias_esperadas"), {
    message: "Provide at least one field.",
  });
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;

/** A REORDENAÇÃO (#3244) — onde a resposta rápida foi solta. */
export const moverTemplateSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoverTemplateInput = z.infer<typeof moverTemplateSchema>;

/** O GRUPO de respostas rápidas (#3245) — nome, e só. */
export const createGrupoSchema = z.object({
  name: z.string().trim().min(1).max(60),
});
export type CreateGrupoInput = z.infer<typeof createGrupoSchema>;

/** Renomear (#3245): só o nome. A ordem tem rota própria, como a das respostas. */
export const updateGrupoSchema = createGrupoSchema;
export type UpdateGrupoInput = z.infer<typeof updateGrupoSchema>;

/** A REORDENAÇÃO do grupo (#3245) — o mesmo contrato da resposta rápida: */
export const moverGrupoSchema = z.object({
  depois_de: z.string().trim().min(1).max(64).nullable(),
});
export type MoverGrupoInput = z.infer<typeof moverGrupoSchema>;
