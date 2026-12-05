import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));


vi.mock("@/lib/campanhas/origem-do-lead", () => ({
  conversationCampaignOrigin: vi.fn(async () => null),
  originMarker: vi.fn(() => ({ source: "campanha", source_metadata: {} })),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import {
  decideBasedOnSale,
  daysSince,
  motivoDaVolta,
  type PreviousSale,
} from "@/lib/leads/cliente-pela-venda";
import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";
import { formatValorDoNegocio } from "@/lib/money";
import { regrasDeCliente } from "@/lib/schemas/settings";

const VALUE = formatValorDoNegocio(120_000, "BRL");

const ORG = "org-1";
const CONTACT = "contato-1";
const CONVERSATION = "conv-1";

const PIPELINE_PATTERN = "funil-entrada";
const PIPELINE_CUSTOMERS = "funil-clientes";


const CONTACT_BASE = {
  is_blocked: false,
  is_personal: false,
  display_name: "Marina",
  name: "Marina",
  phone_number: "5511988887777",
  source: null,
  source_metadata: null,
  first_service_at: null as string | null,
  tags: [] as string[],
};

interface SaleInScene {
  id: string;
  pipeline_id: string;
  pipeline_nome: string | null;
  closed_at: string | null;
  value_cents: number | null;
  currency: string | null;
}

interface Scene {

  firstServiceAt: string | null;

  settings: unknown;

  leadAberto?: boolean;

  venda?: SaleInScene | null;

  funilDeClientes?: string | null;

  consultas: string[];

  nascimentos: number;

  argumentos: Record<string, unknown> | null;
}

function newScene(parcial: Partial<Scene> = {}): Scene {
  return {
    firstServiceAt: null,
    settings: {
      crm: { cliente_pela_agenda: false, cliente_pela_venda: true, pos_venda_dias: 0 },
    },
    leadAberto: false,
    venda: null,
    funilDeClientes: PIPELINE_CUSTOMERS,
    consultas: [],
    nascimentos: 0,
    argumentos: null,
    ...parcial,
  };
}

function adminFake(c: Scene) {
  const table = (name: string) => {
    const filters: Record<string, unknown> = {};
    const chain: Record<string, unknown> = {};
    const passes = () => chain;
    chain.select = passes;
    chain.order = passes;
    chain.limit = passes;
    chain.is = passes;
    chain.eq = (column: string, value: unknown) => {
      filters[column] = value;
      return chain;
    };
    chain.maybeSingle = () => {
      c.consultas.push(name);
      if (name === "contacts") {
        return Promise.resolve({
          data: { ...CONTACT_BASE, first_service_at: c.firstServiceAt, tags: [] },
          error: null,
        });
      }
      if (name === "organizations") {
        return Promise.resolve({ data: { settings: c.settings }, error: null });
      }
      if (name === "crm_leads") {
        if (filters.status === "open")
          return Promise.resolve({ data: c.leadAberto ? { id: "lead-aberto" } : null, error: null });
        if (filters.status === "won") {
          const v = c.venda;
          return Promise.resolve({
            data: v
              ? {
                  id: v.id,
                  pipeline_id: v.pipeline_id,
                  closed_at: v.closed_at,
                  updated_at: v.closed_at,
                  value_cents: v.value_cents,
                  currency: v.currency,
                }
              : null,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      }
      if (name === "crm_pipelines") {

        if (typeof filters.id === "string")
          return Promise.resolve({ data: { name: c.venda?.pipeline_nome ?? null }, error: null });
        if (filters.is_client_pipeline === true) {
          return Promise.resolve({
            data: c.funilDeClientes ? { id: c.funilDeClientes, settings: {} } : null,
            error: null,
          });
        }
        if (filters.is_default === true) {
          return Promise.resolve({ data: { id: PIPELINE_PATTERN, settings: {} }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      }
      if (name === "crm_stages") return Promise.resolve({ data: { id: "etapa-1" }, error: null });
      return Promise.resolve({ data: null, error: null });
    };
    return chain;
  };

  return {
    from: (name: string) => table(name),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "fn_nascer_lead_da_conversa" || fn === "fn_nascer_lead_da_mensagem") {
        c.nascimentos += 1;
        c.argumentos = args;
        return { data: "lead-novo", error: null };
      }
      return { data: null, error: null };
    },
  } as never;
}

const DATA = {
  organizationId: ORG,
  contactId: CONTACT,
  conversationId: CONVERSATION,
  nomeDoContato: "Marina",
};

function saleAgo(days: number, extra: Partial<SaleInScene> = {}): SaleInScene {
  const when = new Date(Date.now() - days * 86_400_000).toISOString();
  return {
    id: "venda-1",
    pipeline_id: "funil-vendas",
    pipeline_nome: "Sales",
    closed_at: when,
    value_cents: 120_000,
    currency: "BRL",
    ...extra,
  };
}

function activityLead() {
  const calls = vi.mocked(emitLeadActivity).mock.calls;
  return calls.length > 0 ? (calls[0]![1] as unknown as Record<string, unknown>) : null;
}

beforeEach(() => vi.clearAllMocks());

describe("#3644 · the pure rule", () => {
  const sale: PreviousSale = {
    leadId: "venda-1",
    pipelineId: "funil-vendas",
    pipelineNome: "Sales",
    fechadaEm: "2026-10-01T12:00:00.000Z",
    valorCents: 120_000,
    moeda: "BRL",
  };

  it("key OFF: sale won doesn't change anything (the old behavior)", () => {
    const d = decideBasedOnSale({ pelaVenda: false, posVendaDias: 30, venda: sale });
    expect(d).toMatchObject({ cliente: false, posVenda: false, motivo: null });
  });

  it("sale won with the key turned on becomes a customer, with the sale text", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 0,
      venda: sale,
      agora: new Date("2026-10-13T12:00:00.000Z"),
    });
    expect(d).toMatchObject({ cliente: true, posVenda: false, diasDesdeAVenda: 12 });
    expect(d.motivo).toBe(`Customer wrote again · last sale 12 days ago (Sales, ${VALUE})`);
  });

  it("only lost (no wins) DOES NOT become a customer", () => {
    expect(decideBasedOnSale({ pelaVenda: true, posVendaDias: 0, venda: null })).toMatchObject({
      cliente: false,
      posVenda: false,
    });
  });

  it("within the after-sales window: no deals are opened", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 30,
      venda: sale,
      agora: new Date("2026-10-11T12:00:00.000Z"),
    });
    expect(d).toMatchObject({ cliente: false, posVenda: true, diasDesdeAVenda: 10 });
  });

  it("outside the window: born as a customer", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 30,
      venda: sale,
      agora: new Date("2026-11-10T12:00:00.000Z"),
    });
    expect(d).toMatchObject({ cliente: true, posVenda: false, diasDesdeAVenda: 40 });
  });

  it("the edge counts as IN (the last day of the window does not open card)", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 30,
      venda: sale,
      agora: new Date("2026-10-31T12:00:00.000Z"),
    });
    expect(d).toMatchObject({ posVenda: true, diasDesdeAVenda: 30 });
  });

  it("window set to 0 (the default) turns off aftermarket: the card is always spawned", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 0,
      venda: sale,
      agora: new Date("2026-10-02T12:00:00.000Z"),
    });
    expect(d).toMatchObject({ cliente: true, posVenda: false, diasDesdeAVenda: 1 });
  });

  it("illegible date does not hold the conversation: becomes a customer, without 'N days ago'", () => {
    const d = decideBasedOnSale({
      pelaVenda: true,
      posVendaDias: 30,
      venda: { ...sale, fechadaEm: null },
    });
    expect(d).toMatchObject({ cliente: true, posVenda: false, diasDesdeAVenda: null });
    expect(d.motivo).toBe(`Customer wrote again · last sale recorded (Sales, ${VALUE})`);
  });

  it("timeline text: 'today', singular, and without empty parenthesis", () => {
    expect(motivoDaVolta(sale, 0)).toBe(`Customer wrote again · last sale today (Sales, ${VALUE})`);
    expect(motivoDaVolta(sale, 1)).toContain("last sale 1 day ago");
    expect(
      motivoDaVolta({ ...sale, pipelineNome: null, valorCents: null }, 5),
    ).toBe("Customer wrote again · last sale 5 days ago");
  });

  it("daysSince is never negative (crooked clock does not turn 'for -3 days')", () => {
    expect(daysSince("2026-10-10T12:00:00.000Z", new Date("2026-10-01T12:00:00.000Z"))).toBe(0);
    expect(daysSince(null)).toBeNull();
    expect(daysSince("não é data")).toBeNull();
  });

  it("crooked configuration becomes default: string key and window outside 0–365", () => {
    const read = regrasDeCliente({
      crm: { cliente_pela_venda: "true", pos_venda_dias: 9999 },
    });
    expect(read).toMatchObject({ pelaVenda: false, posVendaDias: 0 });


    expect(regrasDeCliente("lixo")).toMatchObject({ pelaVenda: false, posVendaDias: 0 });
  });
});

