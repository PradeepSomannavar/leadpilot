"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

import { desconectarLoginCodex, guardarLoginCodex, lerLoginCodex } from "@/lib/ai/credenciais/login-codex";
import { fecharAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";
import {
  FalhaAoListarModelosDaAssinatura,
  listarModelosDaAssinatura,
} from "@/lib/ai/catalogo/modelos-da-assinatura";
import { logger } from "@/lib/logger";
import { lerOuCriarHostIdSiwc } from "@/lib/ai/credenciais/host-siwc";
import {
  CLIENTE_DINAMICO_SIWC,
  ENDPOINT_DE_JWKS,
  lerRetornoColado,
  trocarCodigoPorTokens,
} from "@/lib/ai/pontos/pkce-da-assinatura";
import { verificarEstado } from "@/lib/agenda/google/estado";
import { audit } from "@/lib/audit";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { env } from "@/lib/env";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

/** Validates the pasted SIWC authorization and saves the company's ChatGPT account. */
const entradaSchema = z.object({
  codigo: z.string().min(1).max(4096),
  codeVerifier: z.string().min(43).max(128),
});

export type ConectarLoginCodexResult = { ok: true } | { ok: false; error: string };

export async function conectarLoginCodex(
  input: z.infer<typeof entradaSchema>,
): Promise<ConectarLoginCodexResult> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) return { ok: false, error: "forbidden_role" };
  // Read-only or ended support sessions cannot write or delete the company account.
  if (supportWriteError(authUser.support)) return { ok: false, error: "somente_leitura" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  const retorno = lerRetornoColado(parsed.data.codigo);
  if (!retorno) return { ok: false, error: "retorno_sem_estado" };
  if (retorno.error === "access_denied") return { ok: false, error: "consentimento_recusado" };
  if (!retorno.code) return { ok: false, error: "retorno_sem_estado" };
  let state: ReturnType<typeof verificarEstado> = null;
  try {
    state = verificarEstado(retorno.state, { segredo: env.INTERNAL_SECRET, agora: new Date() });
  } catch {
    // Missing or short secret: reject because the callback cannot be verified without it.
    state = null;
  }
  if (!state || state.organizationId !== activeOrg.orgId || state.userId !== authUser.id) {
    return { ok: false, error: "estado_invalido" };
  }

  const expectedClientId = state.authSessionId;
  if (!expectedClientId) return { ok: false, error: "estado_invalido" };
  const clientId = expectedClientId === CLIENTE_DINAMICO_SIWC ? retorno.clientId : expectedClientId;
  if (!clientId || (retorno.clientId && retorno.clientId !== clientId)) {
    return { ok: false, error: "registro_incompleto" };
  }
  const admin = createAdminClient();
  const extAgentHostId = await lerOuCriarHostIdSiwc(admin);
  if (!extAgentHostId) return { ok: false, error: "host_siwc" };

  // The callback is valid ONCE: consume the `state` nonce BEFORE exchange,
  // using the same table and rationale as the Google Calendar callback …
  const { error: nonceError } = await admin.from("calendar_oauth_nonces").insert({
    nonce: state.nonce,
    organization_id: activeOrg.orgId,
    user_id: authUser.id,
    expira_em: new Date(state.expiraEmMs).toISOString(),
  });
  if (nonceError) return { ok: false, error: nonceError.code === "23505" ? "estado_invalido" : "banco" };

  let tokens: Awaited<ReturnType<typeof trocarCodigoPorTokens>>;
  try {
    tokens = await trocarCodigoPorTokens({
      code: retorno.code,
      codeVerifier: parsed.data.codeVerifier,
      clientId,
    });
  } catch {
    // Omit details from the response: the provider body may contain credentials,
    // and the screen only needs to know that the exchange failed.
    return { ok: false, error: "troca_recusada" };
  }

  if (!tokens.id_token || !tokens.scopes?.includes("chatgpt.tokens.use.direct")) {
    return { ok: false, error: "plano_nao_autorizado" };
  }
  if (!tokens.scopes.includes("resource.invoke")) {
    return { ok: false, error: "plano_nao_autorizado" };
  }

  let identity: { subject: string; email?: string };
  try {
    const jwks = createRemoteJWKSet(new URL(ENDPOINT_DE_JWKS));
    const verificado = await jwtVerify(tokens.id_token, jwks, {
      issuer: "https://auth.openai.com",
      audience: clientId,
    });
    const nonce = verificado.payload.nonce;
    const subject = verificado.payload.sub;
    const email = verificado.payload.email;
    if (nonce !== state.nonce || typeof subject !== "string" || subject.length === 0) {
      return { ok: false, error: "identidade_invalida" };
    }
    identity = {
      subject,
      ...(typeof email === "string" ? { email } : {}),
    };
  } catch {
    return { ok: false, error: "identidade_invalida" };
  }

  const previousCredential = await lerLoginCodex({ admin, orgId: activeOrg.orgId });
  if (previousCredential?.subject && previousCredential.subject !== identity.subject) {
    return { ok: false, error: "conta_diferente" };
  }
  tokens = {
    ...tokens,
    client_id: clientId,
    subject: identity.subject,
    ...(identity.email ? { email: identity.email } : {}),
    ext_agent_host_id: extAgentHostId,
    token_type: tokens.token_type ?? "Bearer",
  };

  const saved = await guardarLoginCodex({
    admin,
    orgId: activeOrg.orgId,
    userId: authUser.id,
    tokens,
  });
  if (!saved.ok) return { ok: false, error: saved.motivo };

  // This is the "Reconnect" button path, also used by the alerts dashboard. Two
  // things happen here, both best effort:
  await fecharAvisoDaAssinatura(admin, activeOrg.orgId).catch(() => "falhou");
  await listarModelosDaAssinatura(activeOrg.orgId).catch((failure) => {
    logger.warn("[ai.credentials] a conta voltou, mas a listagem de modelos falhou", {
      organizationId: activeOrg.orgId,
      motivo: failure instanceof FalhaAoListarModelosDaAssinatura ? failure.motivo : "desconhecido",
    });
    return null;
  });

  const hdrs = await headers();
  await audit({
    action: "ai.login_codex_conectado",
    actorUserId: authUser.id,
    // The COMPANY now carries the audit trail (#1672, item 6): there are multiple
    // accounts across companies, and the question is "who connected, in which company, and when?"
    organizationId: activeOrg.orgId,
    resourceType: "ai_provider_credential",
    resourceId: saved.id,
    metadata: { provedor: "openai-assinatura" },
    requestId: hdrs.get("x-request-id"),
    ip: ipDoCliente(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/app/ai/credentials");
  return { ok: true };
}

export type DesconectarLoginCodexResult = { ok: true } | { ok: false; error: string };

/** DISCONNECT the company account by deleting its row. */
export async function desconectarLoginCodexAgora(): Promise<DesconectarLoginCodexResult> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) return { ok: false, error: "forbidden_role" };
  // Read-only or ended support sessions cannot write or delete the company account.
  if (supportWriteError(authUser.support)) return { ok: false, error: "somente_leitura" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { data: row } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", activeOrg.orgId)
    .eq("provider", "openai-assinatura")
    .eq("is_active", true)
    .maybeSingle();

  const deleted = await desconectarLoginCodex({ admin, orgId: activeOrg.orgId });
  if (!deleted) return { ok: false, error: "banco" };

  if (row?.id) {
    const hdrs = await headers();
    await audit({
      action: "ai.login_codex_desconectado",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "ai_provider_credential",
      resourceId: row.id,
      metadata: { provedor: "openai-assinatura" },
      requestId: hdrs.get("x-request-id"),
      ip: ipDoCliente(hdrs),
      userAgent: hdrs.get("user-agent"),
    });
  }

  revalidatePath("/app/ai/credentials");
  return { ok: true };
}
