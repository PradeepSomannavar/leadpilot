/** A tradução de uma falha de leitura para uma resposta HTTP. */
import { fail, type ApiError } from "@/lib/api/wrappers";
import type { NextResponse } from "next/server";
import type { FalhaDeLeitura } from "@/lib/plataformas-de-anuncio/types";

interface Opcoes {
  requestId?: string;
}

export function respostaDeFalha(
  falha: FalhaDeLeitura,
  detalhe: string,
  { requestId }: Opcoes = {},
): NextResponse<ApiError> {
  switch (falha) {
    case "token_invalido":
      return fail(
        "ads_token_invalido",
        "The platform refused the access token. Generate a new one in Settings › Meta Ads.",
        422,
        { requestId, details: detalhe },
      );

    case "permissao_insuficiente":
      // Distinto do anterior de propósito: quem cair aqui e gerar um token novo
      // com o mesmo escopo volta ao mesmo erro. A frase precisa citar `ads_read`.
      return fail(
        "ads_permissao_insuficiente",
        "The token doesn't have permission to read ads (ads_read) or doesn't reach this account.",
        422,
        { requestId, details: detalhe },
      );

    case "limite_de_chamadas":
      // ⚠️ 422, e NÃO o 429 que a semântica pediria. A razão é local e concreta:
      return fail(
        "ads_limite_de_chamadas",
        "The platform limited the calls. Wait a few minutes and refresh again.",
        422,
        { requestId, details: detalhe },
      );

    case "campo_invalido":
      // 502 porque a culpa não é de quem pediu: ou é bug nosso, ou a plataforma
      // removeu um campo da versão que fixamos.
      return fail(
        "ads_campo_invalido",
        "The platform rejected a field in this query. This is a system issue, not your account's — let whoever maintains the installation know.",
        502,
        { requestId, details: detalhe },
      );

    case "transitorio":
      return fail(
        "upstream_unavailable",
        "I couldn't reach the platform right now. Try refreshing again shortly.",
        502,
        { requestId, details: detalhe },
      );
  }
}

/** A ausência de credencial, que não é falha de leitura e sim de configuração. */
export function respostaSemConexao(
  motivo: "sem_conexao" | "cifra_indisponivel",
  { requestId }: Opcoes = {},
): NextResponse<ApiError> {
  if (motivo === "cifra_indisponivel") {
    // Problema de INSTALAÇÃO (a chave mestra não está no ambiente).
    return fail(
      "ads_cifra_indisponivel",
      "The installation's encryption key isn't available, so the saved token can't be read. This is a server configuration issue.",
      503,
      { requestId },
    );
  }
  return fail(
    "ads_sem_conexao",
    "No ad account connected. Connect one in Settings › Meta Ads.",
    422,
    { requestId },
  );
}
