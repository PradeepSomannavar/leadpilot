import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { dispatchEvent, registerHandler, type EventRow } from "@/lib/event-log/dispatcher";

const state = vi.hoisted(() => ({ banco: null as unknown, financeiroInstalado: true }));

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => state.banco) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => state.banco) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/lib/instalacao/modulos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/modulos")>()),
  isModuleEnabled: vi.fn(async (_db: unknown, module: string) =>
    module === "financeiro" ? state.financeiroInstalado : false,
  ),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  recordActivityFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";

import { WON_DEAL_ORDER_TICKET_KEY, wonDealOrderTicketHandler } from "./comanda-do-ganho.handler";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const LEAD = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE_OPEN = "55555555-5555-4555-8555-555555555555";
const STAGE_WON = "66666666-6666-4666-8666-666666666666";
const CONTACT = "77777777-7777-4777-8777-777777777777";
const LOADED = "2026-09-15T12:00:00.000Z";

const TITLE = "Pedido de customização";

type Row = Record<string, unknown>;
type Response = { data: unknown; error: { message: string } | null };

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "99999999-9999-4999-9999-999999999999",
  idioma: "en",
};

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function buildDatabase(scenario: { funil: Row; lead?: Row; moedaOrg?: string }) {
  const tables: Record<string, Row[]> = {
    crm_leads: [
      {
        id: LEAD,
        organization_id: ORG,
        pipeline_id: PIPELINE,
        stage_id: STAGE_OPEN,
        contact_id: CONTACT,
        title: TITLE,
        value_cents: 150_000,
        owner_user_id: USER,
        status: "open",
        position_in_stage: 1000,
        updated_at: LOADED,
        custom_fields: {},
        won_reason: null,
        lost_reason: null,
        ...scenario.lead,
      },
    ],
    crm_stages: [
      {
        id: STAGE_OPEN,
        organization_id: ORG,
        pipeline_id: PIPELINE,
        name: "Proposal",
        is_won: false,
        is_lost: false,
        is_archived: false,
        position: 1,
      },
      {
        id: STAGE_WON,
        organization_id: ORG,
        pipeline_id: PIPELINE,
        name: "Won",
        is_won: true,
        is_lost: false,
        is_archived: false,
        position: 2,
      },
    ],
    crm_pipelines: [
      {
        id: PIPELINE,
        organization_id: ORG,
        name: "Sales",
        vocabulary: { deal: "Pedido", won: "Pago" },
        settings: scenario.funil,
      },
    ],
    crm_lead_links: [],
    sales: [],
    sale_items: [],
    commission_rules: [],
    organizations: [{ id: ORG, currency: scenario.moedaOrg ?? "BRL" }],
  };

  const events: EventRow[] = [];
  const writes: Array<{ tabela: string; dados: Row }> = [];
  let nextNumber = 7;
  let nextId = 1;


  function emitIfWon(lead: Row): void {
    if (lead.status !== "won") return;
    events.push({
      id: `ev-${events.length + 1}`,
      organization_id: ORG,
      event_type: "lead.won",
      entity_kind: "crm_lead",
      entity_id: String(lead.id),
      payload: { lead_id: lead.id, value_cents: lead.value_cents },
      metadata: {},
      consumed_by: [],
      attempts: 0,
      created_at: new Date().toISOString(),
    });
  }

  function query(table: string) {
    if (!tables[table]) throw new Error(`tabela inesperada no teste: ${table}`);
    const rows = tables[table];
    const st = {
      modo: "select" as "select" | "update" | "insert",
      filtros: [] as Array<[string, unknown]>,
      ordem: null as [string, boolean] | null,
      limite: null as number | null,
      patch: null as Row | null,
      novo: null as Row | null,
      comRetorno: false,
      single: false,
    };

    const resolveLocal = (): Response => {
      const targets = rows.filter((l) => st.filtros.every(([c, v]) => l[c] === v));
      if (st.modo === "select") {
        let found = targets;
        if (st.ordem) {
          const [col, asc] = st.ordem;
          found = [...found].sort((a, b) => compare(a[col], b[col]) * (asc ? 1 : -1));
        }
        if (st.limite !== null) found = found.slice(0, st.limite);
        return { data: st.single ? (found[0] ?? null) : found, error: null };
      }
      if (st.modo === "update") {
        for (const row of targets) {
          const patch = st.patch ?? {};
          const stageId = typeof patch.stage_id === "string" ? patch.stage_id : null;
          Object.assign(row, patch);
          if (table === "crm_leads" && stageId) {
            const stage = (tables.crm_stages ?? []).find((s) => s.id === stageId);
            const newStatus = stage?.is_won ? "won" : stage?.is_lost ? "lost" : "open";
            if (row.status !== newStatus) {
              row.status = newStatus;
              emitIfWon(row);
            }
          }
        }
        writes.push({ tabela: table, dados: { ...(st.patch ?? {}) } });
        if (!st.comRetorno) return { data: null, error: null };
        return { data: st.single ? (targets[0] ?? null) : targets, error: null };
      }
      const newValue: Row = { ...(st.novo ?? {}) };
      if (newValue.id === undefined) {
        newValue.id = `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`;
      }
      if (table === "sales" && newValue.number === undefined) newValue.number = nextNumber++;
      rows.push(newValue);
      writes.push({ tabela: table, dados: newValue });
      if (!st.comRetorno) return { data: null, error: null };
      return { data: st.single ? newValue : [newValue], error: null };
    };

    const q: Record<string, unknown> = {
      select: () => {
        st.comRetorno = true;
        return q;
      },
      update: (patch: Row) => {
        st.modo = "update";
        st.patch = patch;
        return q;
      },
      insert: (rowLocal: Row) => {
        st.modo = "insert";
        st.novo = rowLocal;
        return q;
      },
      eq: (col: string, value: unknown) => {
        st.filtros.push([col, value]);
        return q;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        st.ordem = [col, opts?.ascending !== false];
        return q;
      },
      limit: (n: number) => {
        st.limite = n;
        return q;
      },
      maybeSingle: async () => {
        st.single = true;
        return resolveLocal();
      },
      single: async () => {
        st.single = true;
        const r = resolveLocal();
        if (r.data === null) return { data: null, error: { message: "nenhuma linha devolvida" } };
        return r;
      },
      then: (ok: (v: Response) => unknown, errorLocal?: (e: unknown) => unknown) =>
        Promise.resolve(resolveLocal()).then(ok, errorLocal),
    };
    return q;
  }

  const database = {
    from: (tableLocal: string) => query(tableLocal),
    rpc: async (fn: string) => {
      if (fn === "fn_proximo_numero_de_comanda") return { data: nextNumber++, error: null };
      return { data: null, error: null };
    },
  };

  return {
    banco: database,
    eventos: events,
    escritas: writes,
    linhas: (tableLocal2: string) => tables[tableLocal2] ?? [],
    escritasDe: (tableLocal3: string) => writes.filter((e) => e.tabela === tableLocal3),

    escritasFinanceiras: () =>
      writes.filter((e) => ["sales", "sale_items", "crm_lead_links"].includes(e.tabela)),
  };
}

