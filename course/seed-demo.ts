import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { type User, createClient } from "@supabase/supabase-js";
import pg from "pg";

import { requireLocalDatabase, requireLocalHttp, validateExtraOrganizations } from "./security";
import { screenshotCommit, captureLanguage } from "./settings";
import { SEED_FILE_OF_MODULE } from "./lesson";
import { demoText as demo } from "./spanish-demo";

const PASSWORD = process.env.CURSO_SENHA ?? "Curso!Demo2026";
let db: ReturnType<typeof createDatabase>;
function createDatabase() {
  const url = requireLocalHttp(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("defina SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
const MIN = 60_000;
const now = Date.now();
export const timeAgo = (minutes: number) => new Date(now - minutes * MIN).toISOString();
export function yesterdayAt(h: number, m: number) {
  const sp = new Date(now - 3 * 60 * MIN);
  return new Date(
    Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() - 1, h + 3, m),
  ).toISOString();
}
export const conversationId = (n: number) => `be100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const contactId = (n: number) => `be200000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function requireValue<T>(
  r: { data: T | null; error: { message: string } | null },
  where: string,
): T {
  if (r.error) throw new Error(`${where}: ${r.error.message}`);
  if (r.data === null) throw new Error(`${where}: sem dados`);
  return r.data;
}
function userOf(
  r: { data: { user: User | null }; error: { message: string } | null },
  where: string,
): User {
  if (r.error || !r.data.user) throw new Error(`${where}: ${r.error?.message ?? "sem usuário"}`);
  return r.data.user;
}
async function allTheUsers(): Promise<User[]> {
  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);
  return r.data.users;
}
export function assertNoError(r: { error: { message: string } | null }, where: string) {
  if (r.error) throw new Error(`${where}: ${r.error.message}`);
}

const EMAIL = {
  helena: "helena@clinicabemviver.com.br",
  ana: "ana@clinicabemviver.com.br",
  carlos: "carlos@clinicabemviver.com.br",
};

async function member(email: string, name: string, roleLocal: "manager" | "agent", orgId: string) {
  let u = (await allTheUsers()).find((x) => x.email === email);
  if (!u) {
    u = userOf(
      await db.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: name, locale: captureLanguage() },
      }),
      `createUser ${email}`,
    );
  } else {
    userOf(
      await db.auth.admin.updateUserById(u.id, {
        user_metadata: { full_name: name, locale: captureLanguage() },
      }),
      `updateUser ${email}`,
    );
  }
  assertNoError(
    await db.from("user_organizations").upsert(
      {
        user_id: u.id,
        organization_id: orgId,
        role: roleLocal,
        accepted_at: new Date().toISOString(),
      },
      { onConflict: "user_id,organization_id" },
    ),
    `user_organizations ${email}`,
  );
  return u.id;
}

type Who = "cliente" | "ia" | "helena" | "ana";
type Msg = {
  em: string;
  quem: Who;
  texto: string;
  status?: "read" | "delivered" | "failed";
  grupo?: { name: string; phone: string };
};
const m = (minutes: number, who: Who, text: string, extra: Partial<Msg> = {}): Msg => ({
  em: timeAgo(minutes),
  quem: who,
  texto: text,
  ...extra,
});

type Conversation = {
  n: number;
  nome: string;
  telefone: string | null;
  etiquetasContato?: string[];
  etiquetasConversa?: string[];
  contato?: { force_human?: boolean; is_blocked?: boolean };
  mensagens: Msg[];
  dono?: "helena" | "ana" | "carlos";
  motivoDono?: "claim" | "routing";
  status?: "ai_handling" | "claimed" | "closed" | "archived";
  silencio?: boolean;
  naoLidas: number;
  exemplo?: boolean;
  grupo?: string;
};

