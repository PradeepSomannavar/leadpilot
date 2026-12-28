import { cache } from "react";
import { combineInterfaces } from "@/lib/navigation/interface";
/**
 * Server-side auth helpers — load AuthUser, resolve active org, gate routes.
 *
 * Uses the service-role admin client to read tenant-scoped tables
 * (`user_organizations`, `platform_admins`, `organizations`) — RLS bypass is
 * intentional here because we resolve the user from the validated JWT first
 * and then filter by `user_id` (a trusted source).
 */
import type { SupportContext } from "@/lib/impersonate/support";
import { readSupportContext } from "@/lib/impersonate/support";
import {
  withShortCache,
  organizationTag,
  sessionTag,
  userTag,
  cookieSession,
  type SessionFromCookies,
} from "@/lib/auth/short-lived-cache";
import { cookies, headers } from "next/headers";
import { isActingWithPlatformAuthority } from "@/lib/auth/platform-power";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/auth/safe-next";
import { hasPendingTemporaryPassword } from "@/lib/auth/temporary-password";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  companyRequiresMfa,
  evaluateMfaPolicy,
  companyPolicy,
  type MfaRequirement,
  type MinimumMfaRole,
} from "@/lib/auth/mfa-policy";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { OPERATING_STATUS, isOperating } from "@/lib/organization/operante";
import type { AuthUser, Role, UserOrgMembership, ActiveOrg } from "./types";

const ACTIVE_ORG_COOKIE = "active_org";

interface RawMembershipRow {
  interface_settings?: unknown;
  organization_id: string;
  role: string;

  senha_provisoria?: boolean | null;
  accepted_at?: string | null;
  organizations: OrgJoin | OrgJoin[] | null;
  interface_da_empresa: CompanyOrgJoin | CompanyOrgJoin[] | null;
}

interface OrgJoin {
  display_name: string;
  locale: string | null;
  timezone: string | null;
  currency: string | null;
  country: string | null;
  status?: string;
  suspended_kind?: string | null;
}


interface CompanyOrgJoin {
  interface_settings?: unknown;
}


async function localeDaOrgAtiva(memberships: UserOrgMembership[]): Promise<string | null> {
  if (memberships.length === 0) return null;
  const store = await cookies();
  return chooseActiveMember(memberships, store.get(ACTIVE_ORG_COOKIE)?.value)?.locale ?? null;
}

function chooseActiveMember(
  memberships: UserOrgMembership[],
  cookieOrg: string | undefined,
): UserOrgMembership | null {
  if (memberships.length === 0) return null;
  if (cookieOrg) {
    const finding = memberships.find((o) => o.organization_id === cookieOrg);
    if (finding) return finding;
  }
  return memberships.find((o) => isOperating(o.org_status)) ?? memberships[0] ?? null;
}


export function isMissingSession(error: { name?: string } | null | undefined): boolean {
  return error?.name === "AuthSessionMissingError";
}


async function requestCookieSession(): Promise<SessionFromCookies | null> {
  try {
    return cookieSession((await cookies()).getAll());
  } catch {



    return null;
  }
}

const requestSession = cache(async () => {
  const supabase = await createClient();
  const session = await requestCookieSession();
  const response =
    session && session.expiraEm !== null
      ? await withShortCache({
          chave: `sessao:${session.chave}`,
          etiquetas: [sessionTag(session.chave)],
          etiquetasDoValor: (r) => (r.data?.user ? [userTag(r.data.user.id)] : []),
          ate: session.expiraEm,
          guardar: (r) => !r.error && !!r.data?.user,
          carregar: () => supabase.auth.getUser(),
        })
      : await supabase.auth.getUser();
  return { supabase, resposta: response, sessao: session };
});

interface ResolvedPermissions {
  paRow: { user_id: string; scope: string | null } | null;
  memberships: UserOrgMembership[];
}

