import { beforeEach, describe, expect, it, vi } from "vitest";

// ── The CRM world (supabase-js). ──────────────────────────────────────────
interface Card {
  id: string;
  organization_id: string;
  contact_id: string;
  pipeline_id: string;
  status: string;
  custom_fields: Record<string, unknown>;
}

const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "99999999-9999-4999-8999-999999999999";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const PIPELINE_B = "88888888-8888-4888-8888-888888888888";

const inserted: Array<{ tabela: string; linha: Record<string, unknown> }> = [];
const queries: Array<{ tabela: string; filtros: Record<string, unknown> }> = [];

const WORLD = {
  cards: [] as Card[],
  funis: {} as Record<string, Record<string, unknown>>,
  moeda: "BRL",

  respeitarOrganizacao: true,
};

function worldDoCrm() {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      update: () => chain,
      insert: (row: Record<string, unknown>) => {
        inserted.push({ tabela: table, linha: row });
        return Promise.resolve({ data: null, error: null });
      },
      eq: (field: string, value: unknown) => {
        filters[field] = value;
        return chain;
      },
      gt: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => {
        queries.push({ tabela: table, filtros: { ...filters } });
        const orgHome = (row: { organization_id: string }) =>
          !WORLD.respeitarOrganizacao || filters.organization_id === undefined || row.organization_id === filters.organization_id;

        if (table === "conversations") {
          return Promise.resolve({
            data: {
              id: CONVERSATION,
              organization_id: ORG,
              contact_id: CONTACT,
              last_handoff_at: null,
              last_handoff_reason: null,
              last_outbound_at: null,
            },
            error: null,
          });
        }
        if (table === "crm_leads") {
          const card = WORLD.cards.find(
            (c) =>
              orgHome(c) &&
              (filters.id === undefined || c.id === filters.id) &&
              (filters.contact_id === undefined || c.contact_id === filters.contact_id) &&
              (filters.status === undefined || c.status === filters.status),
          );
          return Promise.resolve({ data: card ?? null, error: null });
        }
        if (table === "crm_pipelines") {
          const settings = WORLD.funis[String(filters.id)];
          const doOrg = filters.organization_id === ORG || filters.organization_id === ORG_B;
          return Promise.resolve({ data: settings && doOrg ? { settings } : null, error: null });
        }
        if (table === "organizations") {
          return Promise.resolve({ data: { currency: WORLD.moeda }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
    };
    return chain;
  };
  return {
    from,
    rpc: () => Promise.resolve({ error: null }),
    channel: () => ({ send: async () => undefined }),
    removeChannel: async () => undefined,
  };
}

vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({
  notifyCrmLead: vi.fn(async () => ({ avisado: true })),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decideConversationEligibilityViaSupabase: vi.fn(async () => ({
    permite: true,
    motivo: "autorizado",
    bloqueioPorAllowlist: false,
  })),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => worldDoCrm() }));


vi.mock("@/lib/customer-service/fronteira-server", () => ({ guardServiceEffect: vi.fn(async () => {}) }));
vi.mock("@/lib/escalation/disponibilidade", () => ({
  customerServiceExpectation: vi.fn(async () => ({ frase: "A equipe dará continuidade." })),
}));
vi.mock("@/lib/leads/agent-activity", () => ({ emitAgentActivityForContact: vi.fn(async () => true) }));
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ cancelPendingCronsForLead: vi.fn(async () => {}) }));

import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";
import { applyRequestHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";

function pipelineCard(display: boolean, extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fields: [
      {
        key: "consumo_kwh",
        label: "Consumo (kWh)",
        type: "number",
        ...(display ? { mostrar_no_resumo_da_passagem: true } : {}),
      },
      { key: "valor_da_conta", label: "Valor da conta", type: "currency" },
      ...((extras.fields as unknown[]) ?? []),
    ],
  };
}

function card(over: Partial<Card> = {}): Card {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    organization_id: ORG,
    contact_id: CONTACT,
    pipeline_id: PIPELINE,
    status: "open",
    custom_fields: { consumo_kwh: 320, valor_da_conta: 189.9 },
    ...over,
  };
}

async function orquestrar(entry: Partial<Parameters<typeof triggerHandoff>[0]> = {}) {
  return triggerHandoff({
    conversationId: CONVERSATION,
    organizationId: ORG,
    reason: "requested_human",
    origem: "legado_pedido",
    ...entry,
  });
}

function bodyOfHandoffCrm(): string {
  const insert = inserted.find((i) => i.tabela === "passagens_de_atendimento");
  expect(insert, "a passagem não foi gravada").toBeTruthy();
  return String(insert!.linha.body);
}

