import { z } from "zod";

import { isValidTagColor, normalizeTagColor } from "@/lib/tags/cor-da-etiqueta";

export const TAG_MAX = 60;

export const VOCABULARY_ACTIONS = ["renomear", "juntar", "excluir", "definir_cor"] as const;
export type VocabularyAction = (typeof VOCABULARY_ACTIONS)[number];

export const tagSchema = z
  .string({ error: "tag_obrigatoria" })
  .trim()
  .min(1, "tag_obrigatoria")
  .max(TAG_MAX, "tag_longa_demais");

export const tagColorSchema = z
  .string({ error: "cor_invalida" })
  .trim()
  .refine((value) => isValidTagColor(value), { error: "cor_invalida" })
  .transform((valueLocal) => normalizeTagColor(valueLocal) as string);

export const tagVocabularySchema = z
  .object({
    acao: z.enum(VOCABULARY_ACTIONS, {
      error: "acao_invalida",
    }),
    tag: tagSchema,
    destino: tagSchema.nullish(),
    cor: tagColorSchema.nullish(),
  })
  .superRefine((valueLocal2, ctx) => {
    if (valueLocal2.acao === "definir_cor") {
      if (valueLocal2.cor === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cor"],
          message: "cor_obrigatoria",
        });
      }
      if (valueLocal2.destino != null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["destino"],
          message: "destino_invalido_para_acao",
        });
      }
      return;
    }
    if (valueLocal2.cor != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cor"],
        message: "cor_invalida_para_acao",
      });
      return;
    }
    if (valueLocal2.acao === "excluir") return;
    if (!valueLocal2.destino) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destino"],
        message: "destino_obrigatorio",
      });
      return;
    }
    if (
      valueLocal2.acao === "renomear" &&
      valueLocal2.destino === valueLocal2.tag
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destino"],
        message: "destino_igual_a_tag",
      });
    }
  });

export type TagVocabularyInput = z.infer<typeof tagVocabularySchema>;

export type VocabularyRow = {
  tag: string;
  uso_em_contatos: number;
  uso_em_leads: number;
  uso_em_conversas: number;
  em_regras: number;
  cor: string | null;
  descricao: string | null;
  no_vocabulario: boolean;
};

export const tagsPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  busca: z.string().trim().max(60).default(""),
});
export const tagsPageResultSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(z.object({
    tag: z.string(), uso_em_contatos: z.number(), uso_em_leads: z.number(),
    uso_em_conversas: z.number(), em_regras: z.number(),
    cor: z.string().nullable(), descricao: z.string().nullable(), no_vocabulario: z.boolean(),
  })),
});
