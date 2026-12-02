
import { ApiError } from "@/lib/api/types";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  canonizarCamposDoFunil,
  type RecusaDeOpcao,
} from "@/lib/leads/campos-pesquisaveis";
import { defsDoPadraoDoFunil } from "@/lib/leads/padrao-do-campo";


export const MENSAGEM_DE_FORA_DA_LISTA =
  "The value isn't one of the options registered in this field.";


export function erroForaDaLista(
  rejections: readonly RecusaDeOpcao[],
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
    `${traduzir(MENSAGEM_DE_FORA_DA_LISTA, language)}${where}`,
  );
}


export function canonizaOpcoesDoFunil(
  settings: unknown,
  toAssess: Record<string, unknown> | undefined | null,
  ctx: { requestId: string; idioma?: Idioma },
  options: { manterForaDaLista?: boolean } = {},
): { mudados: Record<string, unknown>; recusas: RecusaDeOpcao[] } {
  if (!toAssess || Object.keys(toAssess).length === 0) return { mudados: {}, recusas: [] };

  const { mudados: changed, recusas: rejections } = canonizarCamposDoFunil(
    defsDoPadraoDoFunil(settings, "negocio"),
    toAssess,
  );

  if (rejections.length > 0 && options.manterForaDaLista !== true) {
    throw erroForaDaLista(rejections, ctx.requestId, ctx.idioma ?? "en");
  }



  return { mudados: changed, recusas: rejections };
}