const CONVERSATIONS: Conversation[] = [
  {
    n: 1,
    nome: "Mariana Souza",
    telefone: "+5511987650001",
    etiquetasContato: ["primeira-consulta", "particular"],
    etiquetasConversa: ["agendamento"],
    mensagens: [
      m(45, "cliente", "Oi, boa tarde! Queria marcar uma consulta com a nutricionista."),
      m(
        44,
        "ia",
        "Olá, Mariana! Posso te ajudar com o agendamento. Você já é paciente da clínica?",
      ),
      m(
        40,
        "cliente",
        "Na verdade prefiro falar com uma pessoa, tenho umas dúvidas sobre o plano alimentar.",
      ),
      m(38, "cliente", "Pode ser?"),
    ],
    silencio: true,
    naoLidas: 2,
  },
  {
    n: 2,
    nome: "Roberto Almeida",
    telefone: "+5511987650002",
    contato: { force_human: true },
    mensagens: [
      m(
        12,
        "cliente",
        "Bom dia, preciso remarcar a fisioterapia de amanhã, surgiu um imprevisto no trabalho.",
      ),
    ],
    naoLidas: 1,
  },
  {
    n: 3,
    nome: "Juliana Castro",
    telefone: "+5511987650003",
    etiquetasContato: ["convenio"],
    mensagens: [
      m(92, "cliente", "Vocês atendem pelo convênio Unimed?"),
      m(
        90,
        "ia",
        "Atendemos sim, Juliana! Para fisioterapia e nutrição. Quer que eu veja um horário para você?",
      ),
    ],
    status: "ai_handling",
    naoLidas: 0,
  },
  {
    n: 4,
    nome: "Pedro Henrique Lima",
    telefone: "+5511987650004",
    mensagens: [
      m(6, "cliente", "Qual o valor da consulta particular com a nutricionista?"),
      m(5, "ia", "A consulta particular custa R$ 280,00, Pedro, e inclui o retorno em 30 dias."),
      m(3, "cliente", "E aceitam Pix?"),
    ],
    status: "ai_handling",
    naoLidas: 1,
  },
  {
    n: 5,
    nome: "Fernanda Oliveira",
    telefone: "+5511987650005",
    etiquetasContato: ["retorno", "convenio", "pos-operatorio"],
    mensagens: [
      {
        em: yesterdayAt(16, 2),
        quem: "cliente",
        texto:
          "Boa tarde! Fiz a cirurgia semana passada e preciso marcar o retorno com o Dr. Paulo.",
      },
      {
        em: yesterdayAt(16, 3),
        quem: "ia",
        texto:
          "Oi, Fernanda! Que bom ter notícias suas. Vou verificar os horários do Dr. Paulo para você.",
      },
      { em: yesterdayAt(16, 10), quem: "cliente", texto: "Pode ser na quinta de manhã?" },
      m(130, "helena", "Bom dia, Fernanda! Tenho quinta às 9h30 com o Dr. Paulo. Posso confirmar?"),
      m(125, "cliente", "Pode sim! Preciso levar algum exame?"),
      m(123, "helena", "Traga o laudo da cirurgia e a lista de remédios que está tomando.", {
        status: "delivered",
      }),
      m(122, "helena", "Endereço: Rua das Acácias, 120 — 3º andar.", { status: "failed" }),
    ],
    dono: "helena",
    status: "claimed",
    silencio: true,
    naoLidas: 0,
  },
  {
    n: 6,
    nome: "Lucas Martins",
    telefone: "+5511987650006",
    mensagens: [
      m(185, "ana", "Combinado, Lucas! Sua sessão fica para sexta às 18h."),
      m(180, "cliente", "Obrigado, Ana! Até sexta."),
    ],
    dono: "ana",
    status: "claimed",
    silencio: true,
    naoLidas: 0,
  },
  {
    n: 7,
    nome: "Camila Rocha",
    telefone: "+5511987650007",
    mensagens: [
      m(52, "cliente", "Oi! A avaliação postural é feita no mesmo dia da primeira sessão?"),
      m(
        50,
        "ia",
        "Oi, Camila! Sim, a avaliação acontece no início da primeira sessão e leva uns 20 minutos.",
      ),
    ],
    dono: "helena",
    motivoDono: "routing",
    status: "claimed",
    naoLidas: 0,
  },
  {
    n: 8,
    nome: "Beatriz Nogueira",
    telefone: "+5511987650008",
    mensagens: [m(2 * 24 * 60, "cliente", "Muito obrigada pelo atendimento, até a próxima!")],
    dono: "carlos",
    status: "closed",
    naoLidas: 0,
  },
  {
    n: 9,
    nome: "Antônio Ferreira",
    telefone: "+5511987650009",
    mensagens: [m(6 * 24 * 60, "cliente", "Vou ver com minha esposa e depois retorno.")],
    status: "archived",
    naoLidas: 0,
  },
  {
    n: 10,
    nome: "Turma de Pilates — Terça 19h",
    telefone: null,
    grupo: "120363025000000001@g.us",
    mensagens: [
      m(5, "cliente", "Gente, amanhã alguém consegue trocar de horário comigo?", {
        grupo: { name: "Sônia Prado", phone: "+5511987650020" },
      }),
    ],
    naoLidas: 1,
  },
  {
    n: 11,
    nome: "Osvaldo Pires",
    telefone: "+5511987650011",
    contato: { is_blocked: true },
    mensagens: [m(24 * 60, "cliente", "Parem de me mandar mensagem.")],
    status: "closed",
    naoLidas: 0,
  },
  {
    n: 12,
    nome: "Tereza Gomes",
    telefone: "+5511987650012",
    mensagens: [
      m(305, "cliente", "Consegui fazer os exercícios em casa, obrigada pelas dicas!"),
      m(300, "ana", "Que ótimo, Tereza! Continue 3 vezes por semana e me conte na próxima sessão."),
    ],
    dono: "ana",
    status: "closed",
    exemplo: true,
    naoLidas: 0,
  },
];