describe("#3644 · the real path (guaranteeLeadDaConversa)", () => {
  it("sale won + customer funnel marked → born in the CUSTOMER funnel, with the sale on the timeline", async () => {
    const c = newScene({ venda: saleAgo(12) });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({
      criado: true,
      leadId: "lead-novo",
      pipelineId: PIPELINE_CUSTOMERS,
    });

    expect(c.argumentos).toMatchObject({ p_pipeline: PIPELINE_CUSTOMERS });

    const activity = activityLead();
    expect(activity?.reason).toContain("Customer wrote again · last sale 12 days ago");
    expect(activity?.reason).toContain(`(Sales, ${VALUE})`);
    expect(activity?.payload).toMatchObject({ cliente: true, venda_anterior_id: "venda-1" });
  });

  it("sale wins WITHOUT customer funnel marked → falls into the standard funnel, and the warning continues", async () => {


    const c = newScene({ venda: saleAgo(12), funilDeClientes: null });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_PATTERN });
    expect(activityLead()?.payload).toMatchObject({
      cliente: true,
      venda_anterior_id: "venda-1",
    });
  });

  it("CONTROL · key off: the won sale is ignored and the card returns to capture", async () => {
    const c = newScene({
      venda: saleAgo(12),
      settings: { crm: { cliente_pela_agenda: false, cliente_pela_venda: false } },
    });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_PATTERN });
    expect(activityLead()?.payload).toMatchObject({ cliente: false });
    expect(activityLead()?.payload).not.toHaveProperty("venda_anterior_id");
  });

  it("CONTROL · cold lead, without sales and without scheduling, continues to be captured", async () => {
    const c = newScene({ venda: null });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_PATTERN });
    expect(activityLead()?.payload).toMatchObject({ cliente: false });
  });

  it("CONTROL · only LOST business does not become a customer (no sales won)", async () => {


    const c = newScene({ venda: null });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_PATTERN });
  });

  it("CONTROL · first_service_at remains valid as it is today (schedule rule on)", async () => {
    const c = newScene({
      firstServiceAt: "2026-09-01T10:00:00.000Z",
      settings: { crm: { cliente_pela_agenda: true, cliente_pela_venda: false } },
    });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_CUSTOMERS });
    expect(activityLead()?.reason).toBe("a known customer wrote again");
  });

  it("CONTROL · diary OFF with filled date does not become a client (nothing has slowed down)", async () => {
    const c = newScene({
      firstServiceAt: "2026-09-01T10:00:00.000Z",
      settings: { crm: { cliente_pela_agenda: false, cliente_pela_venda: false } },
    });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_PATTERN });
  });

  it("OPEN business decides before: 'already_exists', without reading sale or funnel", async () => {
    const c = newScene({ leadAberto: true, venda: saleAgo(12) });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: false, motivo: "ja_existe" });
    expect(c.nascimentos).toBe(0);

    expect(c.consultas).toEqual(["contacts", "crm_leads"]);
  });

  it("after-sales INSIDE the window: no business opens, reason 'post_sales'", async () => {
    const c = newScene({
      venda: saleAgo(3),
      settings: { crm: { cliente_pela_venda: true, pos_venda_dias: 30 } },
    });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: false, motivo: "pos_venda" });
    expect(c.nascimentos).toBe(0);
  });

  it("post-sales OUTSIDE the window: the card is born in the customer funnel", async () => {
    const c = newScene({
      venda: saleAgo(40),
      settings: { crm: { cliente_pela_venda: true, pos_venda_dias: 30 } },
    });
    const r = await ensureConversationLead(adminFake(c), DATA);

    expect(r).toMatchObject({ criado: true, pipelineId: PIPELINE_CUSTOMERS });
  });
});

