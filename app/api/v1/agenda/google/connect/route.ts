import { requireSupportWrite, authenticatedSessionId } from "@/lib/impersonate/support";
/** GET /api/v1/agenda/google/connect — começa a conexão da agenda do Google. */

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

/** Os escopos OPCIONAIS que a reconexão desta organização tem de pedir (#2063). */
async function escoposOpcionaisDaOrganizacao(orgId: string): Promise<string[]> {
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

/** Volta para a Agenda com um código que a tela sabe traduzir. */
function voltarComErro(codigo: string, req: NextRequest): NextResponse {
  const base = env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return comIdDaRequisicao(NextResponse.redirect(new URL(`/app/agenda?erro=${codigo}`, base)), req);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = req.headers.get("x-request-id") ?? undefined;

  const autorizado = await requireRole("agent", { requestId, resource: "calendar_connections" });
  if (!autorizado.ok) return autorizado.response;
  const { user, org } = autorizado;

  const app = await configuracaoDoGoogle(origemLocalDosCabecalhos(req.headers) ?? undefined);
  if (!app) {
    // Não audita: não houve tentativa de conectar nada, e encher o audit log de
    // "a instalação não tem chave" é ruído numa tabela que se paga por linha.
    return voltarComErro("google_nao_configurado", req);
  }

  // O nonce é gerado AQUI (em vez de deixar `emitirEstado` sortear) porque ele
  // precisa ser conhecido duas vezes:
  const nonce = randomBytes(16).toString("base64url");

  let state: string;
  try {
    state = emitirEstado(
      { organizationId: org.orgId, userId: user.id, authSessionId: await authenticatedSessionId() },
      { segredo: env.INTERNAL_SECRET, agora: new Date(), nonce },
    );
  } catch {
    // `emitirEstado` recusa segredo curto de propósito: com chave fraca o
    // retorno do Google não seria verificável, e numa instalação com mais de uma …
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId: org.orgId,
      metadata: { reason: "segredo_de_state_indisponivel" },
    });
    return voltarComErro("segredo_indisponivel", req);
  }

  // `contaSugerida` evita o erro mais comum do fluxo: autorizar com a conta
  // pessoal que já estava logada no navegador e ver a agenda errada aparecer.
  const url = montarUrlDeConsentimento(app, {
    state,
    contaSugerida: user.email,
    escoposOpcionais: await escoposOpcionaisDaOrganizacao(org.orgId),
  });

  await audit({
    action: "agenda.google.conexao_iniciada",
    organizationId: org.orgId,
    metadata: { user_id: user.id },
  });

  const resposta = comIdDaRequisicao(NextResponse.redirect(url), req);

  // ⚠️ `sameSite: "lax"` É O PONTO DESTE COOKIE, e trocá-lo por "strict" volta a
  // quebrar o fluxo inteiro.
  resposta.cookies.set(NOME_DO_VINCULO, assinarVinculo(nonce, env.INTERNAL_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: CAMINHO_DO_CALLBACK,
    maxAge: VALIDADE_DO_VINCULO_S,
  });

  return resposta;
}
