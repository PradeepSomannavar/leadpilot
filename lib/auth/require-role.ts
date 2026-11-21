/** Helper ÚNICO de autorização por role nas rotas /api/v1 (spec 13 §4 — G2-01). */
import { headers } from "next/headers";
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { CODIGO_ORG_DIVERGENTE, HEADER_ORG_DA_ABA } from "@/lib/auth/org-da-aba";
import { loadAuthUser, mfaEmDivida, mfaEmDividaEstrita, orgAtivaSemPortao } from "@/lib/auth/server";
import {
  CODIGO_SENHA_PROVISORIA,
  MENSAGEM_SENHA_PROVISORIA,
  senhaProvisoriaPendente,
} from "@/lib/auth/senha-provisoria";
import { ROLE_RANK, type ActiveOrg, type AuthUser, type Role } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { STATUS_OPERANTE, ehOperante } from "@/lib/organizacao/operante";
import { createClient } from "@/lib/supabase/server";

export type RoleCheck =
  | { ok: true; user: AuthUser; org: ActiveOrg }
  | { ok: false; response: NextResponse<ApiError> };

const MENSAGEM_DE_MFA =
  "Confirm the code from your authenticator app to continue.";

interface RequireRoleOpts {
  /** Correlaciona a resposta e o audit com o X-Request-Id da rota. */
  requestId?: string;
  /** resource_type gravado no audit `authz.denied` (ex.: "api_tokens"). */
  resource?: string;
  /**
   * Platform admin (role transversal) bypassa o rank do tenant.
   * - `true`:
   */
  allowPlatformAdmin?: boolean | "leitura";
  /**
   * Override da org onde o role é resolvido (default: org ativa do cookie).
   * Use quando a autorização é sobre a org do RECURSO (ex.:
   */
  organizationId?: string;
  /** Deixa passar org NÃO operante. Só rotas de LGPD e de cobrança. */
  permiteOrgSuspensa?: boolean;
}

/** O 403 da org não operante — o MESMO em `requireRole` e em `orgAtivaDaApi`. */
function orgSuspensa(user: AuthUser, requestId?: string): NextResponse<ApiError> {
  return fail("org_suspended", traduzir("This company's account is suspended.", user.idioma), 403, {
    requestId,
  });
}

/** O 403 da senha provisória — o MESMO em `requireRole` e em `orgAtivaDaApi`. */
function senhaAindaProvisoria(user: AuthUser, orgId: string, requestId?: string): NextResponse<ApiError> {
  return fail(CODIGO_SENHA_PROVISORIA, traduzir(MENSAGEM_SENHA_PROVISORIA, user.idioma), 403, {
    requestId,
    details: { organization_id: orgId },
  });
}

export type OrgDaApi =
  | { ok: true; org: ActiveOrg | null }
  | { ok: false; response: NextResponse<ApiError> };

/**
 * A org ativa para Route Handler que não passa por `requireRole` (rotas que
 * escolhem o próprio 401/403 de "sem org").
 */
export async function orgAtivaDaApi(user: AuthUser | null, requestId?: string): Promise<OrgDaApi> {
  const org = user ? await orgAtivaSemPortao(user) : null;
  // A rota fora do `requireRole` também não serve a quem ainda deve a troca de
  // senha (#3876) — a mesma recusa, o mesmo código.
  if (user && org && senhaProvisoriaPendente(user)) {
    return { ok: false, response: senhaAindaProvisoria(user, org.orgId, requestId) };
  }
  if (user && org && !ehOperante(org.org_status)) {
    return { ok: false, response: orgSuspensa(user, requestId) };
  }
  return { ok: true, org };
}

