import pg from "pg";

import { demoText as demo } from "../spanish-demo";
import { type Context, requireValue, timeAgo, assertNoError } from "../seed-demo";
import { requireLocalDatabase } from "../security";

const campaignId = (n: number) => `d1010000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const requestId = (n: number) => `d1010200-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = (n: number) => `d1010100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CAMPAIGNS = [1, 2].map(campaignId);

const NOT_SELECTED = "Não selecionada pelo operador.";
const WITHOUT_PHONE = "Sem telefone brasileiro válido.";

type Class = "website_ok" | "poor_website" | "offline" | "aggregator";
type Verdict = {
  classe: Class;
  problemas?: string[];
  tem?: string[];
  falta?: string[];
  http?: number | null;
};

const ALL_THE_ITEMS = [
  "whatsapp",
  "tel",
  "mailto",
  "social",
  "map",
  "photos",
  "title",
  "description",
  "favicon",
];

function site(v: Verdict, website: string, verifiedAt: string) {
  const withoutNetwork = v.classe === "aggregator";
  const has = v.tem ?? (v.classe === "website_ok" ? ALL_THE_ITEMS : []);
  const missing = v.falta ?? ALL_THE_ITEMS.filter((i) => !has.includes(i));
  return {
    version: 1,
    classification: v.classe,
    issues: v.problemas ?? [],
    checklist: withoutNetwork || v.classe === "offline" ? { present: [], missing: [] } : { present: has, missing },
    final_url: withoutNetwork || v.classe === "offline" ? null : website,
    http_status:
      v.http === undefined ? (withoutNetwork || v.classe === "offline" ? null : 200) : v.http,
    duration_ms: withoutNetwork ? 0 : v.classe === "offline" ? 8000 : 900,
    content_summary: null,
    pagespeed: null,
    checked_at: verifiedAt,
    provisional: false,
    attempts: 0,
  };
}

type Company = {
  n: number;
  campanha: number;
  nome: string;
  categoria: string;
  endereco: string;
  telefone: string | null;
  website: string | null;
  nota: number;
  avaliacoes: number;
  emails?: string[];
  redes?: string[];
  veredito?: Verdict;
  status: "new" | "queued" | "skipped";
  selected: boolean;
  erro?: string;
  previa?: string;
};

const ACCOUNTING = "Escritório de contabilidade";
const LAW = "Escritório de advocacia";

const COMPANIES: Company[] = [
  {
    n: 1,
    campanha: 1,
    nome: "Contábil Domingos de Morais",
    categoria: ACCOUNTING,
    endereco: "R. Domingos de Morais, 1450 - Vila Mariana, São Paulo - SP",
    telefone: "+5511931410001",
    website: "https://www.contabildomingos.exemplo.com.br/",
    nota: 4.8,
    avaliacoes: 64,
    emails: ["contato@contabildomingos.exemplo.com.br"],
    redes: ["https://www.instagram.com/contabildomingos.exemplo"],
    veredito: { classe: "website_ok" },
    status: "queued",
    selected: true,
    previa:
      "Olá, boa tarde! Aqui é a Bia, da Clínica Bem Viver, na Vila Mariana. Estou falando com a Contábil Domingos de Morais?",
  },
  {
    n: 2,
    campanha: 1,
    nome: "Vila Contabilidade e Assessoria",
    categoria: ACCOUNTING,
    endereco: "R. Joaquim Távora, 512 - Vila Mariana, São Paulo - SP",
    telefone: "+5511931410002",
    website: "https://www.vilacontabilidade.exemplo.com.br/",
    nota: 4.6,
    avaliacoes: 23,
    veredito: {
      classe: "poor_website",
      problemas: ["not_mobile_friendly", "construtor-Wix"],
      tem: ["tel", "map", "title", "favicon"],
    },
    status: "queued",
    selected: true,
    previa:
      "Olá! Aqui é a Bia, da Clínica Bem Viver, aqui da Vila Mariana. Falo com a Vila Contabilidade e Assessoria?",
  },
  {
    n: 3,
    campanha: 1,
    nome: "Lopes & Martins Contadores",
    categoria: ACCOUNTING,
    endereco: "R. Coronel Lisboa, 88 - Vila Mariana, São Paulo - SP",
    telefone: "+5511931410003",
    website: null,
    nota: 4.9,
    avaliacoes: 112,
    status: "queued",
    selected: true,
    previa:
      "Boa tarde! Sou a Bia, da Clínica Bem Viver. Este é o WhatsApp da Lopes & Martins Contadores?",
  },
  {
    n: 4,
    campanha: 1,
    nome: "Escritório Contábil Ibirapuera",
    categoria: ACCOUNTING,
    endereco: "Av. Conselheiro Rodrigues Alves, 930 - Vila Mariana, São Paulo - SP",
    telefone: "+5511931410004",
    website: "https://www.instagram.com/contabilibirapuera.exemplo",
    nota: 4.3,
    avaliacoes: 9,
    veredito: { classe: "aggregator" },
    status: "queued",
    selected: true,
    previa:
      "Olá! Aqui é a Bia, da Clínica Bem Viver, na Vila Mariana. Falo com o Escritório Contábil Ibirapuera?",
  },
  {
    n: 5,
    campanha: 1,
    nome: "Prisma Contabilidade",
    categoria: ACCOUNTING,
    endereco: "R. França Pinto, 301 - Vila Mariana, São Paulo - SP",
    telefone: "+5511931410005",
    website: "https://www.prismacontabil.exemplo.com.br/",
    nota: 4.0,
    avaliacoes: 5,
    veredito: { classe: "offline", problemas: ["dead_dns"] },
    status: "skipped",
    selected: false,
    erro: NOT_SELECTED,
  },
  {
    n: 6,
    campanha: 1,
    nome: "Contabilidade Santa Cruz",
    categoria: ACCOUNTING,
    endereco: "R. Santa Cruz, 640 - Vila Mariana, São Paulo - SP",
    telefone: null,
    website: "https://www.contabilsantacruz.exemplo.com.br/",
    nota: 4.4,
    avaliacoes: 17,
    emails: ["atendimento@contabilsantacruz.exemplo.com.br"],
    veredito: { classe: "website_ok" },
    status: "skipped",
    selected: true,
    erro: WITHOUT_PHONE,
  },
  {
    n: 11,
    campanha: 2,
    nome: "Ferraz & Oliveira Advogados",
    categoria: LAW,
    endereco: "R. Abílio Soares, 233 - Paraíso, São Paulo - SP",
    telefone: "+5511932410011",
    website: "http://www.ferrazoliveira.exemplo.com.br/",
    nota: 4.7,
    avaliacoes: 38,
    emails: ["contato@ferrazoliveira.exemplo.com.br"],
    veredito: {
      classe: "poor_website",
      problemas: ["no_https", "not_mobile_friendly"],
      tem: ["tel", "map", "title"],
    },
    status: "new",
    selected: true,
    previa:
      "Olá, bom dia! Aqui é a Bia, da Clínica Bem Viver, na Vila Mariana. Falo com o Ferraz & Oliveira Advogados?",
  },
  {
    n: 12,
    campanha: 2,
    nome: "Bianchi Advocacia Trabalhista",
    categoria: LAW,
    endereco: "R. Tutóia, 1157 - Paraíso, São Paulo - SP",
    telefone: "+5511932410012",
    website: null,
    nota: 4.9,
    avaliacoes: 87,
    redes: ["https://www.instagram.com/bianchiadvocacia.exemplo"],
    status: "new",
    selected: true,
    previa:
      "Bom dia! Sou a Bia, da Clínica Bem Viver. Este é o contato da Bianchi Advocacia Trabalhista?",
  },
  {
    n: 13,
    campanha: 2,
    nome: "Mendes Paraíso Sociedade de Advogados",
    categoria: LAW,
    endereco: "Av. Bernardino de Campos, 98 - Paraíso, São Paulo - SP",
    telefone: "+5511932410013",
    website: "https://www.instagram.com/mendesparaiso.exemplo",
    nota: 4.5,
    avaliacoes: 14,
    veredito: { classe: "aggregator" },
    status: "new",
    selected: true,
    previa:
      "Olá! Aqui é a Bia, da Clínica Bem Viver. Falo com a Mendes Paraíso Sociedade de Advogados?",
  },
  {
    n: 14,
    campanha: 2,
    nome: "Castro Lima Advogados Associados",
    categoria: LAW,
    endereco: "R. Desembargador Eliseu Guilherme, 200 - Paraíso, São Paulo - SP",
    telefone: "+5511932410014",
    website: "https://www.castrolima.exemplo.com.br/",
    nota: 4.2,
    avaliacoes: 6,
    emails: ["recepcao@castrolima.exemplo.com.br"],
    veredito: { classe: "website_ok" },
    status: "new",
    selected: true,
    previa:
      "Olá, bom dia! Aqui é a Bia, da Clínica Bem Viver, na Vila Mariana. Estou falando com o Castro Lima Advogados Associados?",
  },
  {
    n: 15,
    campanha: 2,
    nome: "Escritório Jurídico Abílio Soares",
    categoria: LAW,
    endereco: "R. Abílio Soares, 1020 - Paraíso, São Paulo - SP",
    telefone: "+5511932410015",
    website: "https://www.juridicoabilio.exemplo.com.br/",
    nota: 3.9,
    avaliacoes: 3,
    veredito: { classe: "offline", problemas: ["dead_dns"] },
    status: "new",
    selected: false,
  },
];

export async function clear(c: Context) {
  const { db, org } = c;
  assertNoError(
    await db.from("prospecting_campaigns").delete().eq("organization_id", org).in("id", CAMPAIGNS),
    "limpar campanhas de prospecção",
  );
  assertNoError(
    await db.from("prospecting_settings").delete().eq("organization_id", org),
    "limpar chave de busca",
  );
}

export async function seed(c: Context) {
  const { db, org, sessao: session, agenteId: agentId, funil: pipeline } = c;
  await clear(c);

  const encrypted = requireValue(
    (await db.rpc("fn_encrypt_oauth", { plaintext: "apify_api_CURSO0FICTICIA0SEM0VALOR0000" })) as {
      data: string | null;
      error: { message: string } | null;
    },
    "cifrar a chave de busca fictícia",
  );
  assertNoError(
    await db
      .from("prospecting_settings")
      .insert({ organization_id: org, credential_encrypted: encrypted }),
    "chave de busca",
  );

  const url = process.env.SUPABASE_DB_URL;
  if (url) {
    const cli = new pg.Client({ connectionString: requireLocalDatabase(url) });
    await cli.connect();
    try {
      const r = await cli.query(
        "update public.organizations set settings = coalesce(settings, '{}'::jsonb) - 'prospecting_personalization' where id = $1",
        [org],
      );
      if (r.rowCount !== 1)
        throw new Error("Postgres direto não corresponde à organização da bancada Supabase");
    } finally {
      await cli.end();
    }
  } else {
    const row = requireValue(
      await db.from("organizations").select("settings").eq("id", org).single(),
      "settings",
    ) as {
      settings: Record<string, unknown> | null;
    };
    const { prospecting_personalization: _empty, ...rest } = row.settings ?? {};
    void _empty;
    assertNoError(
      await db.from("organizations").update({ settings: rest }).eq("id", org),
      "personalização da prospecção",
    );
  }

  const search = (niche: string, local: string) => ({
    name: `${niche} · ${local}`,
    niche: niche,
    location: local,
    limit: 20,
    budget_usd: 1,
    enrich: true,
    assess_website: true,
    generate_preview: true,
  });
  const accounting = search(demo("escritórios de contabilidade"), "Vila Mariana, São Paulo, SP");
  const law = search(demo("escritórios de advocacia"), "Paraíso, São Paulo, SP");
  const DAY = 24 * 60;
  assertNoError(
    await db.from("prospecting_campaigns").insert([
      {
        id: campaignId(1),
        organization_id: org,
        request_id: requestId(1),
        name: accounting.name,
        search: accounting,
        config: {
          agent_id: agentId,
          channel_session_id: session,
          pipeline_id: pipeline.id,
          stage_id: pipeline.etapas[0],
          qualified_stage_id: pipeline.etapas[1],
          instruction: demo(
            "Apresente o programa Empresa Saudável da Clínica Bem Viver: ginástica laboral e avaliação postural para a equipe, feitas no próprio escritório. O objetivo da primeira conversa é saber se a empresa aceita uma visita sem compromisso.",
          ),
          qualification: demo(
            "A pessoa decide ou participa da decisão sobre benefícios da equipe e aceita marcar uma visita ou receber uma proposta.",
          ),
          offers: ["site"],
          daily_limit: 10,
          interval_minutes: 30,
          legal_basis_ref: demo(
            "Avaliação de legítimo interesse nº 03/2026 — prospecção de empresas",
          ),
          funnel_entry: "on_send",
          exit_offer: "second_message",
        },
        status: "paused",
        search_status: "succeeded",
        run_id: "curso-busca-ficticia-1",
        cost_usd: 0.14,
        result_count: 6,
        skipped_count: 3,
        error: null,
        next_send_at: timeAgo(-60),
        created_at: timeAgo(3 * DAY),
        updated_at: timeAgo(2 * DAY),
      },
      {
        id: campaignId(2),
        organization_id: org,
        request_id: requestId(2),
        name: law.name,
        search: law,
        config: null,
        status: "draft",
        search_status: "succeeded",
        run_id: "curso-busca-ficticia-2",
        cost_usd: 0.11,
        result_count: 5,
        skipped_count: 2,
        error: null,
        next_send_at: timeAgo(90),
        created_at: timeAgo(90),
        updated_at: timeAgo(80),
      },
    ]),
    "campanhas de prospecção",
  );

  const rows = COMPANIES.map((e, i) => {
    const verifiedAt = timeAgo(70 + i);
    const verdict =
      e.veredito && e.website ? site(e.veredito, e.website, verifiedAt) : undefined;
    const anchor = verdict ? `${verdict.classification}@${verdict.checked_at}` : "sem-site@derivado";
    return {
      id: companyId(e.n),
      organization_id: org,
      campaign_id: campaignId(e.campanha),
      place_id: `curso-prospeccao-${e.n}`,
      phone: e.telefone,
      status: e.status,
      selected: e.selected,
      error: e.erro ?? null,
      data: {
        key: `curso-prospeccao-${e.n}`,
        name: e.nome,
        phone: e.telefone,
        website: e.website,
        category: demo(e.categoria),
        address: e.endereco,
        maps_url: null,
        rating: e.nota,
        reviews: e.avaliacoes,
        emails: e.emails ?? [],
        socials: e.redes ?? [],
        ...(verdict ? { site: verdict } : {}),
        ...(e.previa
          ? {
              preview: {
                text: demo(e.previa),
                based_on: anchor,
                generated_at: timeAgo(60),
                agent_id: agentId,
              },
            }
          : {}),
      },
      created_at: timeAgo(e.campanha === 1 ? 3 * DAY + i : 85 + i),
      updated_at: timeAgo(60),
    };
  });
  assertNoError(await db.from("prospecting_candidates").insert(rows), "empresas da prospecção");
}