type FakeDatabase = ReturnType<typeof buildDatabase>;

function eventOfWon(databaseLocal: FakeDatabase): EventRow {
  const ev = databaseLocal.eventos[0];
  if (!ev) throw new Error("o gatilho não emitiu lead.won — o caminho não chegou ao banco");
  return ev;
}


async function closeByDrag(databaseLocal2: FakeDatabase): Promise<void> {
  state.banco = databaseLocal2.banco;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "en" },
    org: { orgId: ORG },
  } as never);
  const { POST } = await import("../../app/api/v1/leads/[id]/move/route");
  const req = new NextRequest(`http://localhost/api/v1/leads/${LEAD}/move`, {
    method: "POST",
    body: JSON.stringify({
      stage_id: STAGE_WON,
      position_in_stage: 2500,
      expected_updated_at: LOADED,
    }),
    headers: { "content-type": "application/json" },
  });
  const resp = await POST(req, { params: Promise.resolve({ id: LEAD }) });
  expect(resp.status, "o arrasto para a etapa de ganho passa").toBe(200);
}


async function closeByButtonWin(databaseLocal3: FakeDatabase): Promise<void> {
  state.banco = databaseLocal3.banco;
  const { closeRequest: closesRequest } = await import("../../lib/leads/encerramento");
  await closesRequest(databaseLocal3.banco as unknown as SupabaseClient, ctx, {
    leadId: LEAD,
    desfecho: "won",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.financeiroInstalado = true;
  registerHandler(wonDealOrderTicketHandler);
});

describe("(a) every won transition opens an order when enabled", () => {
  it("Kanban drag: route → lead.won trigger → consumer → order and link", async () => {
    const databaseLocal4 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByDrag(databaseLocal4);
    expect(databaseLocal4.eventos, "o gatilho do banco emitiu lead.won").toHaveLength(1);

    const r = await dispatchEvent(eventOfWon(databaseLocal4), { orgParada: false });
    expect(r).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );
    expect(databaseLocal4.escritasDe("sales")).toHaveLength(1);
    expect(databaseLocal4.escritasDe("sale_items")[0]?.dados).toMatchObject({
      description: "Pedido · Sales",
      unit_price_cents: 150_000,
    });
    expect(databaseLocal4.escritasDe("crm_lead_links")[0]?.dados).toMatchObject({
      lead_id: LEAD,
      target_kind: "order",
      link_kind: "comanda_no_ganho",
    });
  });

  it("Win button: encerraDemanda → lead.won trigger → consumer → order", async () => {
    const databaseLocal5 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByButtonWin(databaseLocal5);
    expect(databaseLocal5.eventos, "o gatilho do banco emitiu lead.won").toHaveLength(1);

    const r = await dispatchEvent(eventOfWon(databaseLocal5), { orgParada: false });
    expect(r).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );
    expect(databaseLocal5.escritasDe("sales")).toHaveLength(1);
  });

  it("null owner creates orders without attendants instead of skipping creation", async () => {
    const databaseLocal6 = buildDatabase({ funil: { comanda_no_ganho: true }, lead: { owner_user_id: null } });

    await closeByButtonWin(databaseLocal6);
    await dispatchEvent(eventOfWon(databaseLocal6), { orgParada: false });

    expect(databaseLocal6.escritasDe("sales")[0]?.dados).toMatchObject({ attendant_user_id: null });
  });

  it("valueless deals skip without inventing money", async () => {
    const databaseLocal7 = buildDatabase({ funil: { comanda_no_ganho: true }, lead: { value_cents: null } });

    await closeByButtonWin(databaseLocal7);
    const r = await dispatchEvent(eventOfWon(databaseLocal7), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",
        detail: "sem_valor_valido",
      }),
    );
    expect(databaseLocal7.escritasDe("sales")).toHaveLength(0);
  });
});

