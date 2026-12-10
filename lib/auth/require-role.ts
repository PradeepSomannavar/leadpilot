/** Helper ÚNICO de autorização por role nas rotas /api/v1 (spec 13 §4 — G2-01). */
import { headers } from "next/headers";
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { CODIGO_ORG_DIVERGENTE, HEADER_ORG_DA_ABA } from "@/lib/auth/tab-organization";
import { loadAuthUser, isMfaOutstanding, isMfaOutstandingStrict, activeOrganizationWithoutGate } from "@/lib/auth/server";
import {
  CODIGO_SENHA_PROVISORIA,
  TEMPORARY_PASSWORD_MESSAGE,
  hasPendingTemporaryPassword,
} from "@/lib/auth/temporary-password";
import { ROLE_RANK, type ActiveOrg, type AuthUser, type Role } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { OPERATING_STATUS, isOperating } from "@/lib/organization/operante";
import { createClient } from "@/lib/supabase/server";

export type RoleCheck =
  | { ok: true; user: AuthUser; org: ActiveOrg }
  | { ok: false; response: NextResponse<ApiError> };

const MFA_MESSAGE =
  "Confirm the code from your authenticator app to continue.";

interface RequireRoleOpts {

  requestId?: string;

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

  permiteOrgSuspensa?: boolean;
}


function suspendedOrg(user: AuthUser, requestId?: string): NextResponse<ApiError> {
  return fail("org_suspended", translate("This company's account is suspended.", user.idioma), 403, {
    requestId,
  });
}


function stillTemporaryPassword(user: AuthUser, orgId: string, requestId?: string): NextResponse<ApiError> {
  return fail(CODIGO_SENHA_PROVISORIA, translate(TEMPORARY_PASSWORD_MESSAGE, user.idioma), 403, {
    requestId,
    details: { organization_id: orgId },
  });
}

export type ApiOrganization =
  | { ok: true; org: ActiveOrg | null }
  | { ok: false; response: NextResponse<ApiError> };


export async function apiActiveOrganization(user: AuthUser | null, requestId?: string): Promise<ApiOrganization> {
  const org = user ? await activeOrganizationWithoutGate(user) : null;
  // A rota fora do `requireRole` também não serve a quem ainda deve a troca de
  // senha (#3876) — a mesma recusa, o mesmo código.
  if (user && org && hasPendingTemporaryPassword(user)) {
    return { ok: false, response: stillTemporaryPassword(user, org.orgId, requestId) };
  }
  if (user && org && !isOperating(org.org_status)) {
    return { ok: false, response: suspendedOrg(user, requestId) };
  }
  return { ok: true, org };
}


async function headerTabOrg(): Promise<string | null> {
  try {
    const value = (await headers()).get(HEADER_ORG_DA_ABA);
    return value && value.trim() ? value.trim() : null;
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
    permiteOrgSuspensa: allowsSuspendedOrg = false,
  } = opts;

  const user = await loadAuthUser();
  if (!user) {
    return { ok: false, response: fail("unauthenticated", "Auth required.", 401, { requestId }) };
  }
  const t = (text: string) => translate(text, user.idioma);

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


          org_status: OPERATING_STATUS,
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


        ? { orgId: organizationId, name: "—", role: "viewer", org_status: null }
        : null;
  } else {
    org = await activeOrganizationWithoutGate(user);
  }
  if (!org) {
    return {
      ok: false,
      response: fail("forbidden_tenant", t("No active organization."), 403, { requestId }),
    };
  }


  if (hasPendingTemporaryPassword(user)) {
    return { ok: false, response: stillTemporaryPassword(user, org.orgId, requestId) };
  }



  const tab = await headerTabOrg();
  if (tab) {

    const cookieOrg = organizationId ? await activeOrganizationWithoutGate(user) : org;
    if (cookieOrg && cookieOrg.orgId !== tab) {
      return {
        ok: false,
        response: fail(
          CODIGO_ORG_DIVERGENTE,
          t("This tab is on a different organization than the session. Reload?"),
          409,
          {
            requestId,
            details: {
              organization_id: cookieOrg.orgId,
              organization_name: cookieOrg.name,
            },
          },
        ),
      };
    }
  }



  if (!allowsSuspendedOrg && !isOperating(org.org_status)) {
    return { ok: false, response: suspendedOrg(user, requestId) };
  }

  if (user.is_platform_admin && !user.support && allowPlatformAdmin !== false) {
    if (allowPlatformAdmin === "leitura") return { ok: true, user, org };
    if (user.platform_admin_scope === "full") {
      // O alvo pode vir do path (`organizationId`), não do cookie:
      const byPlatformAuthority = ROLE_RANK[org.role] < ROLE_RANK.admin;
      if (byPlatformAuthority ? await isMfaOutstandingStrict() : await isMfaOutstanding()) {
        void audit({
          action: "authz.denied",
          actorUserId: user.id,
          organizationId: org.orgId,
          resourceType: resource ?? null,
          requestId,
          metadata: { reason: "mfa_required", via: "platform_admin" },
        });
        return { ok: false, response: fail("mfa_required", t(MFA_MESSAGE), 403, { requestId }) };
      }
      return { ok: true, user, org };
    }
    // `support_readonly` com `true`: sem atalho — segue para o rank do tenant.
  }

  // Role efetivo do banco (não do snapshot do cookie/membership em memória).
  const supabase = await createClient();


  const mfaPending = isMfaOutstanding().then(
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
    const mfa = await mfaPending;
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
    return { ok: false, response: fail("mfa_required", t(MFA_MESSAGE), 403, { requestId }) };
  }

  if (rank < ROLE_RANK[min]) {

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
