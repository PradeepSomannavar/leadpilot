/** Os schemas da Agenda no boundary da API. */
import { z } from "zod";

import { ApiErrorCodes } from "@/lib/api/errors";
import { dayOf } from "@/lib/kanban/calendario-do-funil";

import { pipelineFieldKeySchema } from "./settings";

export const INVALID_CALENDAR_DATE_CODE = ApiErrorCodes.data_de_calendario_invalida;

const shapeOfDaySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD");

const keyOfFieldOfQuerySchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  pipelineFieldKeySchema,
);

const keyOfFieldOptionalOfQuerySchema = z.preprocess(
  (valueLocal) => {
    if (typeof valueLocal !== "string") return valueLocal;
    const clean = valueLocal.trim();
    return clean === "" ? undefined : clean;
  },
  pipelineFieldKeySchema.optional(),
);

function isDayOfCalendar(day: string): boolean {
  return dayOf(day) === day;
}

export const dealDatesQuerySchema = z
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
          params: { codigo: INVALID_CALENDAR_DATE_CODE },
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

export type DealDatesQuery = z.infer<typeof dealDatesQuerySchema>;

export const layerSelectionSchema = z.object({
  ligada: z.boolean(),
  funilId: z.string().trim().uuid("Enter the pipeline.").nullable(),
  campo: pipelineFieldKeySchema.nullable(),
  campoFim: pipelineFieldKeySchema.nullable(),
});

export type LayerSelectionInput = z.infer<typeof layerSelectionSchema>;

export function calendarRejection(error: z.ZodError): boolean {
  return error.issues.some((issue) => {
    const params = (issue as { params?: Record<string, unknown> }).params;
    return params?.codigo === INVALID_CALENDAR_DATE_CODE;
  });
}