describe("(b) option disabled by default for every organization", () => {
  it("absent pipeline key closes deals without finance writes", async () => {
    const databaseLocal8 = buildDatabase({ funil: {} });

    await closeByDrag(databaseLocal8);
    const r = await dispatchEvent(eventOfWon(databaseLocal8), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",
        detail: "comanda_no_ganho_desligada",
      }),
    );
    expect(databaseLocal8.escritasFinanceiras(), "nenhuma escrita em comanda, item ou vínculo").toHaveLength(
      0,
    );
  });

  it("explicitly disabled key also prevents Win-button finance writes", async () => {
    const databaseLocal9 = buildDatabase({ funil: { comanda_no_ganho: false } });

    await closeByButtonWin(databaseLocal9);
    const r = await dispatchEvent(eventOfWon(databaseLocal9), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "skipped" }),
    );
    expect(databaseLocal9.escritasFinanceiras()).toHaveLength(0);
  });
});

describe("(c) drain-retry idempotency", () => {
  it("duplicate lead.won delivery creates ONE order", async () => {
    const databaseLocal10 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByButtonWin(databaseLocal10);
    const ev = eventOfWon(databaseLocal10);

    const first = await dispatchEvent(ev, { orgParada: false });
    expect(first).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );


    const second = await dispatchEvent({ ...ev, consumed_by: [] }, { orgParada: false });
    expect(second).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );

    expect(databaseLocal10.escritasDe("sales"), "uma comanda só").toHaveLength(1);
    expect(databaseLocal10.escritasDe("crm_lead_links")).toHaveLength(1);
    expect(databaseLocal10.escritasDe("sale_items")).toHaveLength(1);
  });

  it("close, reopen and close again: two lead.won events, ONE order", async () => {
    const databaseLocal11 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByDrag(databaseLocal11);
    await dispatchEvent(eventOfWon(databaseLocal11), { orgParada: false });

    const lead = databaseLocal11.linhas("crm_leads")[0] as Row;
    lead.stage_id = STAGE_OPEN;
    lead.status = "open";
    await closeByButtonWin(databaseLocal11);

    expect(databaseLocal11.eventos, "dois `lead.won` no barramento").toHaveLength(2);
    await dispatchEvent(databaseLocal11.eventos[1] as EventRow, { orgParada: false });

    expect(databaseLocal11.escritasDe("sales")).toHaveLength(1);
    expect(databaseLocal11.escritasDe("crm_lead_links")).toHaveLength(1);
  });
});