async function readPermissions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<ResolvedPermissions> {


  const [
    { data: paRow, error: paError },
    { data: rawMemberships, error: membershipError },
  ] = await Promise.all([
      supabase
        .from("platform_admins")
        .select("user_id, scope, revoked_at")
        .eq("user_id", userId)
        .is("revoked_at", null)
        .maybeSingle(),
      supabase
        .from("user_organizations")
        .select(







          "organization_id, role, interface_settings, senha_provisoria:temporary_password, accepted_at, organizations!user_organizations_organization_id_fkey(display_name, locale, timezone, currency, country, status, suspended_kind), interface_da_empresa:organizations!user_organizations_organization_id_fkey(interface_settings)",
        )
        .eq("user_id", userId)
        .is("revoked_at", null)
        .order("accepted_at", { ascending: true, nullsFirst: true })
        .order("organization_id", { ascending: true }),
    ]);

  if (paError || membershipError) {
    const detail = (paError ?? membershipError)!;
    logger.error("[auth] não foi possível resolver permissões do usuário", {
      user_id: userId,
      onde: paError ? "platform_admins" : "user_organizations",
      code: detail.code,
      message: detail.message,
    });
    throw new Error(
      `auth_permissions_unavailable: ${detail.message} — permissions couldn't be resolved; the session was NOT downgraded by an authorization decision.`,
    );
  }

  const rows = (rawMemberships ?? []) as RawMembershipRow[];
  const memberships: UserOrgMembership[] = rows.map((row) => {
    const orgs = row.organizations;
    const org = Array.isArray(orgs) ? (orgs[0] ?? null) : orgs;
    const companies = row.interface_da_empresa;
    const company = Array.isArray(companies) ? (companies[0] ?? null) : companies;
    return {
      organization_id: row.organization_id,
      organization_name: org?.display_name ?? "—",
      role: row.role as Role,



      interface_settings: combineInterfaces(company?.interface_settings, row.interface_settings),
      locale: org?.locale ?? null,
      timezone: org?.timezone ?? null,
      currency: org?.currency ?? null,
      country: org?.country ?? null,
      org_status: org?.status ?? null,
      suspended_kind: org?.suspended_kind ?? null,



      senha_provisoria: row.senha_provisoria === true,
    };
  });

  return { paRow: (paRow ?? null) as ResolvedPermissions["paRow"], memberships };
}


const userPermissions = cache(
  async (
    userId: string,
    supabase: Awaited<ReturnType<typeof createClient>>,
  ): Promise<ResolvedPermissions> =>
    withShortCache({
      chave: `permissoes:${userId}`,
      etiquetas: [userTag(userId)],



      etiquetasDoValor: (p) => p.memberships.map((m) => organizationTag(m.organization_id)),
      guardar: (p) => p.paRow === null,
      carregar: () => readPermissions(supabase, userId),
    }),
);


const sessionSupport = cache(
  async (
    userId: string,
    session: SessionFromCookies | null,
    supabase: Awaited<ReturnType<typeof createClient>>,
  ): Promise<SupportContext | null> => {


    if (!session) return readSupportContext(supabase);
    return withShortCache({
      chave: `suporte:${userId}:${session.chave}`,
      etiquetas: [userTag(userId), sessionTag(session.chave)],


      guardar: (context) => context === null,
      carregar: () => readSupportContext(supabase),
    });
  },
);


async function managedAgencies(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("agency_settings")
    .select("organization_id")
    .eq("enabled", true);
  if (error) {
    logger.warn("[auth] agências da pessoa: leitura falhou — tratando como nenhuma", {
      code: error.code,
      message: error.message,
    });
    return [];
  }
  return (data ?? []).map((a) => a.organization_id);
}

export const loadAuthUser = cache(async (): Promise<AuthUser | null> => {
  const {
    supabase,
    resposta: {
      data: { user },
      error,
    },
    sessao: session,
  } = await requestSession();




















  if (error && !isMissingSession(error)) {









    logger.error("[auth] getUser falhou — tratando como não autenticado", {
      name: error.name,
      code: error.code ?? null,
      status: error.status ?? null,
      message: error.message,
    });
  }
  if (!user) return null;







  const [permissions, supportRead, agencyOrgIds] = await Promise.all([
    userPermissions(user.id, supabase),
    sessionSupport(user.id, session, supabase).then(
      (context) => ({ ok: true as const, contexto: context }),
      (errorLocal: unknown) => ({ ok: false as const, erro: errorLocal }),
    ),
    managedAgencies(supabase),
  ]);

  const { paRow, memberships } = permissions;
  if (!supportRead.ok) throw supportRead.erro;
  const support = supportRead.contexto;
  const fullName = (user.user_metadata?.full_name as string | undefined) ?? null;
  const avatarUrl = (user.user_metadata?.avatar_url as string | undefined) ?? null;
  const locale = (user.user_metadata?.locale as string | undefined) ?? null;







  const language = normalizeLanguage(
    locale ?? support?.locale ?? (await localeDaOrgAtiva(memberships)),
  );
  const timezone = (user.user_metadata?.timezone as string | undefined) ?? null;

  return {
    id: user.id,
    email: user.email ?? "",
    full_name: fullName,
    avatar_url: avatarUrl,
    is_platform_admin: !!paRow,
    platform_admin_scope: paRow?.scope ?? null,
    locale,
    idioma: language,
    timezone,
    agency_org_ids: agencyOrgIds,
    organizations: memberships,
    support,
  };
});


export const sessionMetadata = cache(async (): Promise<Record<string, unknown>> => {
  const {
    resposta: {
      data: { user },
    },
  } = await requestSession();
  const metadata = user?.user_metadata;
  return typeof metadata === "object" && metadata !== null
    ? (metadata as Record<string, unknown>)
    : {};
});


