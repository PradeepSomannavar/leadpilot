/**
 * GET /api/v1/plataformas-de-anuncio/google/connect — começa a conexão da
 * organização com o Google Ads.
 */
import { randomBytes } from "node:crypto";

import { z } from "zod";
import { authenticatedSessionId, requireSupportWrite } from "@/lib/impersonate/support";
import { NextResponse, type NextRequest } from "next/server";

import { assinarVinculo, NOME_DO_VINCULO, VALIDADE_DO_VINCULO_S } from "@/lib/agenda/google/vinculo";

import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { CAMINHO_DO_CALLBACK, configuracaoDoGoogleAds } from "@/lib/plataformas-de-anuncio/google/config";
import { emitirEstado } from "@/lib/plataformas-de-anuncio/google/estado";
import { montarUrlDeConsentimento } from "@/lib/plataformas-de-anuncio/google/oauth";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

function redirectWithError(resultCode: string, req: NextRequest): NextResponse {
  const base = env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return comIdDaRequisicao(NextResponse.redirect(new URL(`/app/settings/conversoes?erro=${resultCode}`, base)), req);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = req.headers.get("x-request-id") ?? undefined;

  const authorization = await requireRole("admin", { requestId, resource: "ad_platform_connections" });
  if (!authorization.ok) return authorization.response;
  const { user, org } = authorization;

  const selection = z
    .enum(["google_ads", "data_manager"])
    .safeParse(new URL(req.url).searchParams.get("api") ?? "data_manager");
  if (!selection.success) return redirectWithError("estado_invalido", req);
  const api = selection.data;
  const app = configuracaoDoGoogleAds(api);
  if (!app) {
    // No audit: no connection was attempted, and an installation without a
    // key is not an organization event, just as in the Calendar counterpart.
    return redirectWithError("google_ads_nao_configurado", req);
  }

  // Generate the nonce here because it is used twice: in `state` and in the
  // binding cookie signature. The callback checks the pair.
  const nonce = randomBytes(16).toString("base64url");

  let state: string;
  try {
    state = emitirEstado(
      { organizationId: org.orgId, userId: user.id, api, authSessionId: await authenticatedSessionId() },
      { segredo: env.INTERNAL_SECRET, agora: new Date(), nonce },
    );
  } catch {
    return redirectWithError("estado_invalido", req);
  }

  // With a developer token, the same authorization allows creating conversion actions and
  // reading campaigns via the Google Ads API (0436).
  const includeGoogleAds = Boolean(env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim());
  const resultResponse = comIdDaRequisicao(NextResponse.redirect(montarUrlDeConsentimento(app, { state, api, incluirGoogleAds: includeGoogleAds })), requestId);
  // `lax` and `cookieSecure()` for the same reasons as the Calendar connect route: strict
  // cookies are not sent on the return from Google, and `secure:
  resultResponse.cookies.set(NOME_DO_VINCULO, assinarVinculo(nonce, env.INTERNAL_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: CAMINHO_DO_CALLBACK,
    maxAge: VALIDADE_DO_VINCULO_S,
  });
  return resultResponse;
}
