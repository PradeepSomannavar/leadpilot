/** GET /api/v1/contacts/{id}/avatar — serve a foto de perfil do contato. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { extractBearer } from "@/lib/mcp/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Vida da URL assinada. Curta de propósito: se vazar, expira sozinha. */
const SIGNED_TTL_SECONDS = 300;

/** Quanto o browser guarda o próprio redirect. */
const BROWSER_CACHE_SECONDS = 240;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  // Porta (b) — servidor. Entra só quem mandou um Bearer no `authorization`:
  let orgId: string;
  let navegador = false;
  if (extractBearer(req.headers.get("authorization"))) {
    const authz = await resolveAuthDual(req, {
      requestId,
      resource: "contacts",
      role: "viewer",
      scope: "contacts:read",
    });
    if (!authz.ok) return authz.response;
    // Esta rota está em PUBLIC_PATHS, logo não há estrangulamento a montante:
    // o que não for contado aqui não é contado em lugar nenhum.
    const teto = await tetoDeEscritaDoToken(authz, "contacts", requestId);
    if (teto) return teto;
    orgId = authz.organizationId;
  } else {
    // Porta (a) — navegador: loadAuthUser + organização ativa, o caminho de
    // SEMPRE desta rota, sem linha nova de comportamento.
    const authUser = await loadAuthUser();
    const ativa = await orgAtivaDaApi(authUser, requestId);
    if (!ativa.ok) return ativa.response;
    const activeOrg = ativa.org;
    if (!activeOrg) {
      return fail("no_active_org", "No active organization.", 403, { requestId });
    }
    orgId = activeOrg.orgId;
    navegador = true;
  }

  // A sessão humana respeita o recorte RLS; Bearer mantém o escopo
  // contacts:read já conferido e a organização da linha do token.
  if (navegador) {
    const session = await createClient();
    const { data: visible, error: scopeError } = await session
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (scopeError)
      return fail("internal_error", "Couldn't check the contact.", 500, { requestId });
    if (!visible) return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }
  const admin = createAdminClient();
  // Service role bypassa RLS: o filtro por organization_id é obrigatório e vem
  // da sessão ou da LINHA DO TOKEN, nunca do path (doutrina do CLAUDE.md).
  const { data: contato } = await admin
    .from("contacts")
    .select("avatar_storage_path, is_anonymized")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();

  const row = contato as { avatar_storage_path?: string | null; is_anonymized?: boolean } | null;
  if (!row?.avatar_storage_path || row.is_anonymized) {
    // 404 e não erro: "sem foto" é o estado normal da maioria dos contatos, e o
    // <AvatarFallback> das iniciais assume sozinho.
    return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }

  const { data: signed, error } = await admin.storage
    .from("whatsapp-media")
    .createSignedUrl(row.avatar_storage_path, SIGNED_TTL_SECONDS);

  if (error || !signed?.signedUrl) {
    return comIdDaRequisicao(new Response(null, { status: 404 }), requestId);
  }

  // Response.redirect() devolve headers imutáveis — não dá pra anexar o
  // Cache-Control depois. Por isso o 307 é montado à mão.
  return comIdDaRequisicao(new Response(null, {
    status: 307,
    headers: {
      Location: signed.signedUrl,
      "Cache-Control": `private, max-age=${BROWSER_CACHE_SECONDS}`,
    },
  }), requestId);
}