describe("#3644 · the cost per message received", () => {
  it("conversation message that ALREADY has a card costs the SAME 2 readings as before, with the key on", async () => {
    const c = newScene({ leadAberto: true, venda: saleAgo(12) });



    for (let i = 0; i < 3; i++) await ensureConversationLead(adminFake(c), DATA);

    expect(c.consultas).toEqual([
      "contacts", "crm_leads",
      "contacts", "crm_leads",
      "contacts", "crm_leads",
    ]);
  });

  it("creating a card with the key OFF does not read any sales", async () => {
    const c = newScene({
      settings: { crm: { cliente_pela_agenda: false, cliente_pela_venda: false } },
    });
    await ensureConversationLead(adminFake(c), DATA);

    expect(c.consultas).toEqual([
      "contacts",
      "crm_leads",
      "organizations",
      "crm_pipelines",
      "crm_stages",

      "crm_pipelines",
    ]);
  });

  it("card creation with the key ON reads a sale and a name — fixed number, not by message", async () => {
    const c = newScene({ venda: saleAgo(12) });
    await ensureConversationLead(adminFake(c), DATA);

    expect(c.consultas).toEqual([
      "contacts",
      "crm_leads",
      "organizations",
      "crm_leads",
      "crm_pipelines",
      "crm_pipelines",
      "crm_stages",

      "crm_pipelines",
    ]);
  });
});
