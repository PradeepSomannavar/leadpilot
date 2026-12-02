import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "",
  AI_GATEWAY_API_KEY: "",
  OPENROUTER_API_KEY: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/ai/cost", () => ({ computeCost: vi.fn(async () => 1) }));
vi.mock("ai", () => ({ generateObject: vi.fn() }));


vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: (v: unknown) => v,
  decryptKey: (c: { ciphertext: unknown }) => String(c.ciphertext),
}));

import { generateObject } from "ai";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { NIVEIS_DE_CLIMA } from "@/lib/ai/decisao/clima";
import { registrarFalha } from "@/lib/ai/decisao/disjuntor";
import { AVISOS_DOS_PEDIDOS } from "@/lib/ai/decisao/pedidos";
import { AVISO_DO_JEV, O_QUE_FAZER_DO_JEV } from "@/lib/ai/decisao/textos";
import { TITULOS_ANTIGOS_DO_AVISO_DO_JEV } from "@/lib/ai/decisao/textos";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { processSentiment } from "@/workers/ai-sentiment-worker";

type Row = Record<string, unknown>;

interface Database {
  [table: string]: Row[] | undefined;
  messages: Row[];
  llm_calls: Row[];
  agent_inbox_items: Row[];
}

let ORG = "";
const MSG = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const CRED_ANTHROPIC = "44444444-4444-4444-8444-444444444444";
const CRED_OPENAI = "55555555-5555-4555-8555-555555555555";

