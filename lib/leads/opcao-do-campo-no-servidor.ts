
import { ApiError } from "@/lib/api/types";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  canonicalizePipelineFields,
  type OptionRejection,
} from "@/lib/leads/campos-pesquisaveis";
import { pipelinePatternDefs } from "@/lib/leads/padrao-do-campo";


export const OUT_OF_LIST_MESSAGE =
  "The value isn't one of the options registered in this field.";


export function outOfListError(
  rejections: readonly OptionRejection[],
  requestId: string,
  language: Idioma = "en",
): ApiError {


  const first = rejections[0];
  const where = first ? ` Campo "${first.campo}", valor "${first.valor}".` : "";
  return new ApiError(
    422,
    "custom_field_value_not_in_list",
    { recusas: rejections },
    requestId,
    `${translate(OUT_OF_LIST_MESSAGE, language)}${where}`,
  );
}


export function canonicalizePipelineOptions(
  settings: unknown,
  toAssess: Record<string, unknown> | undefined | null,
  ctx: { requestId: string; idioma?: Idioma },
  options: { manterForaDaLista?: boolean } = {},
): { mudados: Record<string, unknown>; recusas: OptionRejection[] } {
  if (!toAssess || Object.keys(toAssess).length === 0) return { mudados: {}, recusas: [] };

  const { mudados: changed, recusas: rejections } = canonicalizePipelineFields(
    pipelinePatternDefs(settings, "negocio"),
    toAssess,
  );

  if (rejections.length > 0 && options.manterForaDaLista !== true) {
    throw outOfListError(rejections, ctx.requestId, ctx.idioma ?? "en");
  }



  return { mudados: changed, recusas: rejections };
}
