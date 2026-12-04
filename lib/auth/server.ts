import { cache } from "react";
import { combinarInterfaces } from "@/lib/navigation/interface";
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
  comCacheCurto,
  etiquetaDeOrg,
  etiquetaDeSessao,
  etiquetaDeUsuario,
  sessaoDosCookies,
  type SessaoDosCookies,
} from "@/lib/auth/cache-curto";
import { cookies, headers } from "next/headers";
import { agindoPeloPoderDePlataforma } from "@/lib/auth/poder-de-plataforma";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/auth/safe-next";
import { senhaProvisoriaPendente } from "@/lib/auth/senha-provisoria";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  empresaExigeMfa,
  avaliaPoliticaDeMfa,
  politicaDaEmpresa,
  type ExigenciaDeMfa,
  type PapelMinimoDeMfa,
} from "@/lib/auth/politica-mfa";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { STATUS_OPERANTE, ehOperante } from "@/lib/organizacao/operante";
import type { AuthUser, Role, UserOrgMembership, ActiveOrg } from "./types";

const ACTIVE_ORG_COOKIE = "active_org";

interface RawMembershipRow {
  interface_settings?: unknown;
  organization_id: string;
  role: string;

  senha_provisoria?: boolean | null;
  /** Só para ORDENAR — a lista decide qual organização fica ativa sem cookie. */
  accepted_at?: string | null;
  organizations: OrgJoin | OrgJoin[] | null;
  /**
   * As portas da EMPRESA, por embed PRÓPRIO (`organizations.interface_settings`,
   * migration 0367). Ficam fora de `organizations(display_name, locale)` de
   * propósito: aquele embed é o que a membership SEMPRE trouxe — nome e IDIOMA da
   * empresa, lidos em toda navegação — e um jsonb novo ali faria a escolha de menu
   * mexer no caminho de quem só precisa saber em que língua desenhar a tela.
   */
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

/**
 * Qual organização está ativa, dado o cookie.
 *
 * Extraída porque DUAS coisas precisam da mesma resposta e não podem divergir:
 * `resolveActiveOrg`, que decide o escopo dos dados, e a resolução do idioma
 * dentro de `loadAuthUser`. Se cada uma escolhesse por conta, dava para ver os
 * dados de uma empresa com a interface no idioma de outra.
 *
 * ⚠️ O `memberships[0]` do fim só é uma ESCOLHA porque quem monta `memberships`
 * ordena a consulta (`accepted_at`, depois `organization_id`). Sem aquele
 * `ORDER BY`, isto aqui é um sorteio — e desde que o idioma passou a vir junto
 * da organização ativa, o sorteio decide TAMBÉM em que língua o sistema abre.
 * As duas coisas andam juntas: não tire a ordenação de lá sem resolver isto.
 */
function chooseActiveMember(
  memberships: UserOrgMembership[],
  cookieOrg: string | undefined,
): UserOrgMembership | null {
  if (memberships.length === 0) return null;
  if (cookieOrg) {
    // Com cookie, MANTÉM mesmo a suspensa: é por ela que a pessoa chega ao hub
    // `/account-suspended` para pagar, pedir LGPD ou trocar de empresa.
    const finding = memberships.find((o) => o.organization_id === cookieOrg);
    if (finding) return finding;
  }
  // Sem cookie, a primeira OPERANTE na mesma ordem (`accepted_at`,
  // `organization_id`); a primeira de todas só quando nenhuma opera.
  return memberships.find((o) => ehOperante(o.org_status)) ?? memberships[0] ?? null;
}

/**
 * Loads the AuthUser for the current request. Returns null if unauthenticated.
 * Use only in Server Components / Route Handlers / Server Actions.
 *
 * Uses the user-scoped server client (cookie session). RLS policies allow:
 * - user_organizations: user_id = auth.uid() (user_orgs_select)
 * - organizations: id IN fn_user_org_ids()  (orgs_select)
 * - platform_admins: only platform admins read (so non-admins get null — correct)
 */

export function ehSessaoAusente(error: { name?: string } | null | undefined): boolean {
  return error?.name === "AuthSessionMissingError";
}


async function requestCookieSession(): Promise<SessaoDosCookies | null> {
  try {
    return sessaoDosCookies((await cookies()).getAll());
  } catch {



    return null;
  }
}

const requestSession = cache(async () => {
  const supabase = await createClient();
  const session = await requestCookieSession();
  /**
   * CACHE ENTRE REQUISIÇÕES DO `getUser()` — é a maior linha do log do
   * Supabase na issue #3696 (18,6 mil `/auth/v1/user` em ~17 h), porque toda
   * navegação valida o mesmo token de novo.
   *
   * Duas travas, ambas de segurança:
   *  - a chave é o HASH dos cookies de sessão: token rotacionado, chave nova.
   *    Sem cookie, não há chave e a requisição segue o caminho direto;
   *  - o `exp` do JWT é o teto (`ate`), com margem. Servir um usuário em cache
   *    para um token vencido faria as consultas RLS seguintes levarem 401 — o
   *    cache devolveria "autenticado" com credencial morta. Sem `exp` legível,
   *    NÃO se cacheia (fail-open para o caminho de hoje).
   *
   * Só o SUCESSO é guardado: `error` é incidente, não estado — e `user: null`
   * com erro é justamente o caso que não pode virar resposta reaproveitada.
   */
  const response =
    session && session.expiraEm !== null
      ? await comCacheCurto({
          chave: `sessao:${session.chave}`,
          etiquetas: [etiquetaDeSessao(session.chave)],
          // A identidade também derruba a sessão: `invalidarUsuario` (sair de
          // todos os aparelhos, MFA novo, revogação) alcança as OUTRAS sessões
          // da pessoa, cujo cookie esta requisição não conhece.
          etiquetasDoValor: (r) => (r.data?.user ? [etiquetaDeUsuario(r.data.user.id)] : []),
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

/**
 * As duas consultas de permissão mais a normalização das memberships — o
 * corpo que `loadAuthUser` sempre teve, extraído para caber inteiro atrás do
 * cache curto.
 *
 * A lista de memberships decide QUAL ORGANIZAÇÃO FICA ATIVA para quem não tem
 * o cookie `active_org` — `resolveActiveOrg` pega `organizations[0]` —, e por
 * isso a ordenação não é enfeite: ver o comentário do `order` abaixo.
 */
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







          "organization_id, role, interface_settings, senha_provisoria, accepted_at, organizations!user_organizations_organization_id_fkey(display_name, locale, timezone, currency, country, status, suspended_kind), interface_da_empresa:organizations!user_organizations_organization_id_fkey(interface_settings)",
        )
        .eq("user_id", userId)
        .is("revoked_at", null)
        .order("accepted_at", { ascending: true, nullsFirst: true })
        .order("organization_id", { ascending: true }),
    ]);

  /**
   * FALHA ALTO, não baixo.
   *
   * Antes, o erro destas duas queries era descartado e `rawMemberships` nulo virava
   * `[]` — ou seja, "usuário sem organização". O resultado é que uma instabilidade do
   * banco chega ao operador como **"você não pertence a nenhuma organização"**: as
   * telas de admin somem, as rotas devolvem 403, e nada indica que a causa é
   * infraestrutura.
   *
   * Medido em 2026-07-30: com o PostgREST devolvendo `name resolution failed` depois
   * de um restart do Docker, TODOS os cards de admin sumiram do hub de configurações.
   * Custou seis diagnósticos errados — build velho, processo velho, cache, filtro de
   * papel — antes de alguém olhar a causa real.
   *
   * Degradar permissão em silêncio é o pior desfecho possível num caminho de auth:
   * parece uma decisão de autorização e é um defeito de infra. Melhor estourar e
   * mostrar erro do que renderizar uma UI mentirosa.
   *
   * ⚠️ E é por isso que este `throw` fica DENTRO do cache curto e não fora dele: o
   * `comCacheCurto` não guarda o que estourou. Um erro cacheado por 30 s viraria 30 s
   * de "todas as telas de admin sumiram" — o mesmo incidente, agora com prazo de
   * validade.
   */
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



      interface_settings: combinarInterfaces(company?.interface_settings, row.interface_settings),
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
    comCacheCurto({
      chave: `permissoes:${userId}`,
      etiquetas: [etiquetaDeUsuario(userId)],



      etiquetasDoValor: (p) => p.memberships.map((m) => etiquetaDeOrg(m.organization_id)),
      guardar: (p) => p.paRow === null,
      carregar: () => readPermissions(supabase, userId),
    }),
);


const sessionSupport = cache(
  async (
    userId: string,
    session: SessaoDosCookies | null,
    supabase: Awaited<ReturnType<typeof createClient>>,
  ): Promise<SupportContext | null> => {


    if (!session) return readSupportContext(supabase);
    return comCacheCurto({
      chave: `suporte:${userId}:${session.chave}`,
      etiquetas: [etiquetaDeUsuario(userId), etiquetaDeSessao(session.chave)],


      guardar: (context) => context === null,
      carregar: () => readSupportContext(supabase),
    });
  },
);


async function managedAgencies(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("agencia_configuracoes")
    .select("organization_id")
    .eq("habilitada", true);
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




















  if (error && !ehSessaoAusente(error)) {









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







  const language = normalizarIdioma(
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


export const metadadosDaSessao = cache(async (): Promise<Record<string, unknown>> => {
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


export const orgAtivaSemPortao = cache(async (authUser: AuthUser): Promise<ActiveOrg | null> => {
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


      org_status: STATUS_OPERANTE,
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
  const org = await orgAtivaSemPortao(authUser);



  if (org && senhaProvisoriaPendente(authUser)) redirect("/trocar-senha");
  if (org && !ehOperante(org.org_status)) redirect("/account-suspended");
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


export const exigenciaDeMfa = cache(
  async (
    role: Role | undefined,
    isPlatformAdmin: boolean,
    userId?: string,
    orgId?: string,
  ): Promise<ExigenciaDeMfa> => {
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
    let minimumRole: PapelMinimoDeMfa | null = null;
    let graceDays = 0;
    let changedIn: Date | null = null;
    let acceptedAt: string | null = null;
    if (orgId && companyRow) {
      const { data } = companyRow;
      companyRequires = empresaExigeMfa(data?.settings);
      const cfg = politicaDaEmpresa(data?.settings);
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

    return avaliaPoliticaDeMfa({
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
  ): Promise<boolean> => (await exigenciaDeMfa(role, isPlatformAdmin, userId, orgId)).bloqueia,
);


export async function sessionAal(): Promise<"aal1" | "aal2" | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();


  const level: string | null | undefined = data?.currentLevel;
  return level === "aal1" || level === "aal2" ? level : null;
}


export async function mfaEmDivida(): Promise<boolean> {






  if (!(await isMfaEnrolled())) return false;
  if ((await sessionAal()) === "aal2") return false;
  if (await agindoPeloPoderDePlataforma()) return true;




  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_session_mfa_proven");
  if (error) throw error;
  return data !== true;
}


export async function mfaEmDividaEstrita(): Promise<boolean> {
  if (!(await isMfaEnrolled())) return false;
  return (await sessionAal()) !== "aal2";
}


export async function exigirProvaDeMfa(rule: () => Promise<boolean> = mfaEmDivida): Promise<void> {
  if (!(await rule())) return;


  const path = safeNext((await headers()).get("x-pathname"), "/app");
  redirect(`/login/mfa?next=${encodeURIComponent(path)}`);
}