export type Context = {
  db: typeof db;
  org: string;
  pessoa: { helena: string; ana: string; carlos: string };
  sessao: string;
  agenteId: string;
  funil: { id: string; etapas: string[] };
};

const FROM_INSTALLATION = {
  platform_config: "chave",
  platform_settings: "id",
  platform_branding: "id",
  modulos_instalados: "modulo",
  platform_admins: "user_id",
} as const;
const FROM_ORGANIZATION = [
  "slug",
  "legal_name",
  "display_name",
  "cnpj",
  "status",
  "timezone",
  "locale",
  "ai_budget_cents",
  "country",
  "currency",
  "media_retention_enforced",
  "media_retention_days",
  "settings",
  "dpo_email",
  "privacy_policy_url",
  "suspended_at",
  "redacted_at",
  "suspended_reason",
  "suspended_by",
] as const;
type Row = Record<string, unknown>;

async function restoreFactoryState(org: string, output: string) {
  const file = path.join(output, ".fabrica.json");
  if (!existsSync(file)) {
    const tables: Record<string, Row[]> = {};
    for (const t of Object.keys(FROM_INSTALLATION))
      tables[t] = requireValue(await db.from(t).select("*"), `fábrica ${t}`) as Row[];
    const row = requireValue(
      await db.from("organizations").select("*").eq("id", org).single(),
      "fábrica org",
    ) as Row;
    const organization = Object.fromEntries(
      FROM_ORGANIZATION.filter((c) => c in row).map((c) => [c, row[c]]),
    );
    mkdirSync(output, { recursive: true });
    const appMeta = requireValue(await db.from("platform_meta_app").select("*"), "fábrica App da Meta");
    writeFileSync(file, JSON.stringify({ tabelas: tables, organizacao: organization, appMeta }, null, 2));
    console.info("estado de fábrica guardado");
    return;
  }
  const factory = JSON.parse(readFileSync(file, "utf8")) as {
    tabelas: Record<string, Row[]>;
    organizacao: Row;
    appMeta?: Row[];
  };
  const organization = {
    country: null,
    currency: "BRL",
    media_retention_enforced: true,
    ...factory.organizacao,
  };
  for (const [t, key] of Object.entries(FROM_INSTALLATION)) {
    const saved = factory.tabelas[t] ?? [];
    const now = requireValue(await db.from(t).select(key), `estado ${t}`) as unknown as Row[];
    const remaining = now
      .map((l) => l[key])
      .filter((k) => !saved.some((g) => g[key] === k));
    if (remaining.length)
      assertNoError(
        await db
          .from(t)
          .delete()
          .in(key, remaining as string[]),
        `voltar ${t}`,
      );
    if (saved.length)
      assertNoError(await db.from(t).upsert(saved, { onConflict: key }), `voltar ${t}`);
  }
  assertNoError(await db.from("organizations").update(organization).eq("id", org), "voltar a organização");
  const currentGoal = requireValue(
    await db.from("platform_meta_app").select("*"),
    "App da Meta atual",
  ) as Row[];
  const appMeta = factory.appMeta ?? [];
  if (JSON.stringify(currentGoal) !== JSON.stringify(appMeta)) {
    const cli = new pg.Client({ connectionString: requireLocalDatabase(process.env.SUPABASE_DB_URL) });
    await cli.connect();
    try {
      const identity = await cli.query("select id from public.organizations where id = $1", [
        org,
      ]);
      if (identity.rowCount !== 1)
        throw new Error("Postgres direto não corresponde à organização da bancada Supabase");
      await cli.query("delete from public.platform_meta_app where id = 1");
      if (appMeta.length)
        assertNoError(await db.from("platform_meta_app").upsert(appMeta), "restaurar App da Meta");
    } finally {
      await cli.end();
    }
  }
}

