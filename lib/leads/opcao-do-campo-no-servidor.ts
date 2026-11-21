/**
 * A régua da OPÇÃO DO CAMPO no SERVIDOR (#3508) — a tradução do veredito puro
 * (`lib/leads/campos-pesquisaveis`) para o que as rotas fazem com ele.
 */
import { ApiError } from "@/lib/api/types";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  canonizarCamposDoFunil,
  type RecusaDeOpcao,
} from "@/lib/leads/campos-pesquisaveis";
import { defsDoPadraoDoFunil } from "@/lib/leads/padrao-do-campo";

/**
 * A frase da recusa. O campo e o valor que não casaram vão colados nela em
 * `erroForaDaLista`:
 */
export const MENSAGEM_DE_FORA_DA_LISTA =
  "The value isn't one of the options registered in this field.";

/** 422: o valor não é nenhuma das opções do campo de seleção do funil. */
export function erroForaDaLista(
  recusas: readonly RecusaDeOpcao[],
  requestId: string,
  idioma: Idioma = "en",
): ApiError {
  // A frase é a chave traduzível; o CAMPO e o VALOR vão colados nela porque
  // quem escreve por tool (o agente de IA) recebe só a mensagem — `details` não …
  const primeira = recusas[0];
  const onde = primeira ? ` Campo "${primeira.campo}", valor "${primeira.valor}".` : "";
  return new ApiError(
    422,
    "custom_field_value_not_in_list",
    { recusas },
    requestId,
    `${traduzir(MENSAGEM_DE_FORA_DA_LISTA, idioma)}${onde}`,
  );
}

/** Julga o que a escrita vai gravar e devolve SÓ o que muda, já canônico. */
export function canonizaOpcoesDoFunil(
  settings: unknown,
  aJulgar: Record<string, unknown> | undefined | null,
  ctx: { requestId: string; idioma?: Idioma },
  opcoes: { manterForaDaLista?: boolean } = {},
): { mudados: Record<string, unknown>; recusas: RecusaDeOpcao[] } {
  if (!aJulgar || Object.keys(aJulgar).length === 0) return { mudados: {}, recusas: [] };

  const { mudados, recusas } = canonizarCamposDoFunil(
    defsDoPadraoDoFunil(settings, "negocio"),
    aJulgar,
  );

  if (recusas.length > 0 && opcoes.manterForaDaLista !== true) {
    throw erroForaDaLista(recusas, ctx.requestId, ctx.idioma ?? "en");
  }

  // `mudados` e `recusas` vêm disjuntos (o recusado nunca é canônico), então o
  // que se aplica aqui é só o que casou; o resto continua como veio.
  return { mudados, recusas };
}
