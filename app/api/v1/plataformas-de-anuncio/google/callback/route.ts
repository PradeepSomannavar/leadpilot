/**
 * GET /api/v1/plataformas-de-anuncio/google/callback — a volta do
 * consentimento do Google Ads.
 */
import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { NOME_DO_VINCULO, vinculoConfere } from "@/lib/agenda/google/vinculo";
import { supportCallbackWriteAllowed } from "@/lib/impersonate/support";
import { CAMINHO_DO_CALLBACK, configuracaoDoGoogleAds } from "@/lib/plataformas-de-anuncio/google/config";
import { verificarEstado } from "@/lib/plataformas-de-anuncio/google/estado";
import { trocarCodigoPorToken } from "@/lib/plataformas-de-anuncio/google/token";
import { createAdminClient } from "@/lib/supabase/admin";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

function goBack(base: string, params: Record<string, string>, req: NextRequest): NextResponse {
  const url = new URL("/app/settings/conversoes", base || "http://localhost:3000");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const resultResponse = comIdDaRequisicao(NextResponse.redirect(url), req);
  // All exits go through here: the binding ends with the flow, on success or error.
  resultResponse.cookies.set(NOME_DO_VINCULO, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: CAMINHO_DO_CALLBACK,
    maxAge: 0,
  });
  return resultResponse;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const base = env.NEXT_PUBLIC_APP_URL;
  const url = new URL(req.url);

  // 1. Cancellation is not an error.
  if (url.searchParams.get("error")) {
    return goBack(base, { erro: "cancelado" }, req);
  }

  // 2. `state` before `code`. Inside `try`: the route is public and
  // `verificarEstado` throws when `INTERNAL_SECRET` is too short; without this, 500.
  let currentState: ReturnType<typeof verificarEstado>;
  try {
    currentState = verificarEstado(url.searchParams.get("state"), {
      segredo: env.INTERNAL_SECRET,
      agora: new Date(),
    });
  } catch (viewError) {
    logger.error("[plataformas-de-anuncio.google.callback] state não verificável", {
      motivo: viewError instanceof Error ? viewError.message : String(viewError),
    });
    return goBack(base, { erro: "estado_invalido" }, req);
  }
  if (!currentState) return goBack(base, { erro: "estado_invalido" }, req);

  // The browser that returns must be the one that left. Check before consuming the nonce:
  // consuming it first would let someone with a leaked `state` block the legitimate callback.
  if (!vinculoConfere(req.cookies.get(NOME_DO_VINCULO)?.value, currentState.nonce, env.INTERNAL_SECRET)) {
    logger.warn("[plataformas-de-anuncio.google.callback] vínculo do navegador não confere", {
      organizationId: currentState.organizationId,
    });
    return goBack(base, { erro: "estado_invalido" }, req);
  }

  const code = url.searchParams.get("code");
  if (!code) return goBack(base, { erro: "sem_codigo" }, req);

  const app = configuracaoDoGoogleAds(currentState.api);
  if (!app) return goBack(base, { erro: "google_ads_nao_configurado" }, req);

  if (!(await supportCallbackWriteAllowed(currentState.organizationId, currentState.userId, currentState.authSessionId))) {
    return goBack(base, { erro: "estado_invalido" }, req);
  }

  const admin = createAdminClient();

  // The callback works ONCE: consume the `state` nonce BEFORE the exchange, using the
  // same table and rationale as the Google Calendar callback …
  const { error: nonceError } = await admin.from("calendar_oauth_nonces").insert({
    nonce: currentState.nonce,
    organization_id: currentState.organizationId,
    user_id: currentState.userId,
    expira_em: new Date(currentState.expiraEmMs).toISOString(),
  });
  if (nonceError) return goBack(base, { erro: "estado_invalido" }, req);

  // 3. Exchange only after state has been verified and consumed.
  const readResult = await trocarCodigoPorToken(app, code, { agora: new Date() });
  if (!readResult.ok) {
    logger.error("[plataformas-de-anuncio.google.callback] troca de código falhou", {
      organizationId: currentState.organizationId,
      motivo: readResult.motivo,
      detalhe: readResult.detalhe.slice(0, 300),
    });
    return goBack(base, { erro: "troca_falhou" }, req);
  }
  if (!readResult.token.refresh_token) {
    // Reconnection without `prompt=consent` worked (extremely rare, since
    // we always request it):
    return goBack(base, { erro: "sem_refresh_token" }, req);
  }

  // 4. Encrypt before upserting.
  const encrypted = await encryptWebhookSecret(admin, readResult.token.refresh_token);
  if (!encrypted) return goBack(base, { erro: "cifra_indisponivel" }, req);

  const { error } = await admin.from("ad_platform_connections").upsert(
    {
      organization_id: currentState.organizationId,
      platform: "google_ads",
      google_refresh_token_encrypted: encrypted,
      google_api: currentState.api,
      updated_by: currentState.userId,
    },
    { onConflict: "organization_id,platform" },
  );
  if (error) {
    logger.error("[plataformas-de-anuncio.google.callback] upsert falhou", {
      organizationId: currentState.organizationId,
      detalhe: error.message,
    });
    return goBack(base, { erro: "erro_ao_gravar" }, req);
  }

  await audit({
    action: "ad_platform_connection.updated",
    actorUserId: currentState.userId,
    organizationId: currentState.organizationId,
    resourceType: "ad_platform_connections",
    resourceId: null,
    metadata: { platform: "google_ads" },
  });

  return goBack(base, { ok: "1" }, req);
}