describe("(d) forged events neither create orders nor set values", () => {
  const OTHER_ORG = "88888888-8888-4888-8888-888888888888";

  function forgedEvent(about: Partial<EventRow> & { payload?: Row } = {}): EventRow {
    return {
      id: "ev-forjado",
      organization_id: ORG,
      event_type: "lead.won",
      entity_kind: "crm_lead",
      entity_id: LEAD,
      payload: { lead_id: LEAD, value_cents: 999_999_999 },
      metadata: {},
      consumed_by: [],
      attempts: 0,
      created_at: new Date().toISOString(),
      ...about,
    };
  }

  it("forged payload amounts use DATABASE deal values", async () => {
    const databaseLocal12 = buildDatabase({ funil: { comanda_no_ganho: true }, lead: { status: "won" } });
    state.banco = databaseLocal12.banco;

    const r = await dispatchEvent(forgedEvent(), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );
    expect(databaseLocal12.escritasDe("sale_items")[0]?.dados).toMatchObject({
      unit_price_cents: 150_000,
      total_cents: 150_000,
    });
  });

  it("OPEN deals ignore forged lead.won without finance writes", async () => {
    const databaseLocal13 = buildDatabase({ funil: { comanda_no_ganho: true } });
    state.banco = databaseLocal13.banco;

    const r = await dispatchEvent(forgedEvent(), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",
        detail: "negocio_nao_ganho",
      }),
    );
    expect(databaseLocal13.escritasFinanceiras()).toHaveLength(0);
  });

  it("cross-organization events find no deal and write nothing", async () => {


    const databaseLocal14 = buildDatabase({ funil: { comanda_no_ganho: true }, lead: { status: "won" } });
    state.banco = databaseLocal14.banco;

    const r = await dispatchEvent(forgedEvent({ organization_id: OTHER_ORG }), {
      orgParada: false,
    });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",
        detail: "negocio_nao_encontrado",
      }),
    );
    expect(databaseLocal14.escritasFinanceiras()).toHaveLength(0);
  });
});

