/** Os schemas da Agenda no boundary da API. */
import { z } from "zod";

import { ApiErrorCodes } from "@/lib/api/errors";
import { diaDe } from "@/lib/kanban/calendario-do-funil";

import { chaveDeCampoDoFunilSchema } from "./settings";

/** O código de erro da data de calendário impossível. */
export const CODIGO_DATA_DE_CALENDARIO_INVALIDA = ApiErrorCodes.data_de_calendario_invalida;

/** `YYYY-MM-DD` — a forma, sem julgar o calendário. */
const formaDeDiaSchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD");

/** A chave do campo, já APARADA — e a mesma régua canônica depois. */
const chaveDeCampoDaQuerySchema = z.preprocess(
  (valor) => (typeof valor === "string" ? valor.trim() : valor),
  chaveDeCampoDoFunilSchema,
);

/** O segundo campo: aparado, e vazio vale AUSENTE (era falsy na leitura manual). */
const chaveDeCampoOpcionalDaQuerySchema = z.preprocess(
  (valor) => {
    if (typeof valor !== "string") return valor;
    const limpo = valor.trim();
    return limpo === "" ? undefined : limpo;
  },
  chaveDeCampoDoFunilSchema.optional(),
);

/** O dia existe no calendário? */
function ehDiaDoCalendario(dia: string): boolean {
  return diaDe(dia) === dia;
}

/** A querystring de `GET /api/v1/agenda/datas-dos-negocios`, canônica. */
export const datasDosNegociosQuerySchema = z
  .object({
    pipeline_id: z.string().trim().uuid("Enter the pipeline."),
    campo: chaveDeCampoDaQuerySchema,
    campo_fim: chaveDeCampoOpcionalDaQuerySchema,
    de: formaDeDiaSchema,
    ate: formaDeDiaSchema,
  })
  .superRefine((query, ctx) => {
    const impossiveis = (["de", "ate"] as const).filter((lado) => !ehDiaDoCalendario(query[lado]));
    if (impossiveis.length > 0) {
      for (const lado of impossiveis) {
        ctx.addIssue({
          code: "custom",
          path: [lado],
          message: "Invalid calendar date.",
          params: { codigo: CODIGO_DATA_DE_CALENDARIO_INVALIDA },
        });
      }
      // Com uma data impossível, "fim antes do início" é consequência do erro
      // anterior, e não uma segunda recusa a explicar:
      return;
    }
    if (query.de > query.ate) {
      ctx.addIssue({
        code: "custom",
        path: ["ate"],
        message: "The end of the period can't be before the start.",
      });
    }
  });

export type DatasDosNegociosQuery = z.infer<typeof datasDosNegociosQuerySchema>;

/** A ESCOLHA GUARDADA da camada "Datas dos negócios" (#4436, item 1), canônica. */
export const escolhaDaCamadaSchema = z.object({
  ligada: z.boolean(),
  funilId: z.string().trim().uuid("Enter the pipeline.").nullable(),
  campo: chaveDeCampoDoFunilSchema.nullable(),
  campoFim: chaveDeCampoDoFunilSchema.nullable(),
});

export type EscolhaDaCamadaInput = z.infer<typeof escolhaDaCamadaSchema>;

/** A recusa foi de CALENDÁRIO (e não de forma)? */
export function recusaDeCalendario(erro: z.ZodError): boolean {
  return erro.issues.some((issue) => {
    const params = (issue as { params?: Record<string, unknown> }).params;
    return params?.codigo === CODIGO_DATA_DE_CALENDARIO_INVALIDA;
  });
}
