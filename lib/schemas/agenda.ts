/** Os schemas da Agenda no boundary da API. */
import { z } from "zod";

import { ApiErrorCodes } from "@/lib/api/errors";
import { dayOf } from "@/lib/kanban/calendario-do-funil";

import { chaveDeCampoDoFunilSchema } from "./settings";

export const CODIGO_DATA_DE_CALENDARIO_INVALIDA = ApiErrorCodes.data_de_calendario_invalida;

const shapeOfDaySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD");

const keyOfFieldOfQuerySchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  chaveDeCampoDoFunilSchema,
);

const keyOfFieldOptionalOfQuerySchema = z.preprocess(
  (valueLocal) => {
    if (typeof valueLocal !== "string") return valueLocal;
    const clean = valueLocal.trim();
    return clean === "" ? undefined : clean;
  },
  chaveDeCampoDoFunilSchema.optional(),
);

function isDayOfCalendar(day: string): boolean {
  return dayOf(day) === day;
}

export const datasDosNegociosQuerySchema = z
  .object({
    pipeline_id: z.string().trim().uuid("Enter the pipeline."),
    campo: keyOfFieldOfQuerySchema,
    campo_fim: keyOfFieldOptionalOfQuerySchema,
    de: shapeOfDaySchema,
    ate: shapeOfDaySchema,
  })
  .superRefine((query, ctx) => {
    const impossibleItems = (["de", "ate"] as const).filter((side) => !isDayOfCalendar(query[side]));
    if (impossibleItems.length > 0) {
      for (const sideLocal of impossibleItems) {
        ctx.addIssue({
          code: "custom",
          path: [sideLocal],
          message: "Invalid calendar date.",
          params: { codigo: CODIGO_DATA_DE_CALENDARIO_INVALIDA },
        });
      }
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

export const escolhaDaCamadaSchema = z.object({
  ligada: z.boolean(),
  funilId: z.string().trim().uuid("Enter the pipeline.").nullable(),
  campo: chaveDeCampoDoFunilSchema.nullable(),
  campoFim: chaveDeCampoDoFunilSchema.nullable(),
});

export type EscolhaDaCamadaInput = z.infer<typeof escolhaDaCamadaSchema>;

export function recusaDeCalendario(error: z.ZodError): boolean {
  return error.issues.some((issue) => {
    const params = (issue as { params?: Record<string, unknown> }).params;
    return params?.codigo === CODIGO_DATA_DE_CALENDARIO_INVALIDA;
  });
}