describe("(e) deal titles never copy into finance", () => {
  it("order/item/link writes omit titles and use pipeline vocabulary", async () => {
    const PERSONAL = "Maria Aparecida 11 98888-7777";
    const databaseLocal15 = buildDatabase({ funil: { comanda_no_ganho: true }, lead: { title: PERSONAL } });

    await closeByButtonWin(databaseLocal15);
    await dispatchEvent(eventOfWon(databaseLocal15), { orgParada: false });

    expect(databaseLocal15.escritasDe("sales")).toHaveLength(1);
    expect(JSON.stringify(databaseLocal15.escritasFinanceiras())).not.toContain("Maria");
    expect(JSON.stringify(databaseLocal15.escritasFinanceiras())).not.toContain("98888");
    expect(databaseLocal15.escritasDe("sale_items")[0]?.dados).toMatchObject({
      description: "Pedido · Sales",
    });
  });
});

describe("(f) deal versus organization currency and order audit", () => {
  it("currency mismatch SKIPS order without finance writes", async () => {


    const databaseLocal16 = buildDatabase({
      funil: { comanda_no_ganho: true },
      lead: { currency: "USD" },
      moedaOrg: "BRL",
    });

    await closeByDrag(databaseLocal16);
    const r = await dispatchEvent(eventOfWon(databaseLocal16), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",


        detail: expect.stringContaining("moeda_divergente"),
      }),
    );
    expect(databaseLocal16.escritasFinanceiras()).toHaveLength(0);
  });

  it("BRL-default trap: new leads in EUR organizations are not skipped", async () => {
    const databaseLocal17 = buildDatabase({
      funil: { comanda_no_ganho: true },
      lead: { currency: "BRL" },
      moedaOrg: "EUR",
    });

    await closeByDrag(databaseLocal17);
    const r = await dispatchEvent(eventOfWon(databaseLocal17), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({ consumer_key: WON_DEAL_ORDER_TICKET_KEY, status: "ok" }),
    );
    expect(databaseLocal17.escritasDe("sales"), "a comanda abre mesmo assim").toHaveLength(1);
  });

  it("opened orders audit ganho_no_kanban origin", async () => {
    const databaseLocal18 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByDrag(databaseLocal18);
    await dispatchEvent(eventOfWon(databaseLocal18), { orgParada: false });

    const callsLocal = vi.mocked(audit).mock.calls.map((c) => c[0]);
    const opening = callsLocal.find((e) => e.action === "comanda.aberta");
    expect(opening, "o audit `comanda.aberta` é emitido").toBeDefined();
    expect(opening).toMatchObject({
      organizationId: ORG,
      resourceType: "sale",
      metadata: { origem: "ganho_no_kanban", lead_id: LEAD },
    });
    expect(String(opening?.resourceId)).toBe(databaseLocal18.escritasDe("sales")[0]?.dados.id);
  });

  it("skipped orders do NOT audit comanda.aberta", async () => {
    const databaseLocal19 = buildDatabase({
      funil: { comanda_no_ganho: true },
      lead: { currency: "USD" },
      moedaOrg: "BRL",
    });

    await closeByDrag(databaseLocal19);
    await dispatchEvent(eventOfWon(databaseLocal19), { orgParada: false });

    const callsLocal2 = vi.mocked(audit).mock.calls.map((c) => c[0]);
    expect(callsLocal2.find((e) => e.action === "comanda.aberta")).toBeUndefined();
  });
});

describe("(g) finance module not installed (#1907)", () => {
  it("enabled pipeline without module skips all finance writes", async () => {
    state.financeiroInstalado = false;
    const databaseLocal20 = buildDatabase({ funil: { comanda_no_ganho: true } });

    await closeByDrag(databaseLocal20);
    const r = await dispatchEvent(eventOfWon(databaseLocal20), { orgParada: false });

    expect(r).toContainEqual(
      expect.objectContaining({
        consumer_key: WON_DEAL_ORDER_TICKET_KEY,
        status: "skipped",
        detail: "modulo_financeiro_nao_instalado",
      }),
    );
    expect(databaseLocal20.escritasFinanceiras()).toHaveLength(0);
  });
});