/** A organização que a ABA declara no header `X-Org-Da-Aba`, ou `null`. */
async function orgDaAbaNoHeader(): Promise<string | null> {
  try {
    const valor = (await headers()).get(HEADER_ORG_DA_ABA);
    return valor && valor.trim() ? valor.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Gate de rota: `const authz = await requireRole("manager", { requestId });`
 * `if (!authz.ok) return authz.response;`
 */
export async function requireRole(min: Role, opts: RequireRoleOpts = {}): Promise<RoleCheck> {
  const {
    requestId,
    resource,
    allowPlatformAdmin = false,
    organizationId,
    permiteOrgSuspensa = false,
  } = opts;

  const user = await loadAuthUser();
  if (!user) {
    return { ok: false, response: fail("unauthenticated", "Auth required.", 401, { requestId }) };
  }
  const t = (texto: string) => traduzir(texto, user.idioma);

  if (user.support && user.support.status !== "active") {
    return { ok: false, response: fail("forbidden", "The support session ended. Leave to continue.", 403, { requestId }) };
  }
  let org: ActiveOrg | null;
  if (organizationId) {
    const membership = user.organizations.find((o) => o.organization_id === organizationId);
    org = user.support?.organization_id === organizationId
      ? {
          orgId: organizationId,
          name: user.support.name,
          role: user.support.access_mode === "full" ? "admin" : "viewer",
          // `fn_support_context` só dá 'active' com a org em 'active' (e o
          // acompanhamento encerrado já saiu acima).
          org_status: STATUS_OPERANTE,
        }
      : membership
      ? {
          orgId: membership.organization_id,
          name: membership.organization_name,
          role: membership.role,
          org_status: membership.org_status ?? null,
          suspended_kind: membership.suspended_kind ?? null,
        }
      : allowPlatformAdmin !== false && user.is_platform_admin
        // Sem membership o status é desconhecido: `null` falha fechado. Hoje o
        // único chamador (LGPD anonymize) passa `permiteOrgSuspensa`.
        ? { orgId: organizationId, name: "—", role: "viewer", org_status: null }
        : null;
  } else {
    org = await orgAtivaSemPortao(user);
  }
  if (!org) {
    return {
      ok: false,
      response: fail("forbidden_tenant", t("No active organization."), 403, { requestId }),
    };
  }

  /** O GATE DO PRIMEIRO ACESSO (#3876) — AQUI, e não só no layout. */
  if (senhaProvisoriaPendente(user)) {
    return { ok: false, response: senhaAindaProvisoria(user, org.orgId, requestId) };
  }

  // #2335, metade 2 — A ESCRITA NÃO PODE IR PARA UMA ORGANIZAÇÃO DIFERENTE DA
  // QUE A ABA MOSTRA. O cookie `active_org` é um por sessão do NAVEGADOR:
  const aba = await orgDaAbaNoHeader();
  if (aba) {
    // Com `organizationId` (override para a org do RECURSO — ex.:
    const orgDoCookie = organizationId ? await orgAtivaSemPortao(user) : org;
    if (orgDoCookie && orgDoCookie.orgId !== aba) {
      return {
        ok: false,
        response: fail(
          CODIGO_ORG_DIVERGENTE,
          t("This tab is on a different organization than the session. Reload?"),
          409,
          {
            requestId,
            details: {
              organization_id: orgDoCookie.orgId,
              organization_name: orgDoCookie.name,
            },
          },
        ),
      };
    }
  }

  // ANTES do atalho de platform admin: nada que custe ou saia roda em org
  // parada, nem pelas mãos do dono da instalação.
  if (!permiteOrgSuspensa && !ehOperante(org.org_status)) {
    return { ok: false, response: orgSuspensa(user, requestId) };
  }

  if (user.is_platform_admin && !user.support && allowPlatformAdmin !== false) {
    if (allowPlatformAdmin === "leitura") return { ok: true, user, org };
    if (user.platform_admin_scope === "full") {
      // O alvo pode vir do path (`organizationId`), não do cookie:
      const peloPoderDePlataforma = ROLE_RANK[org.role] < ROLE_RANK.admin;
      if (peloPoderDePlataforma ? await mfaEmDividaEstrita() : await mfaEmDivida()) {
        void audit({
          action: "authz.denied",
          actorUserId: user.id,
          organizationId: org.orgId,
          resourceType: resource ?? null,
          requestId,
          metadata: { reason: "mfa_required", via: "platform_admin" },
        });
        return { ok: false, response: fail("mfa_required", t(MENSAGEM_DE_MFA), 403, { requestId }) };
      }
      return { ok: true, user, org };
    }
    // `support_readonly` com `true`: sem atalho — segue para o rank do tenant.
  }

  // Role efetivo do banco (não do snapshot do cookie/membership em memória).
  const supabase = await createClient();
  // Duas leituras independentes da mesma requisição: não somar a espera de
  // permissões com a de MFA em cada botão/consulta.
  const mfaPendente = mfaEmDivida().then(
    (required) => ({ required }),
    (error: unknown) => ({ error }),
  );
  const { data: effectiveRole, error } = await supabase.rpc("fn_user_role_in_org", {
    p_org: org.orgId,
  });
  if (error) {
    return { ok: false, response: fail("internal_error", error.message, 500, { requestId }) };
  }

  const rank = effectiveRole ? (ROLE_RANK[effectiveRole as Role] ?? 0) : 0;

  // MFA como política de SESSÃO, não só de cadastro.
  let mfaRequired = false;
  if (rank >= ROLE_RANK[min]) {
    const mfa = await mfaPendente;
    if ("error" in mfa) throw mfa.error;
    mfaRequired = mfa.required;
  }
  if (mfaRequired) {
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: resource ?? null,
      requestId,
      metadata: { reason: "mfa_required", effective_role: effectiveRole ?? null },
    });
    return { ok: false, response: fail("mfa_required", t(MENSAGEM_DE_MFA), 403, { requestId }) };
  }

  if (rank < ROLE_RANK[min]) {
    // Fire-and-forget: falha de audit alerta, não bloqueia o 403.
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: resource ?? null,
      requestId,
      metadata: { required_role: min, effective_role: effectiveRole ?? null },
    });
    return {
      ok: false,
      response: fail("forbidden_role", `Insufficient permission. Requires role >= ${min}.`, 403, {
        requestId,
      }),
    };
  }

  return { ok: true, user, org: { ...org, role: effectiveRole as Role } };
}