export const activeOrganizationWithoutGate = cache(async (authUser: AuthUser): Promise<ActiveOrg | null> => {
  if (authUser.support) {
    if (authUser.support.status !== "active") redirect("/support-ended");







    const { data: supportOrg } = await createAdminClient()
      .from("organizations")
      .select("timezone, currency, country")
      .eq("id", authUser.support.organization_id)
      .maybeSingle();
    return {
      orgId: authUser.support.organization_id,
      name: authUser.support.name,
      role: authUser.support.access_mode === "full" ? "admin" : "viewer",
      timezone: supportOrg?.timezone ?? null,
      currency: supportOrg?.currency ?? null,
      country: supportOrg?.country ?? null,


      org_status: OPERATING_STATUS,
      suspended_kind: null,
    };
  }
  const store = await cookies();
  const active = chooseActiveMember(authUser.organizations, store.get(ACTIVE_ORG_COOKIE)?.value);
  if (!active) return null;
  return {
    orgId: active.organization_id,
    name: active.organization_name,
    role: active.role,
    interface_settings: active.interface_settings,
    timezone: active.timezone ?? null,
    currency: active.currency ?? null,
    country: active.country ?? null,
    org_status: active.org_status ?? null,
    suspended_kind: active.suspended_kind ?? null,
  };
});


export const resolveActiveOrg = cache(async (authUser: AuthUser): Promise<ActiveOrg | null> => {
  const org = await activeOrganizationWithoutGate(authUser);



  if (org && hasPendingTemporaryPassword(authUser)) redirect("/change-password");
  if (org && !isOperating(org.org_status)) redirect("/account-suspended");
  return org;
});

/**
 * For Server Components / Server Actions in /app/(app)/* routes — guarantees
 * an authenticated user. Redirects to /login if not.
 */
export async function requireAuth(): Promise<AuthUser> {
  const user = await loadAuthUser();
  if (!user) redirect("/login");
  return user;
}


export const isMfaEnrolled = cache(async (): Promise<boolean> => {
  const {
    resposta: { data, error },
  } = await requestSession();
  if (error) throw error;
  return !!data.user?.factors?.some((f) => f.factor_type === "totp" && f.status === "verified");
});


export const mfaRequirement = cache(
  async (
    role: Role | undefined,
    isPlatformAdmin: boolean,
    userId?: string,
    orgId?: string,
  ): Promise<MfaRequirement> => {
    const admin = createAdminClient();




    const [platformRow, companyRow] = await Promise.all([
      isPlatformAdmin && userId
        ? admin
            .from("platform_admins")
            .select("mfa_required")
            .eq("user_id", userId)
            .is("revoked_at", null)
            .maybeSingle()
        : null,
      orgId ? admin.from("organizations").select("settings").eq("id", orgId).maybeSingle() : null,
    ]);

    let platformRequires: boolean | null = null;
    if (platformRow) {
      platformRequires = (platformRow.data?.mfa_required as boolean | undefined) ?? null;
    }

    let companyRequires = false;
    let minimumRole: MinimumMfaRole | null = null;
    let graceDays = 0;
    let changedIn: Date | null = null;
    let acceptedAt: string | null = null;
    if (orgId && companyRow) {
      const { data } = companyRow;
      companyRequires = companyRequiresMfa(data?.settings);
      const cfg = companyPolicy(data?.settings);
      minimumRole = cfg.papelMinimo;
      graceDays = cfg.diasDeCarencia;
      changedIn = cfg.mudouEm;

      if (userId && graceDays > 0) {
        const { data: membership } = await admin
          .from("user_organizations")
          .select("accepted_at")
          .eq("organization_id", orgId)
          .eq("user_id", userId)
          .maybeSingle();
        acceptedAt = (membership?.accepted_at as string | null | undefined) ?? null;
      }
    }

    return evaluateMfaPolicy({
      role,
      isPlatformAdmin,
      plataformaExige: platformRequires,
      empresaExige: companyRequires,
      papelMinimo: minimumRole,
      diasDeCarencia: graceDays,
      mudouEm: changedIn,
      aceitoEm: acceptedAt,
    });
  },
);


export const requiresMfa = cache(
  async (
    role: Role | undefined,
    isPlatformAdmin: boolean,
    userId?: string,
    orgId?: string,
  ): Promise<boolean> => (await mfaRequirement(role, isPlatformAdmin, userId, orgId)).bloqueia,
);


export async function sessionAal(): Promise<"aal1" | "aal2" | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();


  const level: string | null | undefined = data?.currentLevel;
  return level === "aal1" || level === "aal2" ? level : null;
}


export async function isMfaOutstanding(): Promise<boolean> {






  if (!(await isMfaEnrolled())) return false;
  if ((await sessionAal()) === "aal2") return false;
  if (await isActingWithPlatformAuthority()) return true;




  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_session_mfa_proven");
  if (error) throw error;
  return data !== true;
}


export async function isMfaOutstandingStrict(): Promise<boolean> {
  if (!(await isMfaEnrolled())) return false;
  return (await sessionAal()) !== "aal2";
}


export async function requireMfaProof(rule: () => Promise<boolean> = isMfaOutstanding): Promise<void> {
  if (!(await rule())) return;


  const path = safeNext((await headers()).get("x-pathname"), "/app");
  redirect(`/login/mfa?next=${encodeURIComponent(path)}`);
}