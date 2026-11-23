import { requireSupportWrite, authenticatedSessionId } from "@/lib/impersonate/support";
/** GET /api/v1/agenda/google/connect — starts connecting a Google calendar. */

import { randomBytes } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { CAMINHO_DO_CALLBACK, configuracaoDoGoogle, origemLocalDosCabecalhos } from "@/lib/agenda/google/config";
import { emitirEstado } from "@/lib/agenda/google/estado";
import { assinarVinculo, NOME_DO_VINCULO, VALIDADE_DO_VINCULO_S } from "@/lib/agenda/google/vinculo";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { createClient } from "@/lib/supabase/server";
import { meetAbertoLigado } from "@/lib/schemas/settings";
import {
  ESCOPO_MEET_ESPACO_ABERTO,
  montarUrlDeConsentimento,
} from "@/lib/agenda/google/oauth";
import { env } from "@/lib/env";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

/** OPTIONAL scopes this organization's reconnection must request (#2063). */
async function optionalScopesForOrganization(orgId: string): Promise<string[]> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle();
    return meetAbertoLigado((data as { settings?: unknown } | null)?.settings)
      ? [ESCOPO_MEET_ESPACO_ABERTO]
      : [];
  } catch {
    return [];
  }
}

/** Returns to the Calendar with a code the screen can translate. */
function returnWithError(code: string, req: NextRequest): NextResponse {
  const base = env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return comIdDaRequisicao(NextResponse.redirect(new URL(`/app/agenda?erro=${codigo}`, base)), req);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = req.headers.get("x-request-id") ?? undefined;

  const authorization = await requireRole("agent", { requestId, resource: "calendar_connections" });
  if (!authorization.ok) return authorization.response;
  const { user, org } = authorization;

  const app = await configuracaoDoGoogle(origemLocalDosCabecalhos(req.headers) ?? undefined);
  if (!app) {
    // Do not audit: no connection attempt occurred, and filling the audit log
    // with "the installation has no key" adds noise to a table billed per row.
    return returnWithError("google_nao_configurado", req);
  }

  // Generate the nonce HERE (instead of letting `emitirEstado` choose one)
  // because it needs to be known twice:
  const nonce = randomBytes(16).toString("base64url");

  let state: string;
  try {
    state = emitirEstado(
      { organizationId: org.orgId, userId: user.id, authSessionId: await authenticatedSessionId() },
      { segredo: env.INTERNAL_SECRET, agora: new Date(), nonce },
    );
  } catch {
    // `emitirEstado` deliberately rejects short secrets: with a weak key, the
    // Google callback could not be verified, and in an installation with more than one …
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId: org.orgId,
      metadata: { reason: "segredo_de_state_indisponivel" },
    });
    return returnWithError("segredo_indisponivel", req);
  }

  // `contaSugerida` avoids the most common flow error: authorizing with the
  // personal account already signed in to the browser and seeing the wrong calendar.
  const url = montarUrlDeConsentimento(app, {
    state,
    contaSugerida: user.email,
    escoposOpcionais: await optionalScopesForOrganization(org.orgId),
  });

  await audit({
    action: "agenda.google.conexao_iniciada",
    organizationId: org.orgId,
    metadata: { user_id: user.id },
  });

  const response = comIdDaRequisicao(NextResponse.redirect(url), req);

  // ⚠️ `sameSite: "lax"` IS THE POINT OF THIS COOKIE; changing it to "strict"
  // breaks the entire flow again.
  response.cookies.set(NOME_DO_VINCULO, assinarVinculo(nonce, env.INTERNAL_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: CAMINHO_DO_CALLBACK,
    maxAge: VALIDADE_DO_VINCULO_S,
  });

  return response;
}
