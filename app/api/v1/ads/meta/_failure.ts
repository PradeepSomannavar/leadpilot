/** Maps a read failure to an HTTP response. */
import { fail, type ApiError } from "@/lib/api/wrappers";
import type { NextResponse } from "next/server";
import type { ReadFailure } from "@/lib/ad-platforms/types";

interface Options {
  requestId?: string;
}

export function failureResponse(
  failure: ReadFailure,
  detalhe: string,
  { requestId }: Options = {},
): NextResponse<ApiError> {
  switch (failure) {
    case "token_invalido":
      return fail(
        "ads_invalid_token",
        "The platform refused the access token. Generate a new one in Settings › Meta Ads.",
        422,
        { requestId, details: detalhe },
      );

    case "permissao_insuficiente":
      // Different from the preceding case on purpose: a new token with the same
      // scope would return the same error. The message must mention `ads_read`.
      return fail(
        "ads_insufficient_permission",
        "The token doesn't have permission to read ads (ads_read) or doesn't reach this account.",
        422,
        { requestId, details: detalhe },
      );

    case "limite_de_chamadas":
      // ⚠️ 422, NOT the 429 the semantics would suggest. There is a specific reason:
      return fail(
        "ads_rate_limit_reached",
        "The platform limited the calls. Wait a few minutes and refresh again.",
        422,
        { requestId, details: detalhe },
      );

    case "campo_invalido":
      // 502 because the caller is not at fault: either we have a bug or the
      // platform removed a field from the version we pinned.
      return fail(
        "ads_invalid_field",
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

/** A missing credential is a configuration failure, not a read failure. */
export function noConnectionResponse(
  motivo: "sem_conexao" | "cifra_indisponivel",
  { requestId }: Options = {},
): NextResponse<ApiError> {
  if (motivo === "cifra_indisponivel") {
    // INSTALLATION issue (the master key is not in the environment).
    return fail(
      "ads_encryption_unavailable",
      "The installation's encryption key isn't available, so the saved token can't be read. This is a server configuration issue.",
      503,
      { requestId },
    );
  }
  return fail(
    "ads_not_connected",
    "No ad account connected. Connect one in Settings › Meta Ads.",
    422,
    { requestId },
  );
}