describe("CRM orchestrator: the conversation card in the summary", () => {
  beforeEach(() => {
    inserted.length = 0;
    queries.length = 0;
    WORLD.cards = [];
    WORLD.funis = {};
    WORLD.moeda = "BRL";
    WORLD.respeitarOrganizacao = true;
    vi.clearAllMocks();
  });

  it("(b) marked field reaches the summary with the LABEL and value of the card", async () => {
    WORLD.cards = [card()];
    WORLD.funis[PIPELINE] = pipelineCard(true);

    await orquestrar({ leadId: WORLD.cards[0]!.id });

    const body = bodyOfHandoffCrm();
    expect(body).toContain("• Consumo (kWh): 320");
    expect(body).not.toContain("consumo_kwh");

    expect(body).not.toContain("Valor da conta");
  });

  it("(a) option off in all fields = today's summary, entire string", async () => {
    WORLD.cards = [card()];
    WORLD.funis[PIPELINE] = pipelineCard(false);

    await orquestrar({ leadId: WORLD.cards[0]!.id });
    const withCardDisabled = bodyOfHandoffCrm();

    inserted.length = 0;


    await orquestrar();
    const withoutCard = bodyOfHandoffCrm();

    expect(withCardDisabled).toBe(withoutCard);
  });

  it("(f) card from ANOTHER organization does not enter — nor does the funnel there", async () => {
    const alheio = card({ organization_id: ORG_B, pipeline_id: PIPELINE_B, custom_fields: { consumo_kwh: 777 } });
    WORLD.cards = [alheio];
    WORLD.funis[PIPELINE_B] = pipelineCard(true);

    await orquestrar({ leadId: alheio.id });

    expect(bodyOfHandoffCrm()).not.toContain("777");
    expect(bodyOfHandoffCrm()).not.toContain("Consumo (kWh)");


    const searchCard = queries.find((c) => c.tabela === "crm_leads" && c.filtros.id === alheio.id);
    expect(searchCard?.filtros.organization_id).toBe(ORG);
  });

  it("missing leadId does not create card, even with open contact card", async () => {
    WORLD.cards = [card()];
    WORLD.funis[PIPELINE] = pipelineCard(true);

    await orquestrar();

    expect(bodyOfHandoffCrm()).not.toContain("Consumo (kWh)");
    expect(queries.some((c) => c.tabela === "crm_leads")).toBe(false);
  });
});

interface RowCard {
  settings: Record<string, unknown> | null;
  custom_fields: Record<string, unknown>;
  moeda: string | null;
}

const queriesDoEngine: Array<{ sql: string; params: readonly unknown[] }> = [];

function poolWithCards(rows: RowCard[]) {
  return {
    query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
      queriesDoEngine.push({ sql, params });
      if (sql.includes("from crm_leads l")) return { rows: rows, rowCount: rows.length };
      return { rows: [], rowCount: 0 };
    }),
  };
}

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log };

async function passByTool(rows: RowCard[]): Promise<string> {
  await applyRequestHumanHandoff(
    poolWithCards(rows) as never,
    { tenantId: ORG, leadId: CONTACT, conversationId: CONVERSATION },
    {
      conversationSummary: "resumo",
      contextoDoTurno: { checkpoint: null, pendentesDoCliente: ["quero falar com alguém"] },
      avisoAoLead: { avisado: true },
      log: log as never,
    },
    { motivo_codigo: "requested_human" },
  );
  const insert = queriesDoEngine.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
  expect(insert, "a passagem não foi gravada").toBeTruthy();

  return String(insert!.params[8]);
}

describe("conversation engine: the conversation card in the summary", () => {
  beforeEach(() => {
    queriesDoEngine.length = 0;
    vi.clearAllMocks();
  });

  it("(b) marked field arrives in the briefing with label and value", async () => {
    const body = await passByTool([
      { settings: pipelineCard(true), custom_fields: { consumo_kwh: 320 }, moeda: "BRL" },
    ]);
    expect(body).toContain("• Consumo (kWh): 320");
    expect(body).not.toContain("consumo_kwh");
  });

  it("(d) two open cards: use the conversation card and NEVER add the two together", async () => {


    const body = await passByTool([
      { settings: pipelineCard(true), custom_fields: { consumo_kwh: 320 }, moeda: "BRL" },
      { settings: pipelineCard(true), custom_fields: { consumo_kwh: 480 }, moeda: "BRL" },
    ]);
    expect(body).toContain("• Consumo (kWh): 320");
    expect(body).not.toContain("480");
    expect(body).not.toContain("800");


    const search = queriesDoEngine.find((c) => c.sql.includes("from crm_leads l"));
    expect(search?.sql).toMatch(/order by l\.updated_at desc/);
    expect(search?.sql).toMatch(/limit 1/);
    expect(search?.params).toEqual([ORG, CONTACT]);
  });

  it("(a) all off = today's summary, entire string", async () => {
    const withCardDisabled = await passByTool([
      { settings: pipelineCard(false), custom_fields: { consumo_kwh: 320 }, moeda: "BRL" },
    ]);
    queriesDoEngine.length = 0;
    const withoutCard = await passByTool([]);
    expect(withCardDisabled).toBe(withoutCard);
  });

  it("(c) marked and empty field does not appear", async () => {
    const body = await passByTool([
      { settings: pipelineCard(true), custom_fields: { consumo_kwh: "" }, moeda: "BRL" },
    ]);
    expect(body).not.toContain("Consumo (kWh)");
  });

  it("(f) the reading of the card is scoped by the organization of the passage", async () => {
    await passByTool([{ settings: pipelineCard(true), custom_fields: { consumo_kwh: 320 }, moeda: "BRL" }]);
    const search = queriesDoEngine.find((c) => c.sql.includes("from crm_leads l"));
    expect(search?.params[0]).toBe(ORG);
    expect(search?.sql).toContain("l.organization_id = $1");
  });
});