interface Query {
  select(columns?: string, options?: { count?: string; head?: boolean }): Query;
  insert(row: Row | Row[]): Query;
  update(change: Row): Query;
  eq(column: string, value: unknown): Query;
  is(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  not(column: string, operator: string, value: unknown): Query;
  filter(column: string, operator: string, value: unknown): Query;
  gte(column: string, value: unknown): Query;
  order(column: string, options?: { ascending?: boolean }): Query;
  limit(n: number): Query;
  maybeSingle(): Promise<{ data: Row | null; error: null }>;
  single(): Promise<{ data: Row | null; error: null }>;
  then<T>(ok: (v: unknown) => T, failure?: (e: unknown) => T): Promise<T>;
}


const PATTERNS_SCHEMA: Record<string, Row> = { agent_inbox_items: { status: "open" } };

const UNIQUE: Record<string, (a: Row, b: Row) => boolean> = {
  jev_observacoes: (a, b) =>
    a.organization_id === b.organization_id && a.tarefa === b.tarefa && a.message_id === b.message_id,
  agent_inbox_items: (a, b) =>
    String(a.kind).startsWith("jev_") &&
    a.organization_id === b.organization_id &&
    a.kind === b.kind &&
    a.ref_id === b.ref_id,
};

function doAdmin(database: Database, rpcs: Row[]) {
  const from = (table: string): Query => {
    const filters: Array<(l: Row) => boolean> = [];
    let modo: "select" | "insert" | "update" = "select";
    let onlyCount = false;
    let change: Row = {};
    let newValue: Row[] = [];
    let orderLocal: { coluna: string; asc: boolean } | null = null;
    let limitLocal: number | null = null;

    const tableLive = (): Row[] => (database[table] ??= []);
    const filtradas = (): Row[] => {
      let ls = tableLive().filter((l) => filters.every((f) => f(l)));
      if (orderLocal) {
        const { coluna: column, asc } = orderLocal;
        ls = [...ls].sort((a, b) => ((a[column] as never) < (b[column] as never) ? -1 : 1) * (asc ? 1 : -1));
      }
      return limitLocal === null ? ls : ls.slice(0, limitLocal);
    };
    const run = () => {
      if (modo === "insert") {
        const unique = UNIQUE[table];
        if (unique && newValue.some((n) => tableLive().some((l) => unique(l, n)))) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        }
        tableLive().push(...newValue);
        return { data: null, error: null };
      }
      if (modo === "update") {
        for (const l of filtradas()) Object.assign(l, change);
        return { data: null, error: null };
      }
      const ls = filtradas();
      return onlyCount ? { data: null, count: ls.length, error: null } : { data: ls, error: null };
    };

    const c: Query = {
      select: (columnsLocal, options) => {
        if (options?.head === true) onlyCount = true;
        return c;
      },
      insert: (row) => {
        modo = "insert";
        newValue = (Array.isArray(row) ? row : [row]).map((l) => ({ ...PATTERNS_SCHEMA[table], ...l }));
        return c;
      },
      update: (m) => {
        modo = "update";
        change = m;
        return c;
      },
      eq: (col, val) => (filters.push((l) => l[col] === val), c),
      is: (col, val) => (filters.push((l) => (l[col] ?? null) === val), c),
      in: (col, vals) => (filters.push((l) => vals.includes(l[col])), c),
      not: (col, opLocal, val) => (filters.push((l) => (l[col] ?? null) !== val), c),


      filter: (col, op, val) => {
        if (op !== "isdistinct") throw new Error(`filter não emulado: ${op}`);
        return (filters.push((l) => (l[col] ?? null) !== val), c);
      },
      gte: (col, val) => (filters.push((l) => (l[col] as never) >= (val as never)), c),
      order: (col, options) => ((orderLocal = { coluna: col, asc: options?.ascending !== false }), c),
      limit: (n) => ((limitLocal = n), c),
      maybeSingle: () => Promise.resolve({ data: filtradas()[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: filtradas()[0] ?? null, error: null }),
      then: (ok, failure) => Promise.resolve(run()).then(ok, failure),
    };
    return c;
  };

  return {
    from,
    rpc: (name: string, args: Row) => {
      rpcs.push({ nome: name, ...args });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

interface Scenario {

  settings?: Row;
  credenciais?: Row[];
  bindings?: Row[];
}

function buildDatabase(c: Scenario): Database {
  return {
    organizations: [{ id: ORG, status: "active", settings: c.settings ?? {}, locale: "pt-BR" }],
    ai_provider_credentials: c.credenciais ?? [],
    ai_purpose_bindings: c.bindings ?? [],
    messages: [
      {
        id: MSG,
        organization_id: ORG,
        conversation_id: CONV,
        body: "já é a terceira vez que eu peço isso",
        direction: "inbound",
        metadata: {},
      },
    ],


    conversations: [
      { id: CONV, organization_id: ORG, channel_session_id: null, active_ai_agent_id: null, organizations: { status: "active" } },
    ],

    ai_agents: [
      {
        id: "66666666-6666-4666-8666-666666666666",
        organization_id: ORG,
        kind: "mcp_agent",
        is_active: true,
        paused_at: null,
        published_version_id: "77777777-7777-4777-8777-777777777777",
        archived_at: null,
        config: {},
        priority: 0,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    ai_agent_versions: [],
    llm_calls: [],
    agent_inbox_items: [],
  };
}

function credential(id: string, provider: string, key: string): Row {
  return {
    id,
    organization_id: ORG,
    provider,
    is_active: true,
    validated_at: "2026-09-01T00:00:00.000Z",
    created_at: "2026-09-01T00:00:00.000Z",
    api_key_encrypted: key,
    api_key_iv: "iv",
    api_key_tag: "tag",
  };
}

const event = (): EventRow =>
  ({
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    organization_id: ORG,
    entity_id: MSG,
    payload: { message_id: MSG, conversation_id: CONV },
  }) as unknown as EventRow;


async function drenar(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

function pool(database: Database) {
  const ofValue = (t: string) => (database[t] ?? []).filter((l) => l.organization_id === ORG);
  const versionThatExecutes = (agentId: unknown, withoutPaused = false): Row | null => {
    const a = ofValue("ai_agents").find(
      (x) => x.id === agentId && (x.archived_at ?? null) === null && (!withoutPaused || (x.paused_at ?? null) === null),
    );
    return (a && ofValue("ai_agent_versions").find((v) => v.id === a.published_version_id && v.status === "published")) ?? null;
  };
  const routersActive = (session: unknown) => ofValue("ai_routers").filter((r) => r.is_active === true && r.channel_session_id === session);
  const doRouter = (session: unknown) =>
    routersActive(session).flatMap((r) => [
      r.fallback_agent_id,
      ...(database.ai_router_members ?? []).filter((m) => m.router_id === r.id).map((m) => m.agent_id),
    ]);
  const inSession = (session: unknown, withoutPaused = false) =>
    ofValue("ai_agents").filter((a) => versionThatExecutes(a.id, withoutPaused)?.channel_session_id === session).map((a) => a.id);
  return {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes("tem_agente")) {
        const [, session] = params;
        const withoutPaused = sql.replace(/--.*$/gm, "").includes("paused_at is null");
        return {
          rows: [
            {
              tem_agente: inSession(session, withoutPaused).length > 0,
              tem_roteador: doRouter(session).some((id) => versionThatExecutes(id, withoutPaused) !== null),
            },
          ],
        };
      }

      if (sql.includes("media_derived_text")) {
        const [, conversation] = params;
        const ofConversation = ofValue("messages").filter((m) => m.conversation_id === conversation);
        const lastAnswer = ofConversation.map((m) => m.direction).lastIndexOf("outbound");
        return {
          rows: ofConversation
            .slice(lastAnswer + 1)
            .reverse()
            .map((m) => ({ type: "text", body: m.body ?? null, media_url: null, media_storage_path: null, media_derived_text: null })),
        };
      }
      if (sql.includes("handoff_keywords")) {
        const [, session, conversation] = params;
        const ofCampaign = ofValue("campaign_recipients")
          .filter((r) => r.conversation_id === conversation)
          .map((r) => (database.campaigns ?? []).find((c) => c.id === r.campaign_id)?.agent_id);
        const candidates = new Set([...inSession(session), ...doRouter(session), ...ofCampaign]);
        return {
          rows: [...candidates].flatMap((id) => {
            const v = versionThatExecutes(id);
            return v ? [{ handoff_keywords: (v.handoff_keywords as string[] | undefined) ?? [] }] : [];
          }),
        };
      }
      if (sql.includes("force_human")) {
        const [, contact] = params;
        const c = ofValue("contacts").find((x) => x.id === contact);
        const quiet = ofValue("conversations").some(
          (v) => v.contact_id === contact && typeof v.bot_silenced_until === "string" && Date.parse(v.bot_silenced_until) > Date.now(),
        );
        return { rows: c ? [{ handoff: c.force_human === true || quiet }] : [] };
      }
      throw new Error(`consulta inesperada ao Postgres: ${sql.slice(0, 80)}`);
    },
  };
}


async function runLocal(c: Scenario, database: Database = buildDatabase(c)) {
  const rpcs: Row[] = [];
  vi.mocked(createAdminClient).mockReturnValue(
    doAdmin(database, rpcs) as unknown as ReturnType<typeof createAdminClient>,
  );
  vi.mocked(getRequestPool).mockReturnValue(pool(database) as unknown as ReturnType<typeof getRequestPool>);
  const result = await processSentiment(event());
  await drenar();
  return { resultado: result, banco: database, rpcs };
}

beforeEach(() => {
  ORG = randomUUID();
  vi.clearAllMocks();
  vi.mocked(generateObject).mockResolvedValue({
    object: { sentiment_score: 0.2, reasoning_short: "cliente repetindo o pedido" },
    usage: { inputTokens: 40, outputTokens: 12 },
  } as unknown as Awaited<ReturnType<typeof generateObject>>);
});

describe("D12 — the climate runs with the key glued to the screen", () => {
  it("Anthropic key registered in Credentials, empty .env: climate is measured", async () => {
    const { resultado: result, banco: database } = await runLocal({
      settings: { llm: { provider: "anthropic" } },
      credenciais: [credential(CRED_ANTHROPIC, "anthropic", "sk-ant-da-tela")],
    });

    expect(result, `o worker desistiu: ${result.reason ?? "-"}`).toMatchObject({
      skipped: false,
      sentiment_score: 0.2,
    });
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(database.llm_calls).toHaveLength(1);
    expect(database.llm_calls[0]).toMatchObject({
      purpose: "sentiment_classify",
      provider: "anthropic",
      model: "anthropic/claude-haiku-4-5",
      status: "ok",
    });
    expect(database.messages[0]!.metadata).toMatchObject({ sentiment_score: 0.2 });
  });

  it("OpenAI registered in Credentials and chosen in the panel for weather: weather is measured", async () => {
    const { resultado: result, banco: database } = await runLocal({
      settings: { llm: { provider: "openai" } },
      credenciais: [credential(CRED_OPENAI, "openai", "sk-openai-da-tela")],
      bindings: [
        {
          organization_id: ORG,
          purpose: "sentiment_classify",
          provider: "openai",
          credential_id: CRED_OPENAI,
          model_id: "gpt-5.4-nano",
          base_url: null,
          is_enabled: true,
        },
      ],
    });

    expect(result.skipped, `o worker desistiu: ${result.reason ?? "-"}`).toBe(false);
    expect(database.llm_calls[0]).toMatchObject({ provider: "openai", model: "gpt-5.4-nano", status: "ok" });
  });

  it("OpenAI registered in Credentials, WITHOUT model chosen for climate: measures with the organization's standard", async () => {
    const { resultado: result, banco: database } = await runLocal({
      settings: { llm: { provider: "openai", default_model: "gpt-5.6-terra" } },
      credenciais: [credential(CRED_OPENAI, "openai", "sk-openai-da-tela")],
    });

    expect(result.skipped, `o worker desistiu: ${result.reason ?? "-"}`).toBe(false);
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(database.llm_calls[0]).toMatchObject({
      provider: "openai",
      model: "openai/gpt-5.6-terra",
      status: "ok",
    });
  });

  it("OpenAI only in .env, without model chosen for climate: measures with organization standard", async () => {
    envMock.OPENAI_API_KEY = "sk-openai-da-instalacao";
    try {
      const { resultado: result, banco: database } = await runLocal({
        settings: { llm: { provider: "openai", default_model: "gpt-5.6-terra" } },
      });
      expect(result.skipped, `o worker desistiu: ${result.reason ?? "-"}`).toBe(false);
      expect(database.llm_calls[0]).toMatchObject({ provider: "openai", model: "openai/gpt-5.6-terra" });
    } finally {
      envMock.OPENAI_API_KEY = "";
    }
  });

  it("no key anywhere, jumps without calling anyone and without line (control)", async () => {


    const { resultado: result, banco: database } = await runLocal({ settings: { llm: { provider: "anthropic" } } });

    expect(result).toEqual({ skipped: true, reason: "ai_gateway_key_missing" });
    expect(generateObject).not.toHaveBeenCalled();
    expect(database.llm_calls).toHaveLength(0);
  });
});

const CRED_JEV = "66666666-6666-4666-8666-666666666666";
const KEY_JEV = "apikey_dubledeteste0000_0000";
const ACCEPT = { em: "2026-09-23T12:00:00.000Z", por: "77777777-7777-4777-8777-777777777777" };


interface CallToJev {
  url: string;
  autorizacao: string | null;
  corpo: { model: string; state: unknown; questions?: Record<string, unknown> };
}

let callsToJev: CallToJev[] = [];

function answerJev(level: number, template = "jev-1.13.0"): Response {
  return new Response(
    JSON.stringify({
      model: template,
      answers: {
        clima: {
          type: "score",
          score: level,
          confidence: 0.91,
          legend: { "0": "cliente irritado, revoltado ou ameaçando sair" },
          probabilities: { "0": 0.91 },
        },
      },
      usage: { input_tokens: 388, output_tokens: 18 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function providerLocal(responder: (init: RequestInit) => Promise<Response>): void {
  vi.stubGlobal("fetch", async (entry: string | URL, init: RequestInit = {}) => {
    const url = String(entry);

    if (!url.startsWith("https://api.typesafe.ai/")) throw new Error(`egress inesperado: ${url}`);
    callsToJev.push({
      url,
      autorizacao: new Headers(init.headers).get("authorization"),
      corpo: JSON.parse(String(init.body)) as CallToJev["corpo"],
    });
    return responder(init);
  });
}

function jevEnabled(modo: "observacao" | "decide", withIaOfAlways = true): Scenario {
  return {
    settings: { llm: { provider: "anthropic" }, jev: { ligado: true, modo, aceite: ACCEPT } },
    credenciais: [
      credential(CRED_JEV, "typesafe", KEY_JEV),
      ...(withIaOfAlways ? [credential(CRED_ANTHROPIC, "anthropic", "sk-ant-da-tela")] : []),
    ],
  };
}

const rowsJev = (b: Database) => b.llm_calls.filter((l) => l.provider === "typesafe");
const rowsOfIaOfAlways = (b: Database) => b.llm_calls.filter((l) => l.provider !== "typesafe");
const alerts = (rpcs: Row[]) => rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert");

describe("LGPD: the note does not return to an anonymized message during measurement", () => {
  it("read → anonymize → write: metadata continues `{}`", async () => {
    const database = buildDatabase({
      settings: { llm: { provider: "anthropic" } },
      credenciais: [credential(CRED_ANTHROPIC, "anthropic", "sk-ant-da-tela")],
    });
    database.messages[0]!.metadata = { push_name: "Maria Silva" };
    vi.mocked(generateObject).mockImplementationOnce((async () => {
      Object.assign(database.messages[0]!, { body: "[mensagem anonimizada]", metadata: {} });
      return {
        object: { sentiment_score: 0.2, reasoning_short: "cliente repetindo o pedido" },
        usage: { inputTokens: 40, outputTokens: 12 },
      };
    }) as unknown as typeof generateObject);

    await runLocal({}, database);

    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(database.messages[0]!.metadata).not.toHaveProperty("push_name");
  });
});

describe("Jev in the weather worker", () => {
  beforeEach(() => {
    callsToJev = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mode decides: Jev's score counts, the usual AI DOES NOT run, and his line tells the truth", async () => {
    providerLocal(async () => answerJev(0));
    const { resultado: result, banco: database, rpcs } = await runLocal(jevEnabled("decide"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(generateObject, "a IA de sempre rodou com o Jev decidindo").not.toHaveBeenCalled();


    expect(callsToJev).toHaveLength(1);
    expect(callsToJev[0]!.autorizacao).toBe(`Bearer ${KEY_JEV}`);
    expect(callsToJev[0]!.corpo.model).toBe("jev-1.13.0");
    expect(callsToJev[0]!.corpo.state).toBe("já é a terceira vez que eu peço isso");

    expect(database.llm_calls).toHaveLength(1);
    const row = database.llm_calls[0]!;
    expect(row).toMatchObject({
      purpose: "sentiment_classify",
      provider: "typesafe",
      model: "typesafe/jev-1.13.0",
      status: "ok",
      origem_da_escolha: "jev",
      input_tokens: 388,
      output_tokens: 18,
    });

    expect(row.cost_cents as number).toBeCloseTo(0.0016296, 9);
    expect(typeof row.latency_ms).toBe("number");

    expect(database.messages[0]!.metadata).toMatchObject({
      sentiment_score: 0,
      sentiment_engine: "jev",
      sentiment_jev_score: 0,
      sentiment_jev_model: "jev-1.13.0",
    });

    expect(alerts(rpcs)).toHaveLength(1);
    expect(alerts(rpcs)[0]!["p_payload"]).toMatchObject({ sentiment_score: 0, sentiment_engine: "jev" });
  });

  it("Jev scale: reporting the problem does not turn into 'complaining' — no transition to human", async () => {
    const level = NIVEIS_DE_CLIMA.findIndex((text) => text.includes("I got blocked on Uber"));
    expect(level, "a âncora de relato sumiu da escala do Jev").toBeGreaterThanOrEqual(0);
    const note = level / (NIVEIS_DE_CLIMA.length - 1);
    expect(
      note,
      `a âncora de relato vale ${note} e o corte é ${DEFAULT_SENTIMENT_THRESHOLD}: a escala não distingue relato de reclamação`,
    ).toBeGreaterThanOrEqual(DEFAULT_SENTIMENT_THRESHOLD);

    providerLocal(async () => answerJev(level));
    const { resultado: result, banco: database, rpcs } = await runLocal(jevEnabled("decide"));

    expect(result, `o worker desistiu: ${result.reason ?? "-"}`).toMatchObject({
      skipped: false,
      sentiment_score: note,
    });
    expect(generateObject, "a IA de sempre não roda com o Jev decidindo").not.toHaveBeenCalled();
    expect(
      alerts(rpcs),
      `o relato do problema foi cortado em ${note} contra o limiar ${DEFAULT_SENTIMENT_THRESHOLD} e a conversa passou para uma pessoa`,
    ).toHaveLength(0);
    expect(database.messages[0]!.metadata).toMatchObject({
      sentiment_score: note,
      sentiment_engine: "jev",
      sentiment_threshold: DEFAULT_SENTIMENT_THRESHOLD,
    });
  });

  it("Jev's scale: dissatisfaction WITH SERVICE continues to trigger passage", async () => {


    const level = NIVEIS_DE_CLIMA.findIndex((text) => text.toLowerCase().includes("dissatisfied with the service"));
    expect(level, "a âncora de insatisfação sumiu da escala do Jev").toBeGreaterThanOrEqual(0);
    const note = level / (NIVEIS_DE_CLIMA.length - 1);
    expect(note).toBeLessThan(DEFAULT_SENTIMENT_THRESHOLD);

    providerLocal(async () => answerJev(level));
    const { resultado: result, rpcs } = await runLocal(jevEnabled("decide"));

    expect(result, `o worker desistiu: ${result.reason ?? "-"}`).toMatchObject({
      skipped: false,
      sentiment_score: note,
    });
    expect(alerts(rpcs), "um cliente insatisfeito com o atendimento deixou de ser avisado").toHaveLength(1);
    expect(alerts(rpcs)[0]!["p_payload"]).toMatchObject({ sentiment_score: note, sentiment_engine: "jev" });
  });

  it("writes in the message the threshold per agent used in the decision, and the default when the agent does not have its", async () => {
    const scenario = jevEnabled("decide");

    const withAgent = buildDatabase(scenario);
    withAgent.ai_agents![0]!.config = { sentiment_threshold: 0.1 };
    providerLocal(async () => answerJev(0));
    const first = await runLocal(scenario, withAgent);
    expect(first.resultado, `o worker desistiu: ${first.resultado.reason ?? "-"}`).toMatchObject({
      skipped: false,
      sentiment_score: 0,
    });
    expect(
      first.banco.messages[0]!.metadata,
      "a mensagem não guarda o limiar com o qual foi cortada — a concordância volta a medir contra o fixo",
    ).toMatchObject({ sentiment_threshold: 0.1 });

    expect(alerts(first.rpcs)[0]!["p_metadata"]).toMatchObject({ threshold: 0.1 });


    const pattern = buildDatabase(scenario);
    const second = await runLocal(scenario, pattern);
    expect(second.resultado, `o worker desistiu: ${second.resultado.reason ?? "-"}`).toMatchObject({ skipped: false });
    expect(second.banco.messages[0]!.metadata).toMatchObject({
      sentiment_threshold: DEFAULT_SENTIMENT_THRESHOLD,
    });
  });

  it("observation mode: both measure, the usual AI decides, the two notes are saved", async () => {


    providerLocal(async () => answerJev(4));
    const { resultado: result, banco: database, rpcs } = await runLocal(jevEnabled("observacao"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(database.messages[0]!.metadata).toMatchObject({
      sentiment_score: 0.2,
      sentiment_engine: "llm",
      sentiment_jev_score: 1,
      sentiment_jev_model: "jev-1.13.0",
    });
    expect(rowsJev(database)).toHaveLength(1);

    expect(rowsJev(database)[0]).toMatchObject({ status: "ok", origem_da_escolha: "jev_observacao" });
    expect(rowsOfIaOfAlways(database)).toHaveLength(1);
    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ status: "ok", origem_da_escolha: null });
    expect(alerts(rpcs)[0]!["p_payload"]).toMatchObject({ sentiment_engine: "llm" });
  });

  it("Jev falls into the net: the usual AI measures in his place, without error line and without warning", async () => {
    providerLocal(async () => {
      throw new TypeError("fetch failed");
    });
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(callsToJev).toHaveLength(1);
    expect(rowsJev(database), "falha que a reserva cobriu não é erro para quem opera").toHaveLength(0);
    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ status: "ok", origem_da_escolha: "reserva_do_jev" });
    expect(database.messages[0]!.metadata).toMatchObject({ sentiment_engine: "llm" });
    expect(database.messages[0]!.metadata).not.toHaveProperty("sentiment_jev_score");
    expect(database.agent_inbox_items, "queda de rede passa sozinha — não pede ação").toHaveLength(0);
  });

  it("key refused: the reservation measures and ONE notice opens in the Central, no matter how many messages arrive", async () => {
    providerLocal(async () => new Response(JSON.stringify({ detail: { error_type: "authentication_error" } }), { status: 401 }));
    const scenario = jevEnabled("decide");
    const firstLocal = await runLocal(scenario);
    const secondLocal = await runLocal(scenario, firstLocal.banco);

    expect(secondLocal.resultado).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(callsToJev).toHaveLength(2);
    const notices = secondLocal.banco.agent_inbox_items;
    expect(notices, "dedupe pelo título aberto").toHaveLength(1);
    expect(notices[0]).toMatchObject({
      organization_id: ORG,
      kind: "other",
      severity: "warn",
      title: AVISO_DO_JEV.titulo,
    });
    expect(notices[0]!.body).toContain(O_QUE_FAZER_DO_JEV.jev_credencial_invalida);
    expect(notices[0]!.body).toContain(AVISO_DO_JEV.comReserva);
    expect(rowsJev(secondLocal.banco)).toHaveLength(0);
    expect(rowsOfIaOfAlways(secondLocal.banco).map((l) => l.origem_da_escolha)).toEqual([
      "reserva_do_jev",
      "reserva_do_jev",
    ]);
  });

  it("without language AI, Jev decides even in observation mode", async () => {
    providerLocal(async () => answerJev(2));
    const { resultado: result, banco: database } = await runLocal(jevEnabled("observacao", false));

    expect(result).toEqual({ skipped: false, sentiment_score: 0.5 });
    expect(generateObject).not.toHaveBeenCalled();
    expect(database.llm_calls).toHaveLength(1);
    expect(database.llm_calls[0]).toMatchObject({ provider: "typesafe", status: "ok" });
    expect(database.messages[0]!.metadata).toMatchObject({ sentiment_engine: "jev", sentiment_score: 0.5 });
  });

  it("the saved version is the one the supplier returned, not the one the system fixed", async () => {


    providerLocal(async () => answerJev(0, "jev-1.14.0"));
    const { banco: database } = await runLocal(jevEnabled("decide"));

    expect(callsToJev[0]!.corpo.model, "o pedido continua com a versão fixada").toBe("jev-1.13.0");
    expect(database.llm_calls).toHaveLength(1);

    expect(database.llm_calls[0]).toMatchObject({ model: "typesafe/jev-1.14.0", cost_cents: null });
    expect(database.messages[0]!.metadata).toMatchObject({ sentiment_jev_model: "jev-1.14.0" });
  });

  it("observation with the always falling AI: Jev's grade counts, instead of no one being called", async () => {
    vi.mocked(generateObject).mockRejectedValue(new Error("Overloaded"));
    providerLocal(async () => answerJev(0));
    const { resultado: result, banco: database, rpcs } = await runLocal(jevEnabled("observacao"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(generateObject).toHaveBeenCalledTimes(1);

    expect(rowsJev(database)[0]).toMatchObject({ status: "ok", origem_da_escolha: "jev" });
    expect(rowsOfIaOfAlways(database)[0], "a falha da IA de sempre segue visível em Execuções").toMatchObject({
      status: "erro",

      origem_da_escolha: "jev_cobriu",
    });
    expect(database.messages[0]!.metadata).toMatchObject({ sentiment_score: 0, sentiment_engine: "jev" });
    expect(alerts(rpcs)[0]!["p_payload"]).toMatchObject({ sentiment_score: 0, sentiment_engine: "jev" });
  });

  it("without language AI and the circuit breaker open: nothing comes out, and the reason is Jev's, not 'missing key'", async () => {
    providerLocal(async () => answerJev(0));
    registrarFalha(ORG, "limite_de_taxa", Date.now());
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide", false));

    expect(result).toEqual({ skipped: true, reason: "jev_disjuntor_aberto" });
    expect(callsToJev).toHaveLength(0);
    expect(database.llm_calls).toHaveLength(0);
  });

  it("without language AI and Jev refusing: error line with its own code and critical warning", async () => {

    providerLocal(async () => new Response("{}", { status: 402 }));
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide", false));

    expect(result).toEqual({ skipped: true, reason: "jev_falhou_sem_reserva" });
    expect(database.llm_calls).toHaveLength(1);
    expect(database.llm_calls[0]).toMatchObject({
      provider: "typesafe",
      model: "typesafe/jev-1.13.0",
      status: "erro",
      error_code: "jev_sem_credito",
      origem_da_escolha: "jev",
      cost_cents: 0,
    });
    expect(database.agent_inbox_items).toHaveLength(1);
    expect(database.agent_inbox_items[0]).toMatchObject({ severity: "critical" });
    expect(database.agent_inbox_items[0]!.body).toContain(AVISO_DO_JEV.semReserva);
  });

  it("Jev disconnected: no calls to the supplier and no lines from him, even with the key registered", async () => {
    providerLocal(async () => answerJev(0));
    const scenario = jevEnabled("decide");
    scenario.settings = { llm: { provider: "anthropic" }, jev: { ligado: false, modo: "decide", aceite: ACCEPT } };
    const { resultado: result, banco: database } = await runLocal(scenario);

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(callsToJev).toHaveLength(0);
    expect(rowsJev(database)).toHaveLength(0);

    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ status: "ok", origem_da_escolha: null });
  });

  it("open circuit breaker: the question does not come out and the usual AI measures as a backup", async () => {
    providerLocal(async () => answerJev(0));
    registrarFalha(ORG, "limite_de_taxa", Date.now());
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(callsToJev).toHaveLength(0);
    expect(rowsJev(database)).toHaveLength(0);
    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ origem_da_escolha: "reserva_do_jev" });
  });

  it("slow supplier: ceiling cuts off in ~1.5s and reserve takes over", async () => {

    providerLocal(
      (init) =>
        new Promise<Response>((okLocal, failure) => {
          init.signal?.addEventListener("abort", () => failure(new DOMException("abortado", "AbortError")));
        }),
    );
    const start = performance.now();
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide"));
    const duration = performance.now() - start;

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(duration, "o worker esperou o fornecedor além do teto").toBeLessThan(2_000);
    expect(duration, "cortou antes do teto — então não foi o teto que cortou").toBeGreaterThanOrEqual(1_400);
    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ origem_da_escolha: "reserva_do_jev" });
  });
});



describe("Jev's warning at Central", () => {
  beforeEach(() => {
    callsToJev = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const refusal402 = async () => new Response("{}", { status: 402 });

  it("the reserve exists but ALSO drops: the warning is critical and does not state that it measures", async () => {
    vi.mocked(generateObject).mockRejectedValue(new Error("Overloaded"));
    providerLocal(refusal402);
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide"));

    expect(result).toEqual({ skipped: true, reason: "classify_failed" });
    expect(database.agent_inbox_items).toHaveLength(1);
    expect(database.agent_inbox_items[0]).toMatchObject({ severity: "critical" });
    expect(database.agent_inbox_items[0]!.body).toContain(AVISO_DO_JEV.semReserva);
    expect(database.agent_inbox_items[0]!.body).not.toContain(AVISO_DO_JEV.comReserva);

    expect(rowsOfIaOfAlways(database)[0]).toMatchObject({ status: "erro", origem_da_escolha: null });
  });

  it("the open warning accompanies the outcome: covered becomes critical when the reserve disappears", async () => {
    providerLocal(async () => new Response(JSON.stringify({ detail: { error_type: "authentication_error" } }), { status: 401 }));
    const scenario = jevEnabled("decide");
    const firstLocal = await runLocal(scenario);
    expect(firstLocal.banco.agent_inbox_items[0]).toMatchObject({ severity: "warn" });


    vi.mocked(generateObject).mockRejectedValue(new Error("Overloaded"));
    providerLocal(refusal402);
    const secondLocal = await runLocal(scenario, firstLocal.banco);
    expect(secondLocal.banco.agent_inbox_items).toHaveLength(1);
    expect(secondLocal.banco.agent_inbox_items[0]).toMatchObject({ severity: "critical", status: "open" });
    expect(secondLocal.banco.agent_inbox_items[0]!.body).toContain(O_QUE_FAZER_DO_JEV.jev_sem_credito);
    expect(secondLocal.banco.agent_inbox_items[0]!.body).toContain(AVISO_DO_JEV.semReserva);
  });

  it("Jev measures again: the open warning closes by itself", async () => {
    providerLocal(refusal402);
    const scenario = jevEnabled("decide");
    const firstLocal = await runLocal(scenario);
    expect(firstLocal.banco.agent_inbox_items[0]).toMatchObject({ status: "open" });

    providerLocal(async () => answerJev(4));
    const secondLocal = await runLocal(scenario, firstLocal.banco);
    expect(secondLocal.resultado).toEqual({ skipped: false, sentiment_score: 1 });
    expect(secondLocal.banco.agent_inbox_items).toHaveLength(1);
    expect(secondLocal.banco.agent_inbox_items[0]).toMatchObject({ status: "resolved" });


    expect(secondLocal.banco.agent_inbox_items[0]!.resolved_at).toEqual(expect.any(String));
  });

  const outDoAr = async () => new Response("{}", { status: 503 });
  function failuresPrevious(n: number): void {
    const agoTenMinutes = Date.now() - 10 * 60_000;
    for (let i = 0; i < n; i++) registrarFalha(ORG, "provedor_indisponivel", agoTenMinutes);
  }

  it("without language AI, the 4th failure in a row that passes alone still does not warn (control)", async () => {
    providerLocal(outDoAr);
    failuresPrevious(3);
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide", false));

    expect(callsToJev, "a 4ª tentativa saiu").toHaveLength(1);
    expect(result).toEqual({ skipped: true, reason: "jev_falhou_sem_reserva" });
    expect(database.agent_inbox_items).toHaveLength(0);
  });

  it("without language AI, the 5th failure in a row opens ONE critical warning — and it closes when Jev comes back", async () => {
    providerLocal(outDoAr);
    failuresPrevious(4);
    const scenario = jevEnabled("decide", false);
    const firstLocal = await runLocal(scenario);

    expect(callsToJev).toHaveLength(1);
    expect(firstLocal.banco.agent_inbox_items).toHaveLength(1);
    const notice = firstLocal.banco.agent_inbox_items[0]!;
    expect(notice).toMatchObject({ title: AVISO_DO_JEV.titulo, severity: "critical", status: "open" });
    expect(notice.body).toContain(O_QUE_FAZER_DO_JEV.jev_provedor_indisponivel);
    expect(notice.body).toContain(AVISO_DO_JEV.semReserva);
    expect(notice.body).toContain(AVISO_DO_JEV.quedaSustentada);
    expect(notice.body).toContain(AVISO_DO_JEV.rearme);


    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 6 * 60_000);
      providerLocal(async () => answerJev(4));
      const secondLocal = await runLocal(scenario, firstLocal.banco);
      expect(secondLocal.resultado).toEqual({ skipped: false, sentiment_score: 1 });
      expect(secondLocal.banco.agent_inbox_items).toHaveLength(1);
      expect(secondLocal.banco.agent_inbox_items[0]).toMatchObject({ status: "resolved" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("With language AI, Jev's fall doesn't warn: the reserve measures in his place", async () => {
    providerLocal(outDoAr);
    failuresPrevious(4);
    const { resultado: result, banco: database } = await runLocal(jevEnabled("decide"));

    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(database.agent_inbox_items).toHaveLength(0);
  });

});

describe("Jev per task in the weather worker", () => {
  beforeEach(() => {
    callsToJev = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const withTask = (modo: "observacao" | "decide", state: string): Scenario => {
    const c = jevEnabled(modo);
    const jev = (c.settings as { jev: Row }).jev;
    return { ...c, settings: { ...c.settings, jev: { ...jev, tarefas: { clima: { estado: state } } } } };
  };

  it("recorded climate deciding to win the observation `modo`: Jev's score counts", async () => {
    providerLocal(async () => answerJev(0));
    const { resultado: result } = await runLocal(withTask("observacao", "decidindo"));
    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(generateObject).not.toHaveBeenCalled();
  });

  it("climate off with the switch on: nothing comes out for Jev, the usual AI measures", async () => {
    providerLocal(async () => answerJev(0));
    const { resultado: result, banco: database } = await runLocal(withTask("decide", "desligada"));
    expect(callsToJev).toHaveLength(0);
    expect(result).toEqual({ skipped: false, sentiment_score: 0.2 });
    expect(rowsJev(database)).toHaveLength(0);
  });

  it("climate off and without AI as usual: no one measures it, like with Jev off", async () => {
    providerLocal(async () => answerJev(0));
    const c = withTask("decide", "desligada");
    const { resultado: result } = await runLocal({ ...c, credenciais: c.credenciais!.filter((l) => l.provider === "typesafe") });
    expect(callsToJev).toHaveLength(0);
    expect(result).toEqual({ skipped: true, reason: "ai_gateway_key_missing" });
  });
});

const AGENT = "88888888-8888-4888-8888-888888888888";
const VERSION = "99999999-9999-4999-8999-999999999999";
const CONTACT = "abababab-abab-4bab-8bab-abababababab";

const SESSION = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
const OTHER_NUMBER = "efefefef-efef-4fef-8fef-efefefefefef";
const PHRASE_NATURAL = "quero falar com alguém de verdade aí, não com robô";


function agent(id: string, version: string, over: { sessao?: string; palavras?: string[] } & Row = {}): [Row, Row] {
  const { sessao: session = SESSION, palavras: words = [], ...doAgent } = over;
  return [
    {
      id,
      organization_id: ORG,
      kind: "mcp_agent",
      is_active: true,
      paused_at: null,
      published_version_id: version,
      archived_at: null,
      priority: 0,
      created_at: "2026-09-01T00:00:00.000Z",
      config: {},
      ...doAgent,
    },
    { id: version, organization_id: ORG, status: "published", channel_session_id: session, handoff_keywords: words },
  ];
}


function withAgentInAr(
  c: Scenario,
  over: { corpo?: string; palavras?: string[]; contato?: Row; conversa?: Row; agente?: Row; sessaoDoAgente?: string } = {},
): Database {
  const database = buildDatabase(c);
  database.messages[0]!.body = over.corpo ?? PHRASE_NATURAL;
  database.conversations = [
    {
      id: CONV,
      organization_id: ORG,
      channel_session_id: SESSION,
      active_ai_agent_id: null,
      contact_id: CONTACT,
      is_group: false,
      status: "open",
      assigned_to_user_id: null,
      bot_silenced_until: null,
      last_handoff_at: null,


      organizations: { status: "active" },
      ...over.conversa,
    },
  ];
  database.contacts = [{ id: CONTACT, organization_id: ORG, is_blocked: false, ...over.contato }];
  const [a, v] = agent(AGENT, VERSION, { sessao: over.sessaoDoAgente, palavras: over.palavras, ...over.agente });
  database.ai_agents = [a];
  database.ai_agent_versions = [v];
  return database;
}

let seqOfMessage = 0;

function message(direction: "inbound" | "outbound", body: string): Row {
  seqOfMessage += 1;
  return {
    id: `a0a0a0a0-0000-4000-8000-${String(seqOfMessage).padStart(12, "0")}`,
    organization_id: ORG,
    conversation_id: CONV,
    body,
    direction,
    metadata: {},
  };
}


function answerByQuestion(noul: Record<string, number>, level = 3) {
  return async (init: RequestInit): Promise<Response> => {
    const questions = (JSON.parse(String(init.body)) as { questions: Record<string, unknown> }).questions;
    const answers: Record<string, unknown> = {};
    if ("clima" in questions) {
      answers.clima = { type: "score", score: level, confidence: 0.9, legend: {}, probabilities: { [String(level)]: 0.9 } };
    }
    for (const id of ["humano", "opt_out"]) {
      if (id in questions) answers[id] = { type: "noul", noul: noul[id] ?? 0.1 };
    }
    return new Response(JSON.stringify({ model: "jev-1.13.0", answers, usage: { input_tokens: 400, output_tokens: 2 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

const questionsOfOrders = () =>
  callsToJev.filter((c) => !("clima" in (c.corpo.questions ?? {}))).map((c) => Object.keys(c.corpo.questions ?? {}));
const doClimate = () => callsToJev.filter((c) => "clima" in (c.corpo.questions ?? {}));


function withOrders(tasks: Record<string, string>, modo: "observacao" | "decide" = "decide"): Scenario {
  const c = jevEnabled(modo);
  const jev = (c.settings as { jev: Row }).jev;
  return {
    ...c,
    settings: {
      ...c.settings,
      jev: { ...jev, tarefas: Object.fromEntries(Object.entries(tasks).map(([id, state]) => [id, { estado: state }])) },
    },
  };
}

describe("customer requests in the weather worker", () => {
  beforeEach(() => {
    callsToJev = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("natural phrase, agent on the air: requests go on a PROPER call, and the atmosphere remains the same", async () => {
    providerLocal(answerByQuestion({ humano: 0.97, opt_out: 0.03 }, 0));
    const scenario = jevEnabled("decide");
    const { resultado: result, banco: database, rpcs } = await runLocal(scenario, withAgentInAr(scenario));


    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(doClimate()).toHaveLength(1);
    expect(Object.keys(doClimate()[0]!.corpo.questions!)).toEqual(["clima"]);
    expect(alerts(rpcs)).toHaveLength(1);

    expect(questionsOfOrders()).toEqual([["humano", "opt_out"]]);
    const ofOrders = callsToJev.find((c) => !("clima" in (c.corpo.questions ?? {})))!;
    expect(ofOrders.corpo.state).toBe(PHRASE_NATURAL);

    expect(database.jev_observacoes).toEqual([
      expect.objectContaining({
        organization_id: ORG,
        tarefa: "humano",
        estado: "observando",
        conversation_id: CONV,
        message_id: MSG,
        rotulo_jev: "sim",
        probabilidade_jev: 0.97,
        rotulo_atual: "nao",
      }),
      expect.objectContaining({ tarefa: "opt_out", rotulo_jev: "nao", rotulo_atual: "nao" }),
    ]);
    expect(rowsJev(database).map((l) => l.purpose).sort()).toEqual(["jev_pedidos", "sentiment_classify"]);
    expect(rowsJev(database).find((l) => l.purpose === "jev_pedidos")).toMatchObject({
      agent_id: AGENT,
      contact_id: CONTACT,
      origem_da_escolha: "jev_observacao",
      status: "ok",
    });

    expect(database.contacts).toEqual([{ id: CONTACT, organization_id: ORG, is_blocked: false }]);
    expect(database.conversations![0]).toMatchObject({ bot_silenced_until: null, assigned_to_user_id: null, last_handoff_at: null });
  });

  it("the unsubscribe rule stuck ('leave me alone'): neither of them leaves — during the turn, she also passes on the conversation", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    await runLocal(scenario, withAgentInAr(scenario, { corpo: "me deixa em paz" }));
    expect(questionsOfOrders()).toEqual([]);
    expect(doClimate(), "o clima segue medindo (controle)").toHaveLength(1);
  });

  it("the person rule has taken effect ('I want to speak to an attendant'): only the rule to stop receiving comes out", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    await runLocal(scenario, withAgentInAr(scenario, { corpo: "quero falar com um atendente" }));
    expect(questionsOfOrders()).toEqual([["opt_out"]]);
  });

  it("the agent's pass word (as the shift reads it) caught: the person question DOES NOT come out", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");

    await runLocal(scenario, withAgentInAr(scenario, { corpo: "chama o gerente por favor", palavras: [" Gerente "] }));
    expect(questionsOfOrders()).toEqual([["opt_out"]]);
  });

  it.each([
    ["do membro do roteador do número", "gerente", "chama o gerente por favor"],
    ["do agente da campanha que criou a conversa", "dono", "quero falar com o dono"],
  ])("the passage word %s caught: the person's question DOES NOT come out", async (who, word, bodyLocal) => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario, { corpo: bodyLocal });
    const [other, versionDoOther] = agent("12121212-1212-4212-8212-121212121212", "13131313-1313-4313-8313-131313131313", {
      sessao: OTHER_NUMBER,
      palavras: [word],
    });
    database.ai_agents!.push(other);
    database.ai_agent_versions!.push(versionDoOther);
    if (who.includes("roteador")) {
      database.ai_routers = [{ id: "r-1", organization_id: ORG, is_active: true, channel_session_id: SESSION, fallback_agent_id: null }];
      database.ai_router_members = [{ router_id: "r-1", organization_id: ORG, agent_id: other.id }];
    } else {
      database.campaigns = [{ id: "camp-1", organization_id: ORG, agent_id: other.id }];
      database.campaign_recipients = [{ organization_id: ORG, campaign_id: "camp-1", conversation_id: CONV }];
    }
    await runLocal(scenario, database);
    expect(questionsOfOrders()).toEqual([["opt_out"]]);
  });

  it("the rule caught them both: no call of orders", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    await runLocal(scenario, withAgentInAr(scenario, { corpo: "me deixa em paz, quero falar com um atendente" }));
    expect(questionsOfOrders()).toEqual([]);
    expect(doClimate(), "o clima segue medindo (controle)").toHaveLength(1);
  });

  it.each([
    ["contato bloqueado", { contato: { is_blocked: true } }],
    ["pessoa no comando da conversa", { conversa: { assignee_kind: "user" }, vetoDaElegibilidade: true }],
    ["conversa silenciada", { conversa: { bot_silenced_until: "2999-01-01T00:00:00.000Z" }, vetoDaElegibilidade: true }],
    ["contato passado para uma pessoa", { conversa: { contacts: { force_human: true } }, vetoDaElegibilidade: true }],
    ["conversa de grupo", { conversa: { is_group: true } }],
    ["agente pausado pela tela (a versão segue publicada)", { agente: { paused_at: "2026-09-20T00:00:00.000Z" } }],
    ["agente despublicado", { agente: { published_version_id: null } }],
    ["agente arquivado", { agente: { archived_at: "2026-09-20T00:00:00.000Z" } }],
    ["o único agente publicado em OUTRO número", { sessaoDoAgente: OTHER_NUMBER }],
    ["conversa sem número", { conversa: { channel_session_id: null } }],

    ["empresa suspensa", { conversa: { organizations: { status: "suspended" } }, vetoDaElegibilidade: true }],
  ])("%s: the shift would not rotate, and orders are not asked", async (caseValue, over) => {
    providerLocal(answerByQuestion({ humano: 0.99 }));
    const scenario = jevEnabled("decide");
    const { banco: database } = await runLocal(scenario, withAgentInAr(scenario, over));
    expect(questionsOfOrders()).toEqual([]);
    const withoutEffect = "agente" in over || "vetoDaElegibilidade" in over;
    expect(doClimate(), "o clima mede só quando o alerta teria efeito").toHaveLength(withoutEffect ? 0 : 1);
    expect(database.jev_observacoes ?? []).toEqual([]);
  });

  it("another conversation from the SAME contact is with a person (silent robot): requests are not asked", async () => {
    providerLocal(answerByQuestion({ humano: 0.99 }));
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario);
    database.conversations!.push({
      id: "44444444-0000-4000-8000-000000000044",
      organization_id: ORG,
      channel_session_id: OTHER_NUMBER,
      contact_id: CONTACT,
      bot_silenced_until: "2999-01-01T00:00:00.000Z",
    });
    await runLocal(scenario, database);
    expect(questionsOfOrders()).toEqual([]);
    expect(doClimate(), "o clima segue medindo (controle)").toHaveLength(1);
  });

  it("router on the number, with the member published on another number and no agent resolved: requests ARE queried", async () => {
    providerLocal(answerByQuestion({ humano: 0.97 }));
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario, { sessaoDoAgente: OTHER_NUMBER });
    const [other, versionDoOther] = agent("14141414-1414-4414-8414-141414141414", "15151515-1515-4515-8515-151515151515", {
      sessao: OTHER_NUMBER,
    });
    database.ai_agents!.push(other);
    database.ai_agent_versions!.push(versionDoOther);
    database.ai_routers = [{ id: "r-2", organization_id: ORG, is_active: true, channel_session_id: SESSION, fallback_agent_id: null }];
    database.ai_router_members = [{ router_id: "r-2", organization_id: ORG, agent_id: AGENT }];
    await runLocal(scenario, database);
    expect(questionsOfOrders()).toEqual([["humano", "opt_out"]]);
  });

  it.each(["membro", "fallback"] as const)(
    "the number router's %s paused by the screen, and no one else: requests are not asked",
    async (role) => {
      providerLocal(answerByQuestion({ humano: 0.99 }));
      const scenario = jevEnabled("decide");
      const database = withAgentInAr(scenario, { sessaoDoAgente: OTHER_NUMBER });
      const [paused, versionDoPaused] = agent("16161616-1616-4616-8616-161616161616", "17171717-1717-4717-8717-171717171717", {
        sessao: OTHER_NUMBER,
        paused_at: "2026-09-20T00:00:00.000Z",
      });
      database.ai_agents!.push(paused);
      database.ai_agent_versions!.push(versionDoPaused);
      database.ai_routers = [
        { id: "r-3", organization_id: ORG, is_active: true, channel_session_id: SESSION, fallback_agent_id: role === "fallback" ? paused.id : null },
      ];
      database.ai_router_members = role === "membro" ? [{ router_id: "r-3", organization_id: ORG, agent_id: paused.id }] : [];
      const { banco: after } = await runLocal(scenario, database);
      expect(questionsOfOrders()).toEqual([]);
      expect(doClimate(), "o clima segue medindo (controle)").toHaveLength(1);
      expect(after.jev_observacoes ?? []).toEqual([]);
    },
  );

  it("organization with service delegated to an outside system: requests are not asked", async () => {
    providerLocal(answerByQuestion({ humano: 0.99 }));
    const c = jevEnabled("decide");
    const scenario = { ...c, settings: { ...c.settings, ai_dispatch_mode: "external" } };
    const { banco: database } = await runLocal(scenario, withAgentInAr(scenario));
    expect(questionsOfOrders()).toEqual([]);
    expect(doClimate(), "o clima segue medindo (controle)").toHaveLength(1);
    expect(database.jev_observacoes ?? []).toEqual([]);
  });

  it("the burst: the rule took the request in the previous message without a response — the person's question does not come out in this one", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario, { corpo: "por favor, alguém de verdade" });
    database.messages.unshift(message("inbound", "quero falar com um atendente"));
    await runLocal(scenario, database);
    expect(questionsOfOrders()).toEqual([["opt_out"]]);
  });

  it("gust control: with a response from our side between the two, the previous one left the set — the person leaves", async () => {
    providerLocal(answerByQuestion({}));
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario, { corpo: "por favor, alguém de verdade" });
    database.messages.unshift(message("inbound", "quero falar com um atendente"), message("outbound", "Um momento, por favor."));
    await runLocal(scenario, database);
    expect(questionsOfOrders()).toEqual([["humano", "opt_out"]]);
  });

  it("paused atmosphere and without usual AI: requests are asked, and the worker responds as before", async () => {
    providerLocal(answerByQuestion({ humano: 0.95 }));
    const c = jevEnabled("decide", false);
    const jev = (c.settings as { jev: Row }).jev;
    const scenario = { ...c, settings: { ...c.settings, jev: { ...jev, tarefas: { clima: { estado: "desligada" } } } } };
    const { resultado: result, banco: database } = await runLocal(scenario, withAgentInAr(scenario));
    expect(result).toEqual({ skipped: true, reason: "ai_gateway_key_missing" });
    expect(doClimate()).toHaveLength(0);
    expect(questionsOfOrders()).toEqual([["humano", "opt_out"]]);
    expect(database.jev_observacoes!.map((l) => [l.tarefa, l.rotulo_jev])).toEqual([
      ["humano", "sim"],
      ["opt_out", "nao"],
    ]);
  });

  it("the call for orders drops: the weather outcome does not change, and nothing is observed", async () => {
    providerLocal(async (init) =>
      "clima" in (JSON.parse(String(init.body)) as { questions: object }).questions
        ? answerByQuestion({}, 0)(init)
        : new Response("{}", { status: 503 }),
    );
    const scenario = jevEnabled("decide");
    const { resultado: result, banco: database, rpcs } = await runLocal(scenario, withAgentInAr(scenario));
    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(alerts(rpcs)).toHaveLength(1);
    expect(questionsOfOrders()).toEqual([["humano", "opt_out"]]);
    expect(database.jev_observacoes ?? []).toEqual([]);
    expect(rowsJev(database).map((l) => l.purpose)).toEqual(["sentiment_classify"]);
  });

  it("the worker only returns it after recording the requests, even though their call is slower than the weather call", async () => {
    providerLocal(async (init) => {
      const questions = (JSON.parse(String(init.body)) as { questions: object }).questions;
      if (!("clima" in questions)) await new Promise((r) => setTimeout(r, 40));
      return answerByQuestion({ humano: 0.97 }, 0)(init);
    });
    const scenario = jevEnabled("decide");
    const database = withAgentInAr(scenario);
    vi.mocked(createAdminClient).mockReturnValue(
      doAdmin(database, []) as unknown as ReturnType<typeof createAdminClient>,
    );
    vi.mocked(getRequestPool).mockReturnValue(pool(database) as unknown as ReturnType<typeof getRequestPool>);
    const result = await processSentiment(event());
    expect(result).toEqual({ skipped: false, sentiment_score: 0 });
    expect(database.jev_observacoes?.map((l) => l.tarefa)).toEqual(["humano", "opt_out"]);
  });

  it("the mood of this message called a person: the person notice DOES NOT open; the stop receiving opens; the observations are", async () => {
    providerLocal(answerByQuestion({ humano: 0.97, opt_out: 0.96 }, 0));
    const scenario = withOrders({ humano: "decidindo", opt_out: "decidindo" });
    const { banco: database, rpcs } = await runLocal(scenario, withAgentInAr(scenario));
    expect(alerts(rpcs), "o clima chamou uma pessoa (controle)").toHaveLength(1);
    expect(database.agent_inbox_items.map((l) => l.kind)).toEqual(["jev_parar_de_receber"]);
    expect(database.jev_observacoes!.map((l) => [l.tarefa, l.rotulo_jev])).toEqual([
      ["humano", "sim"],
      ["opt_out", "sim"],
    ]);
  });

  it("drain retry on the same message does not reopen the warning someone resolved", async () => {
    providerLocal(answerByQuestion({ humano: 0.97, opt_out: 0.03 }));
    const scenario = withOrders({ humano: "decidindo" });
    const database = withAgentInAr(scenario);
    await runLocal(scenario, database);
    expect(database.agent_inbox_items).toHaveLength(1);
    database.agent_inbox_items[0]!.status = "resolved";

    await runLocal(scenario, database);
    expect(questionsOfOrders(), "perguntou de novo (controle)").toHaveLength(2);
    expect(database.agent_inbox_items).toEqual([expect.objectContaining({ kind: "jev_pedido_de_humano", status: "resolved" })]);
  });

  const RECEIVED_IN = "2026-09-26T10:00:00.000Z";
  const FROMHERE_TWO_HOURS = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  it.each([
    ["passada a uma pessoa depois da mensagem", { last_handoff_at: "2026-09-26T10:00:05.000Z" }, ["jev_parar_de_receber"]],
    ["com o robô calado para sempre ('infinity', o que a passagem grava)", { bot_silenced_until: "infinity" }, ["jev_parar_de_receber"]],
    ["com o robô calado por duas horas (a pausa manual)", { bot_silenced_until: FROMHERE_TWO_HOURS }, ["jev_parar_de_receber"]],
    ["assumida por alguém da equipe", { assigned_to_user_id: "18181818-1818-4818-8818-181818181818" }, ["jev_parar_de_receber"]],
    ["encerrada", { status: "closed" }, []],
    [
      "passada a uma pessoa ANTES da mensagem, e o silêncio já vencido (controle)",
      { last_handoff_at: "2026-09-25T10:00:00.000Z", bot_silenced_until: "2026-09-25T11:00:00.000Z" },
      ["jev_pedido_de_humano", "jev_parar_de_receber"],
    ],
  ] as const)("Notify the team, and the conversation %s while Jev responded: only the notification of the order not yet fulfilled is born", async (caseValue, change, kinds) => {
    const scenario = withOrders({ humano: "decidindo", opt_out: "decidindo" });
    const database = withAgentInAr(scenario);
    database.messages[0]!.created_at = RECEIVED_IN;
    providerLocal(async (init) => {
      const questions = (JSON.parse(String(init.body)) as { questions: object }).questions;
      if (!("clima" in questions)) Object.assign(database.conversations![0]!, change);
      return answerByQuestion({ humano: 0.97, opt_out: 0.96 })(init);
    });
    await runLocal(scenario, database);
    expect(questionsOfOrders(), "os pedidos foram perguntados (controle)").toEqual([["humano", "opt_out"]]);
    expect(database.agent_inbox_items.map((l) => l.kind)).toEqual(kinds);
    expect(database.jev_observacoes!.map((l) => l.rotulo_jev), "a observação fica do mesmo jeito").toEqual(["sim", "sim"]);
  });

  it("Jev off: with the agent in the air, orders don't go out either", async () => {
    providerLocal(answerByQuestion({}));
    const scenario: Scenario = { settings: { llm: { provider: "anthropic" } }, credenciais: jevEnabled("decide").credenciais };
    await runLocal(scenario, withAgentInAr(scenario));
    expect(callsToJev).toHaveLength(0);
  });
});



describe("Jev's warning with the old title", () => {
  beforeEach(() => {
    callsToJev = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const noticeOld = (titulo: string): Row => ({
    organization_id: ORG,
    kind: "other",
    severity: "critical",
    status: "open",
    title: titulo,
    body: "texto da versão anterior",
  });

  it("the title actually changed (otherwise the cases below don't prove anything)", () => {
    expect(TITULOS_ANTIGOS_DO_AVISO_DO_JEV).not.toContain(AVISO_DO_JEV.titulo);
    expect(TITULOS_ANTIGOS_DO_AVISO_DO_JEV.length).toBeGreaterThan(0);
  });


  it("opened with the old title, Jev fails again: it becomes the warning now, without opening a second", async () => {
    providerLocal(async () => new Response("{}", { status: 402 }));
    const scenario = jevEnabled("decide");
    const database = buildDatabase(scenario);
    database.agent_inbox_items.push(noticeOld(TITULOS_ANTIGOS_DO_AVISO_DO_JEV[0]!));
    const { banco: after } = await runLocal(scenario, database);
    expect(after.agent_inbox_items).toHaveLength(1);
    expect(after.agent_inbox_items[0]).toMatchObject({ title: AVISO_DO_JEV.titulo, status: "open" });
  });
});
