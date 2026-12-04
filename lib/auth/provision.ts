import { createHash, randomBytes } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { lerIntencaoDoCadastro } from "@/lib/cobranca/contratacao";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { logger } from "@/lib/logger";
import {
  CHAVE_FUSO_DO_CADASTRO,
  CHAVE_IDIOMA_DO_CADASTRO,
  perfilDaEmpresaNova,
  type PistasDoCadastro,
} from "@/lib/auth/perfil-da-empresa-nova";


export function slugify(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug || "org";
}

type ProvisionUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
};


type ProvisionOptions = {
  source?: "signup" | "recovery";

  pistas?: PistasDoCadastro;
};


export async function vinculoAtivo(userId: string): Promise<string | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .limit(1)
    .maybeSingle();



  if (error) {
    throw new Error(`provisioning: reading the active membership failed: ${error.message}`);
  }

  return data?.organization_id ?? null;
}


export async function ensureTenantForUser(
  user: ProvisionUser,
  options: ProvisionOptions = {},
): Promise<{ provisioned: boolean; organizationId?: string }> {
  const admin = createAdminClient();

  const organizationId = await vinculoAtivo(user.id);
  if (organizationId) return { provisioned: false, organizationId };

  const orgName =
    (user.user_metadata?.org_name as string | undefined)?.trim() ||
    user.email?.split("@")[0] ||
    "Minha empresa";
  const base = slugify(orgName);


  const signupPlan = user.user_metadata?.cobranca_plan_id;


  const intent = typeof signupPlan === "string"
    ? await lerIntencaoDoCadastro(admin, user.id, signupPlan).catch((e: unknown) => {
      logger.warn("signup_provisioning.intencao_indisponivel", { userId: user.id, erro: e instanceof Error ? e.message : "desconhecido" });
      return null;
    })
    : null;



  const meta = user.user_metadata ?? {};
  const profile = perfilDaEmpresaNova({
    idioma:
      (typeof meta[CHAVE_IDIOMA_DO_CADASTRO] === "string" ? (meta[CHAVE_IDIOMA_DO_CADASTRO] as string) : null) ??
      options.pistas?.idioma ??
      null,
    fuso:
      (typeof meta[CHAVE_FUSO_DO_CADASTRO] === "string" ? (meta[CHAVE_FUSO_DO_CADASTRO] as string) : null) ??
      options.pistas?.fuso ??
      null,
    acceptLanguage: options.pistas?.acceptLanguage ?? null,
  });



  let org: { id: string; slug: string } | null = null;
  let reservedId = intent?.organization_id ?? null;
  for (let attempt = 0; attempt < 3 && !org; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await admin
      .from("organizations")
      .insert({
        ...(reservedId ? { id: reservedId } : {}),
        slug,
        display_name: orgName,
        legal_name: orgName,
        status: "active",
        created_by: user.id,
        ...profile,
        ...(typeof user.user_metadata?.cobranca_plan_id === "string" ? { settings: { cobranca_signup_plan_id: user.user_metadata.cobranca_plan_id } } : {}),
      })
      .select("id, slug")
      .single();
    if (data) {
      org = data;
    } else if (error && error.code !== "23505") {
      throw new Error(`signup provisioning: org insert failed: ${error.message}`);
    } else if (reservedId) {


      const reserved = await reservedIdCompany(admin, reservedId, user.id);
      if (reserved.tipo === "ja_vinculada") return { provisioned: false, organizationId: reservedId };
      if (reserved.tipo === "adotar") org = reserved.org;
      else if (reserved.tipo === "de_outro") reservedId = null;
      // "livre": a colisão foi do slug; a próxima tentativa troca o slug e mantém o id.
    }
  }
  if (!org) throw new Error("signup provisioning: slug exhausted after 3 attempts");

  const { error: memberError } = await admin.from("user_organizations").insert({
    user_id: user.id,
    organization_id: org.id,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  if (memberError && memberError.code !== "23505") {
    throw new Error(`signup provisioning: membership insert failed: ${memberError.message}`);
  }



  invalidarUsuario(user.id);

  void audit({
    action:
      options.source === "recovery" ? "tenant.created_by_recovery" : "tenant.created_by_signup",
    actorUserId: user.id,
    organizationId: org.id,
    resourceType: "organization",
    resourceId: org.id,
    bypassedRls: true,
    metadata: { slug: org.slug, ...profile },
  });

  return { provisioned: true, organizationId: org.id };
}

type ReservedIdCompany =
  | { tipo: "livre" }
  | { tipo: "adotar"; org: { id: string; slug: string } }
  | { tipo: "ja_vinculada" }
  | { tipo: "de_outro" };


async function reservedIdCompany(
  admin: ReturnType<typeof createAdminClient>,
  id: string,
  userId: string,
): Promise<ReservedIdCompany> {
  const { data: org, error } = await admin
    .from("organizations")
    .select("id, slug, created_by")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`signup provisioning: reading the reserved company failed: ${error.message}`);
  if (!org) return { tipo: "livre" };
  if (org.created_by !== userId) return { tipo: "de_outro" };

  const { data: memberships, error: membershipsError } = await admin
    .from("user_organizations")
    .select("user_id, revoked_at")
    .eq("organization_id", id);
  if (membershipsError) {
    throw new Error(`signup provisioning: reading the reserved company's memberships failed: ${membershipsError.message}`);
  }
  const list = memberships ?? [];
  if (list.length === 0) return { tipo: "adotar", org: { id: org.id, slug: org.slug } };
  const [unique] = list;
  if (list.length === 1 && unique?.user_id === userId && unique.revoked_at === null) return { tipo: "ja_vinculada" };
  return { tipo: "de_outro" };
}

type ExternalProvisionInput = {

  integration: string;

  externalId: string;
  organizationName: string;
  ownerEmail: string;
  ownerName: string;

  requestId?: string;
};


type ProvisioningMarker = { integration: string; external_id: string };

export class ProvisionConflictError extends Error {
  constructor() {
    super("provisioning_slug_conflict");
  }
}

/**
 * Slug determinístico por (integração, id externo). O id externo entra por
 * HASH e não por `slugify`:
 */
export function slugDoProvisionamento(integration: string, externalId: string): string {
  const hash = createHash("sha256").update(externalId).digest("hex").slice(0, 16);
  return `${integration}-${hash}`;
}


function markerFrom(source: unknown): ProvisioningMarker | null {
  const m = (source as { provisioning?: unknown } | null)?.provisioning as
    | Partial<ProvisioningMarker>
    | undefined;
  return typeof m?.integration === "string" && typeof m?.external_id === "string"
    ? { integration: m.integration, external_id: m.external_id }
    : null;
}

/**
 * Provisiona uma organização a partir de um sistema externo, via
 * `POST /api/v1/tenants/provision` — rota que só existe quando o DONO DA …
 */
export async function provisionExternalTenant(
  input: ExternalProvisionInput,
): Promise<{ organizationId: string; ownerId: string; replay: boolean }> {
  const admin = createAdminClient();
  const slug = slugDoProvisionamento(input.integration, input.externalId);
  const email = input.ownerEmail.trim().toLowerCase();
  const marker: ProvisioningMarker = {
    integration: input.integration,
    external_id: input.externalId,
  };


  const rediscoverAndComplete = async (): Promise<{
    organizationId: string;
    ownerId: string;
  } | null> => {


    const { data, error } = await admin
      .from("organizations")
      .select("id, created_by, settings")
      .eq("slug", slug)
      .maybeSingle();
    if (error) {
      throw new Error(`provisioning: looking up the organization failed: ${error.message}`);
    }
    if (!data) return null;
    const finding = markerFrom(data.settings);
    if (finding?.integration !== marker.integration || finding.external_id !== marker.external_id) {
      throw new ProvisionConflictError();
    }
    const ownerId = data.created_by ?? (await findAdminMember(admin, data.id));
    if (!ownerId) {
      throw new Error(`provisioning: replay with no admin found for org ${data.id}`);
    }
    await ensureOrganizationAdmin(admin, {
      organizationId: data.id,
      ownerId,
      slug,
      marcador: marker,
      requestId: input.requestId,
    });
    return { organizationId: data.id, ownerId };
  };

  const existing = await rediscoverAndComplete();
  if (existing) return { ...existing, replay: true };

  const ownerId = await ensureExternalOwnerUser(admin, email, input.ownerName, marker);

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({
      slug,
      display_name: input.organizationName,
      legal_name: input.organizationName,
      status: "active",
      created_by: ownerId,
      settings: { provisioning: marker },
    })
    .select("id")
    .single();

  if (orgError) {
    if (orgError.code === "23505") {
      const race = await rediscoverAndComplete();
      if (race) return { ...race, replay: true };
    }
    throw new Error(`provisioning: org insert failed: ${orgError.message}`);
  }

  const { error: memberError } = await admin.from("user_organizations").insert({
    user_id: ownerId,
    organization_id: org.id,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  if (memberError && memberError.code !== "23505") {
    throw new Error(`provisioning: membership insert failed: ${memberError.message}`);
  }



  invalidarUsuario(ownerId);

  // Ator NULO: quem criou foi um sistema de fora, com o segredo da instalação
  // (decisão do dono, doc 40, 19/09).
  void audit({
    action: "tenant.created_by_provisioning",
    actorUserId: null,
    organizationId: org.id,
    resourceType: "organization",
    resourceId: org.id,
    requestId: input.requestId,
    bypassedRls: true,
    metadata: {
      slug,
      integration: input.integration,
      external_id: input.externalId,
      owner_user_id: ownerId,
    },
  });

  return { organizationId: org.id, ownerId, replay: false };
}


async function liveMembership(
  admin: ReturnType<typeof createAdminClient>,
  filter: { userId: string; organizationId?: string },
): Promise<{ organizationId: string; role: string } | null> {
  let query = admin
    .from("user_organizations")
    .select("organization_id, role")
    .eq("user_id", filter.userId)
    .is("revoked_at", null);
  if (filter.organizationId) {
    query = query.eq("organization_id", filter.organizationId);
  }
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) {
    throw new Error(`provisioning: looking up the owner's membership failed: ${error.message}`);
  }
  return data ? { organizationId: data.organization_id, role: data.role } : null;
}


async function ensureOrganizationAdmin(
  admin: ReturnType<typeof createAdminClient>,
  p: {
    organizationId: string;
    ownerId: string;
    slug: string;
    marcador: ProvisioningMarker;
    requestId?: string;
  },
): Promise<void> {
  const alive = await liveMembership(admin, {
    userId: p.ownerId,
    organizationId: p.organizationId,
  });
  if (alive?.role === "admin") return;

  const { error } = await admin.from("user_organizations").insert({
    user_id: p.ownerId,
    organization_id: p.organizationId,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  if (error && error.code !== "23505") {
    throw new Error(`provisioning: completing the owner's membership failed: ${error.message}`);
  }
  // Sobrou só `23505`: já havia linha (revogada, rebaixada, ou corrida com
  // outra chamada). Nada mudou — e o que não teve efeito não audita.
  if (error) return;


  invalidarUsuario(p.ownerId);



  void audit({
    action: "tenant.provisioning_completed",
    actorUserId: null,
    organizationId: p.organizationId,
    resourceType: "organization",
    resourceId: p.organizationId,
    requestId: p.requestId,
    bypassedRls: true,
    metadata: {
      slug: p.slug,
      integration: p.marcador.integration,
      external_id: p.marcador.external_id,
      owner_user_id: p.ownerId,
      completou: "user_organizations",
    },
  });
}


async function findAdminMember(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("role", "admin")
    .is("revoked_at", null)
    .order("accepted_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`provisioning: looking up the organization's admin failed: ${error.message}`);
  }
  return data?.user_id ?? null;
}


export class EmailJaTemContaError extends Error {
  constructor() {
    super("provisioning_email_ja_tem_conta");
  }
}


async function ensureExternalOwnerUser(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
  fullName: string,
  marker: ProvisioningMarker,
): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: randomBytes(24).toString("base64url"),
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { provisioning: marker },
  });
  if (data?.user) return data.user.id;


  const alreadyExists =
    error?.code === "email_exists" ||
    (error?.status === 422 && /already (been )?registered/i.test(error.message));
  if (alreadyExists) {
    const orphan = await thisProvisioningOrphanOwner(admin, email, marker);
    if (orphan) return orphan;
    throw new EmailJaTemContaError();
  }
  throw new Error(`provisioning: creating the owner failed: ${error?.message ?? "no user"}`);
}


const ACCOUNTS_PER_PAGE = 200;
/**
 * Teto de páginas. Sem achar a conta dentro dele, a recusa do item 8 vale (é o
 * comportamento de antes deste conserto) — nunca o reaproveitamento.
 */
const DIRECTORY_PAGES = 50;


async function thisProvisioningOrphanOwner(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
  marker: ProvisioningMarker,
): Promise<string | null> {
  let account: { id: string; app_metadata: unknown } | null = null;

  for (let page = 1; page <= DIRECTORY_PAGES && !account; page++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page: page,
      perPage: ACCOUNTS_PER_PAGE,
    });
    if (error) {
      throw new Error(`provisioning: looking up the owner's account failed: ${error.message}`);
    }
    if (data.users.length === 0) break;
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) account = { id: found.id, app_metadata: found.app_metadata };
  }

  if (!account) return null;

  const fromIt = markerFrom(account.app_metadata);
  if (fromIt?.integration !== marker.integration || fromIt.external_id !== marker.external_id) {
    return null;
  }



  const membership = await liveMembership(admin, { userId: account.id });
  return membership ? null : account.id;
}