export function screenshotVersion(): string {
  const version = (process.env.CURSO_VERSAO_FOTOS ?? "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("CURSO_VERSAO_FOTOS precisa da versão fotografada (ex.: 1.94.0)");
  return version;
}

export async function confirmInstallationVersion(
  version = screenshotVersion(),
  published = version,
  changelog = "",
) {
  const revision = screenshotCommit();
  const now = new Date().toISOString();
  assertNoError(
    await db.from("system_update_runs").delete().neq("id", "00000000-0000-0000-0000-000000000000"),
    "pedidos de atualização",
  );
  const hex = (n: number) => String(n).repeat(64);
  assertNoError(
    await db
      .from("system_version")
      .update({
        current_version: version,
        latest_version: published,
        changelog_raw: changelog,
        has_known_release: true,
        off_release: false,
        compare_failed: false,
        agent_last_seen_at: now,
        update_requested_at: null,
        update_requested_by: null,
        runtime_confirmation: {
          schema: 1,
          collected_at: now,
          project: "deskcomm",
          supports_forced_update: true,
          published_release: published,
          services: (["app", "worker", "scheduler"] as const).map((role, i) => ({
            role,
            container_id: hex(i + 1),
            image_id: `sha256:${hex(i + 4)}`,
            revision: revision,
            base_version: version,
            base_revision: revision,
            source_verified: true,
            running: true,
            healthy: true,
          })),
          issues: [],
        },
      } as never)
      .eq("id", 1),
    "versão da instalação",
  );
}

export async function seedBase(): Promise<Context> {
  db = createDatabase();
  const helena = (await allTheUsers()).find((u) => u.email === EMAIL.helena);
  const ownerId =
    helena?.id ??
    (
      requireValue(
        await db.from("platform_admins").select("user_id").order("granted_at").limit(1).single(),
        "dono da instalação",
      ) as { user_id: string }
    ).user_id;
  const links = requireValue(
    await db
      .from("user_organizations")
      .select("organization_id")
      .eq("user_id", ownerId)
      .eq("role", "admin"),
    "organização do dono",
  ) as Array<{ organization_id: string }>;
  if (links.length !== 1)
    throw new Error(
      `o dono devia ser admin de UMA organização, é de ${links.length} — semente de módulo pôs a Helena noutra empresa?`,
    );
  const org = links[0]!.organization_id;
  const extras = requireValue(
    await db.from("organizations").select("id, slug").neq("id", org),
    "organizações extras",
  ) as Array<{ id: string; slug: string }>;
  validateExtraOrganizations(org, extras);
  for (const x of extras) {
    assertNoError(
      await db.from("cobranca_assinaturas").delete().eq("organization_id", x.id),
      `assinatura de ${x.slug}`,
    );
    assertNoError(
      await db
        .from("organizations")
        .update({
          status: "suspended",
          suspended_kind: "administrativa",
          suspended_at: new Date().toISOString(),
        })
        .eq("id", x.id),
      `suspender ${x.slug}`,
    );
    assertNoError(
      await db.rpc("fn_excluir_organizacao", {
        p_org: x.id,
        p_actor: ownerId,
        p_confirmacao: x.slug,
        p_motivo: "curso: empresa de exemplo de outro módulo",
      }),
      `excluir ${x.slug}`,
    );
  }
  const output = path.join(path.dirname(new URL(import.meta.url).pathname), "saida");
  await restoreFactoryState(org, output);
  await confirmInstallationVersion();
  assertNoError(
    await db
      .from("organizations")
      .update({
        locale: captureLanguage(),
        display_name: "Clínica Bem Viver",
        legal_name: "Clínica Bem Viver Saúde Integrada Ltda",
        status: "active",
        onboarded_at: new Date().toISOString(),
      })
      .eq("id", org),
    "organização",
  );

  const owner = requireValue(
    await db
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", org)
      .eq("role", "admin")
      .order("created_at")
      .limit(1)
      .single(),
    "dono",
  ) as { user_id: string };
  const current = userOf(await db.auth.admin.getUserById(owner.user_id), "dono");
  userOf(
    await db.auth.admin.updateUserById(owner.user_id, {
      user_metadata: { full_name: "Helena Prado", locale: captureLanguage() },
      ...(current.email === EMAIL.helena
        ? {}
        : { email: EMAIL.helena, email_confirm: true, password: PASSWORD }),
    }),
    "Helena",
  );
  const person = {
    helena: owner.user_id,
    ana: await member(EMAIL.ana, "Ana Ribeiro", "agent", org),
    carlos: await member(EMAIL.carlos, "Carlos Mendes", "manager", org),
  };

  assertNoError(
    await db
      .from("api_tokens")
      .update({ revoked_at: new Date().toISOString(), revoked_by: person.helena })
      .eq("organization_id", org)
      .eq("name", "Prontuário eletrônico da clínica")
      .is("revoked_at", null),
    "revogar chave fotografada",
  );
  assertNoError(
    await db
      .from("lgpd_requests")
      .delete()
      .eq("organization_id", org)
      .in("id", [
        "7c41e9a2-5b10-4d3e-9f21-be7000000001",
        "2a8f03d6-91c4-4e7a-8b55-be7000000002",
        "d415b7e0-3a62-4f19-a8c3-be7000000003",
        "9e06c2f8-7d35-4b81-b6e4-be7000000004",
      ]),
    "limpar pedidos LGPD da demonstração",
  );
  assertNoError(
    await db
      .from("automation_rules")
      .update({ is_active: false })
      .eq("organization_id", org)
      .eq("id", "a0d00000-0000-4000-8000-000000000001"),
    "desarmar regra de IA de outro módulo",
  );
  assertNoError(
    await db
      .from("followup_flow_pointers")
      .update({ status: "disabled" })
      .eq("organization_id", org)
      .in(
        "id",
        [1, 2, 3].map((n) => `be300000-0000-4000-8000-${String(n).padStart(12, "0")}`),
      ),
    "desarmar fluxos da demonstração",
  );
  assertNoError(await db.from("conversations").delete().eq("organization_id", org), "limpar conversas");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org), "limpar leads");
  assertNoError(
    await db.from("calendar_appointments").delete().eq("organization_id", org).not("contact_id", "is", null),
    "limpar compromissos com cliente",
  );
  assertNoError(await db.from("contacts").delete().eq("organization_id", org), "limpar contatos");
  assertNoError(
    await db.from("message_templates").delete().eq("organization_id", org),
    "limpar respostas rápidas",
  );
  assertNoError(
    await db.from("channel_session_groups").delete().eq("organization_id", org),
    "limpar grupos",
  );

  const sessions = requireValue(
    await db
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", org)
      .is("archived_at", null)
      .order("created_at"),
    "sessões",
  ) as Array<{ id: string }>;
  const session =
    sessions[0]?.id ??
    (
      requireValue(
        await db
          .from("channel_sessions")
          .insert({
            organization_id: org,
            provider: "waha",
            waha_session_name: "bemviver-recepcao",
            webhook_secret_encrypted: "\\x00",
            status: "WORKING",
            phone_number: "+551140028922",
            display_name: demo("Recepção Bem Viver"),
          })
          .select("id")
          .single(),
        "channel_sessions",
      ) as { id: string }
    ).id;
  for (const other of sessions.slice(1))
    assertNoError(
      await db
        .from("channel_sessions")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", other.id),
      "arquivar canal",
    );
  assertNoError(
    await db
      .from("channel_sessions")
      .update({
        status: "WORKING",
        display_name: demo("Recepção Bem Viver"),
        waha_session_name: "bemviver-recepcao",
        phone_number: "+551140028922",
      })
      .eq("id", session),
    "sessão no ar",
  );

  const PROMPT = "Você é a Bia, recepcionista virtual da Clínica Bem Viver.";
  const TEMPLATE = "claude-sonnet-4-6";
  const agents = requireValue(
    await db.from("ai_agents").select("id, published_version_id").eq("organization_id", org),
    "ai_agents",
  ) as Array<{ id: string; published_version_id: string | null }>;
  const agentId =
    agents[0]?.id ??
    (
      requireValue(
        await db
          .from("ai_agents")
          .insert({
            organization_id: org,
            name: demo("Bia — Recepção virtual"),
            system_prompt: demo(PROMPT),
            is_default: true,
            is_active: true,
          })
          .select("id")
          .single(),
        "agente",
      ) as { id: string }
    ).id;
  assertNoError(
    await db
      .from("ai_agents")
      .update({ name: demo("Bia — Recepção virtual") })
      .eq("id", agentId),
    "nome do agente",
  );
  if (!agents[0]?.published_version_id) {
    const version = requireValue(
      await db
        .from("ai_agent_versions")
        .insert({
          organization_id: org,
          agent_id: agentId,
          version_number: 1,
          system_prompt: demo(PROMPT),
          provider: "anthropic",
          model: TEMPLATE,
          credential_id: null,
          channel_session_id: session,
          status: "published",
          published_at: new Date().toISOString(),
        })
        .select("id")
        .single(),
      "versão do agente",
    ) as { id: string };
    assertNoError(
      await db.from("ai_agents").update({ published_version_id: version.id }).eq("id", agentId),
      "publicar agente",
    );
  }

  assertNoError(
    await db.from("message_templates").insert(
      [
        {
          title: "Horários da nutricionista",
          shortcut: "horarios",
          body: "Oi, {{primeiro_nome}}! A Dra. Lívia atende às terças e quintas, das 8h às 12h. Qual dia fica melhor para você?",
        },
        {
          title: "Endereço da clínica",
          shortcut: "endereco",
          body: "Estamos na Rua das Acácias, 120 — 3º andar, Vila Mariana. Temos estacionamento conveniado no prédio ao lado.",
        },
        {
          title: "Preparo para exame de sangue",
          shortcut: "jejum",
          body: "Para o exame, é preciso jejum de 8 horas. Pode beber água normalmente.",
        },
      ].map((t) => ({
        ...t,
        title: demo(t.title),
        body: demo(t.body),
        organization_id: org,
        created_by_user_id: person.helena,
      })),
    ),
    "quick replies",
  );

  const pipeline = requireValue(
    await db
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", org)
      .eq("is_default", true)
      .limit(1)
      .single(),
    "funil",
  ) as { id: string };
  assertNoError(
    await db
      .from("crm_pipelines")
      .update({ name: demo("Pacientes") })
      .eq("id", pipeline.id),
    "nome do funil",
  );
  const stages = requireValue(
    await db.from("crm_stages").select("id").eq("pipeline_id", pipeline.id).order("position"),
    "etapas",
  ) as Array<{ id: string }>;
  const NAMES = ["First contact", "Consulta agendada", "Em tratamento", "Follow-up"];
  for (const [i, name] of NAMES.entries()) {
    if (stages[i])
      assertNoError(
        await db
          .from("crm_stages")
          .update({ name: demo(name) })
          .eq("id", stages[i]!.id),
        `etapa ${name}`,
      );
  }

  for (const c of CONVERSATIONS) {
    const contact = contactId(c.n),
      conversation = conversationId(c.n);
    assertNoError(
      await db.from("contacts").insert({
        id: contact,
        organization_id: org,
        name: c.grupo ? demo(c.nome) : c.nome,
        phone_number: c.telefone,
        tags: c.etiquetasContato ?? [],
        ...c.contato,
      }),
      `contato ${c.nome}`,
    );
    assertNoError(
      await db.from("conversations").insert({
        id: conversation,
        organization_id: org,
        contact_id: contact,
        channel_session_id: session,
        status: "open",
        tags: c.etiquetasConversa ?? [],
        is_group: Boolean(c.grupo),
        group_chat_id: c.grupo ?? null,
      }),
      `conversa ${c.nome}`,
    );
    if (c.grupo) {
      assertNoError(
        await db.from("channel_session_groups").insert({
          organization_id: org,
          channel_session_id: session,
          group_chat_id: c.grupo,
          subject: c.nome,
          enabled: true,
          enabled_at: timeAgo(60 * 24 * 7),
          enabled_by_user_id: person.helena,
          contact_id: contact,
          conversation_id: conversation,
        }),
        "grupo",
      );
    }
    for (const msg of c.mensagens) {
      const received = msg.quem === "cliente";
      const human = msg.quem === "helena" || msg.quem === "ana";
      assertNoError(
        await db.from("messages").insert({
          organization_id: org,
          conversation_id: conversation,
          channel_session_id: session,
          contact_id: contact,
          type: "text",
          body: demo(msg.texto),
          direction: received ? "inbound" : "outbound",
          status: received ? "received" : (msg.status ?? "read"),
          sent_via: received ? "external_device" : human ? "user" : "ai",
          sent_by_user_id: human ? person[msg.quem as "helena" | "ana"] : null,
          sent_at: msg.em,
          created_at: msg.em,
          ...(msg.status === "failed"
            ? { error_message: demo("This message couldn't be sent.") }
            : {}),
          ...(msg.quem === "ia" ? { metadata: { ai_generated: true } } : {}),
          ...(msg.grupo ? { metadata: { group_sender: msg.grupo } } : {}),
        }),
        `mensagem de ${c.nome}`,
      );
      assertNoError(
        await db.rpc("fn_mark_conversation_message", {
          p_conv: conversation,
          p_direction: received ? "inbound" : "outbound",
          p_preview: demo(msg.texto),
          p_at: msg.em,
        }),
        `carimbo de ${c.nome}`,
      );
    }
    if (c.dono) {
      assertNoError(
        await db.rpc("fn_conversation_assign", {
          p_organization_id: org,
          p_conversation_id: conversation,
          p_to_user_id: person[c.dono],
          p_reason: c.motivoDono ?? "claim",
        }),
        `atribuir ${c.nome}`,
      );
    }
    const last = c.mensagens.at(-1)!.em;
    assertNoError(
      await db
        .from("conversations")
        .update({
          ...(c.status ? { status: c.status } : {}),
          bot_silenced_until: c.silencio ? "infinity" : null,
          ...(c.silencio && !c.dono
            ? { last_handoff_at: timeAgo(39), last_handoff_reason: "requested_human" }
            : {}),
          ...(c.exemplo
            ? {
                usable_for_rag: true,
                usable_for_rag_marked_at: last,
                usable_for_rag_marked_by: person.ana,
              }
            : {}),
          unread_count_for_assignee: c.naoLidas,
        })
        .eq("id", conversation),
      `estado de ${c.nome}`,
    );
  }

  assertNoError(
    await db.from("passagens_de_atendimento").insert({
      organization_id: org,
      contact_id: contactId(1),
      conversation_id: conversationId(1),
      criado_em: timeAgo(39),
      motor: "engine",
      origem: "pedido_explicito",
      motivo_codigo: "requested_human",
      title: demo("Marcar a primeira consulta com a nutricionista"),
      body: demo(
        "Paciente quer marcar a primeira consulta com a nutricionista e pediu para falar com uma pessoa sobre o plano alimentar.",
      ),
      notes: demo(
        "Na verdade prefiro falar com uma pessoa, tenho umas dúvidas sobre o plano alimentar.",
      ),
      tentativas: [{ o_que: demo("Perguntou se ela já é paciente da clínica") }],
      cliente_avisado: true,
    }),
    "passagem",
  );
  assertNoError(
    await db.from("conversation_notes").insert({
      organization_id: org,
      conversation_id: conversationId(5),
      created_at: timeAgo(110),
      created_by_user_id: person.carlos,
      created_by_name: "Carlos Mendes",
      body: demo(
        "Paciente pós-operatória. Confirmar com o Dr. Paulo se precisa trocar o curativo no retorno.",
      ),
    }),
    "nota",
  );
  const c5 = requireValue(
    await db.from("conversations").select("current_demanda_id").eq("id", conversationId(5)).single(),
    "demanda C05",
  ) as { current_demanda_id: string | null };
  if (c5.current_demanda_id)
    assertNoError(
      await db.from("demandas").update({ proximo_passo: null }).eq("id", c5.current_demanda_id),
      "próximo passo",
    );
  for (const [n, title, stage, reais] of [
    [1, "Primeira consulta nutricional — Mariana", 0, 280],
    [5, "Retorno pós-cirúrgico — Fernanda Oliveira", 1, 350],
  ] as const) {
    assertNoError(
      await db.from("crm_leads").insert({
        organization_id: org,
        pipeline_id: pipeline.id,
        stage_id: stages[stage]!.id,
        title: demo(title),
        contact_id: contactId(n),
        value_cents: reais * 100,
        currency: "BRL",
        status: "open",
      }),
      `lead ${title}`,
    );
  }

  mkdirSync(output, { recursive: true });
  writeFileSync(
    path.join(output, "contas.json"),
    JSON.stringify(
      {
        admin: { email: EMAIL.helena, senha: PASSWORD },
        manager: { email: EMAIL.carlos, senha: PASSWORD },
        agent: { email: EMAIL.ana, senha: PASSWORD },
      },
      null,
      2,
    ),
  );
  console.info(`demonstração semeada: ${CONVERSATIONS.length} conversas na org ${org}`);
  return {
    db,
    org,
    pessoa: person,
    sessao: session,
    agenteId: agentId,
    funil: { id: pipeline.id, etapas: stages.map((e) => e.id) },
  };
}

async function clearSeedsOfModule(ctx: Context) {
  const directory = path.join(path.dirname(new URL(import.meta.url).pathname), "seed");
  for (const file of readdirSync(directory).filter((f) => f.endsWith(".ts")).sort()) {
    const seed = (await import(path.join(directory, file))) as { clear?: (c: Context) => Promise<void> };
    if (typeof seed.clear === "function") await seed.clear(ctx);
  }
}

async function run() {
  const ctx = await seedBase();
  await clearSeedsOfModule(ctx);
  const mod = process.argv[2];
  if (!mod || mod === "inbox") return;
  if (!/^[a-z0-9-]+$/.test(mod)) throw new Error(`módulo inválido: ${mod}`);
  const seedFile = SEED_FILE_OF_MODULE[mod] ?? mod;
  const file = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "seed",
    `${seedFile}.ts`,
  );
  if (!existsSync(file)) return;
  const seed = (await import(file)) as { seed: (c: Context) => Promise<void> };
  await seed.seed(ctx);
  console.info(`semente do módulo ${mod} aplicada`);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  run().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
