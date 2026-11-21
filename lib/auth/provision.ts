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

/** Normaliza o nome da empresa para um slug candidato (citext unique no DB). */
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

/**
 * De onde veio o provisionamento. A organização nasce igual nos dois casos — o
 * que muda é a linha de auditoria, e ela precisa distinguir "primeiro acesso …
 */
type ProvisionOptions = {
  source?: "signup" | "recovery";
  /**
   * De onde a pessoa está chegando — idioma da tela, fuso do navegador e o
   * `Accept-Language`.
   */
  pistas?: PistasDoCadastro;
};

/** De qual organização esta pessoa é, se é de alguma — ou `null`. */
export async function vinculoAtivo(userId: string): Promise<string | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .limit(1)
    .maybeSingle();

  // Erro NÃO vira `null`, pela mesma razão escrita em `vinculoVivo`, ~300 linhas
  // abaixo:
  if (error) {
    throw new Error(`provisioning: reading the active membership failed: ${error.message}`);
  }

  return data?.organization_id ?? null;
}

/** Provisiona o tenant de um usuário recém-confirmado via signup self-service: */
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
  // Só um recibo assinado do servidor pode reservar o UUID da primeira empresa.
  // Metadata editável sozinha conserva o provisionamento nativo sem auto-checkout.
  const planoDoCadastro = user.user_metadata?.cobranca_plan_id;
  // Leitura que falha não derruba o cadastro: a empresa nasce sem o UUID
  // reservado, e a pessoa continua o pagamento pelo caminho manual.
  const intencao = typeof planoDoCadastro === "string"
    ? await lerIntencaoDoCadastro(admin, user.id, planoDoCadastro).catch((e: unknown) => {
      logger.warn("signup_provisioning.intencao_indisponivel", { userId: user.id, erro: e instanceof Error ? e.message : "desconhecido" });
      return null;
    })
    : null;

  // Idioma, fuso e moeda de quem está chegando. Em `pt-BR` o perfil é só
  // `{ locale: "pt-BR" }`, o mesmo valor do default da coluna:
  const meta = user.user_metadata ?? {};
  const perfil = perfilDaEmpresaNova({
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

  // ponytail: check-then-insert tem janela de corrida se o mesmo link for
  // confirmado 2x em paralelo (pior caso: org duplicada órfã).
  let org: { id: string; slug: string } | null = null;
  let idReservado = intencao?.organization_id ?? null;
  for (let attempt = 0; attempt < 3 && !org; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await admin
      .from("organizations")
      .insert({
        ...(idReservado ? { id: idReservado } : {}),
        slug,
        display_name: orgName,
        legal_name: orgName,
        status: "active",
        created_by: user.id,
        ...perfil,
        ...(typeof user.user_metadata?.cobranca_plan_id === "string" ? { settings: { cobranca_signup_plan_id: user.user_metadata.cobranca_plan_id } } : {}),
      })
      .select("id, slug")
      .single();
    if (data) {
      org = data;
    } else if (error && error.code !== "23505") {
      throw new Error(`signup provisioning: org insert failed: ${error.message}`);
    } else if (idReservado) {
      // O 23505 pode ser do UUID reservado, não do slug: a mesma intenção já
      // criou esta empresa (vínculo que falhou depois, ou confirmação clicada …
      const reservada = await empresaDoIdReservado(admin, idReservado, user.id);
      if (reservada.tipo === "ja_vinculada") return { provisioned: false, organizationId: idReservado };
      if (reservada.tipo === "adotar") org = reservada.org;
      else if (reservada.tipo === "de_outro") idReservado = null;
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

  // #3696: vínculo novo não pode conviver com um snapshot em cache que diz
  // "sem organização" (a tela de cadastro já chamou `loadAuthUser` antes).
  invalidarUsuario(user.id);

  void audit({
    action:
      options.source === "recovery" ? "tenant.created_by_recovery" : "tenant.created_by_signup",
    actorUserId: user.id,
    organizationId: org.id,
    resourceType: "organization",
    resourceId: org.id,
    bypassedRls: true,
    metadata: { slug: org.slug, ...perfil },
  });

  return { provisioned: true, organizationId: org.id };
}

type EmpresaDoIdReservado =
  | { tipo: "livre" }
  | { tipo: "adotar"; org: { id: string; slug: string } }
  | { tipo: "ja_vinculada" }
  | { tipo: "de_outro" };

/**
 * Quem ocupa o UUID que a intenção assinada reservou. Só a empresa criada por
 * ESTA pessoa e sem ninguém mais vinculado é retomada;
 */
async function empresaDoIdReservado(
  admin: ReturnType<typeof createAdminClient>,
  id: string,
  userId: string,
): Promise<EmpresaDoIdReservado> {
  const { data: org, error } = await admin
    .from("organizations")
    .select("id, slug, created_by")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`signup provisioning: reading the reserved company failed: ${error.message}`);
  if (!org) return { tipo: "livre" };
  if (org.created_by !== userId) return { tipo: "de_outro" };

  const { data: vinculos, error: erroVinculos } = await admin
    .from("user_organizations")
    .select("user_id, revoked_at")
    .eq("organization_id", id);
  if (erroVinculos) {
    throw new Error(`signup provisioning: reading the reserved company's memberships failed: ${erroVinculos.message}`);
  }
  const lista = vinculos ?? [];
  if (lista.length === 0) return { tipo: "adotar", org: { id: org.id, slug: org.slug } };
  const [unico] = lista;
  if (lista.length === 1 && unico?.user_id === userId && unico.revoked_at === null) return { tipo: "ja_vinculada" };
  return { tipo: "de_outro" };
}

type ExternalProvisionInput = {
  /** Quem está provisionando (ex.: `clinicfx`). Entra no slug, no marcador e no escopo da chave. */
  integration: string;
  /** Id da empresa no sistema externo. É a chave de idempotência. */
  externalId: string;
  organizationName: string;
  ownerEmail: string;
  ownerName: string;
  /** O `X-Request-Id` da rota — é ele que liga esta linha de auditoria à resposta. */
  requestId?: string;
};

/** O marcador que prova que a organização nasceu DESTE provisionamento. */
type MarcadorDeProvisionamento = { integration: string; external_id: string };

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

/**
 * Lê o marcador de onde ele estiver gravado — `organizations.settings` ou o
 * `app_metadata` da conta do dono.
 */
function marcadorDe(fonte: unknown): MarcadorDeProvisionamento | null {
  const m = (fonte as { provisioning?: unknown } | null)?.provisioning as
    | Partial<MarcadorDeProvisionamento>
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
  const marcador: MarcadorDeProvisionamento = {
    integration: input.integration,
    external_id: input.externalId,
  };

  /**
   * Reencontra o provisionamento anterior — e SÓ conclui por replay sobre um
   * estado completo, completando o que faltar.
   */
  const reencontrarECompletar = async (): Promise<{
    organizationId: string;
    ownerId: string;
  } | null> => {
    // O erro do SELECT NÃO some: falha transitória do PostgREST lida como "não
    // existe" manda o fluxo para o INSERT e o operador recebe `org insert …
    const { data, error } = await admin
      .from("organizations")
      .select("id, created_by, settings")
      .eq("slug", slug)
      .maybeSingle();
    if (error) {
      throw new Error(`provisioning: looking up the organization failed: ${error.message}`);
    }
    if (!data) return null;
    const achado = marcadorDe(data.settings);
    if (achado?.integration !== marcador.integration || achado.external_id !== marcador.external_id) {
      throw new ProvisionConflictError();
    }
    const ownerId = data.created_by ?? (await findAdminMember(admin, data.id));
    if (!ownerId) {
      throw new Error(`provisioning: replay with no admin found for org ${data.id}`);
    }
    await garantirAdminDaOrganizacao(admin, {
      organizationId: data.id,
      ownerId,
      slug,
      marcador,
      requestId: input.requestId,
    });
    return { organizationId: data.id, ownerId };
  };

  const existente = await reencontrarECompletar();
  if (existente) return { ...existente, replay: true };

  const ownerId = await ensureExternalOwnerUser(admin, email, input.ownerName, marcador);

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({
      slug,
      display_name: input.organizationName,
      legal_name: input.organizationName,
      status: "active",
      created_by: ownerId,
      settings: { provisioning: marcador },
    })
    .select("id")
    .single();

  if (orgError) {
    if (orgError.code === "23505") {
      const corrida = await reencontrarECompletar();
      if (corrida) return { ...corrida, replay: true };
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

  // #3696: idem — o dono pode ter sessão aberta enquanto o provisionamento de
  // fora o vincula à empresa recém-criada.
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

/**
 * "Este vínculo está VIVO?" — a ÚNICA régua da pergunta, com ou sem
 * organização escolhida.
 */
async function vinculoVivo(
  admin: ReturnType<typeof createAdminClient>,
  filtro: { userId: string; organizationId?: string },
): Promise<{ organizationId: string; role: string } | null> {
  let consulta = admin
    .from("user_organizations")
    .select("organization_id, role")
    .eq("user_id", filtro.userId)
    .is("revoked_at", null);
  if (filtro.organizationId) {
    consulta = consulta.eq("organization_id", filtro.organizationId);
  }
  const { data, error } = await consulta.limit(1).maybeSingle();
  if (error) {
    throw new Error(`provisioning: looking up the owner's membership failed: ${error.message}`);
  }
  return data ? { organizationId: data.organization_id, role: data.role } : null;
}

/** Completa o vínculo de admin que uma tentativa anterior não chegou a gravar. */
async function garantirAdminDaOrganizacao(
  admin: ReturnType<typeof createAdminClient>,
  p: {
    organizationId: string;
    ownerId: string;
    slug: string;
    marcador: MarcadorDeProvisionamento;
    requestId?: string;
  },
): Promise<void> {
  const vivo = await vinculoVivo(admin, {
    userId: p.ownerId,
    organizationId: p.organizationId,
  });
  if (vivo?.role === "admin") return;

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

  // #3696: o conserto do vínculo também é escrita de permissão.
  invalidarUsuario(p.ownerId);

  // O conserto DEIXA RASTRO. Sem esta linha, a organização que nasceu de uma
  // tentativa partida não tem registro nenhum do que a completou:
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

/** O admin mais antigo da organização — e admin MESMO. */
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

/**
 * O e-mail já tem conta nesta instalação — decisão do dono (doc 40, item 8,
 * 19/09): recusar, e não reaproveitar.
 */
export class EmailJaTemContaError extends Error {
  constructor() {
    super("provisioning_email_ja_tem_conta");
  }
}

/**
 * Cria a pessoa dona — ou REAPROVEITA a conta que uma tentativa anterior DESTE
 * mesmo provisionamento deixou para trás.
 */
async function ensureExternalOwnerUser(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
  fullName: string,
  marcador: MarcadorDeProvisionamento,
): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: randomBytes(24).toString("base64url"),
    email_confirm: true,
    user_metadata: { full_name: fullName },
    app_metadata: { provisioning: marcador },
  });
  if (data?.user) return data.user.id;
  // `email_exists` é o código do GoTrue atual; versões anteriores só diziam
  // 422 com "already been registered" na mensagem.
  const jaExiste =
    error?.code === "email_exists" ||
    (error?.status === 422 && /already (been )?registered/i.test(error.message));
  if (jaExiste) {
    const orfa = await donoOrfaoDesteProvisionamento(admin, email, marcador);
    if (orfa) return orfa;
    throw new EmailJaTemContaError();
  }
  throw new Error(`provisioning: creating the owner failed: ${error?.message ?? "no user"}`);
}

/** Contas por página na varredura do diretório. O servidor pode reduzir. */
const CONTAS_POR_PAGINA = 200;
/**
 * Teto de páginas. Sem achar a conta dentro dele, a recusa do item 8 vale (é o
 * comportamento de antes deste conserto) — nunca o reaproveitamento.
 */
const PAGINAS_DO_DIRETORIO = 50;

/** A conta que ESTE provisionamento deixou órfã, ou `null` quando não há uma. */
async function donoOrfaoDesteProvisionamento(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
  marcador: MarcadorDeProvisionamento,
): Promise<string | null> {
  let conta: { id: string; app_metadata: unknown } | null = null;

  for (let pagina = 1; pagina <= PAGINAS_DO_DIRETORIO && !conta; pagina++) {
    const { data, error } = await admin.auth.admin.listUsers({
      page: pagina,
      perPage: CONTAS_POR_PAGINA,
    });
    if (error) {
      throw new Error(`provisioning: looking up the owner's account failed: ${error.message}`);
    }
    if (data.users.length === 0) break;
    const achada = data.users.find((u) => u.email?.toLowerCase() === email);
    if (achada) conta = { id: achada.id, app_metadata: achada.app_metadata };
  }

  if (!conta) return null;

  const dela = marcadorDe(conta.app_metadata);
  if (dela?.integration !== marcador.integration || dela.external_id !== marcador.external_id) {
    return null;
  }

  // MESMA régua que o replay usa para decidir se está completo (`vinculoVivo`):
  // a pergunta "este vínculo está vivo?" tem um dono só no arquivo.
  const vinculo = await vinculoVivo(admin, { userId: conta.id });
  return vinculo ? null : conta.id;
}
