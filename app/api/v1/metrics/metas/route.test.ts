import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const NEIGHBOR_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";
/** September 2026: the window the fixture's goal refers to. */
const DE = "2026-09-01T00:00:00.000Z";
const UNTIL = "2026-10-01T00:00:00.000Z";
const URL = `http://localhost/api/v1/metrics/metas?from=${DE}&to=${UNTIL}`;
const PERIOD = "2026-09-01";

function fakeUser(): AuthUser {
  return {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
}

type Row = Record<string, unknown>;
type RpcResult = { data: unknown; count: number | null; error: { message: string } | null };

function fakeSupabase(dataset: Record<string, Row[]>, errorAt?: string) {
  const queries: Array<{
    tabela: string;
    filtros: Array<[string, unknown]>;
    ordens: string[];
    faixas: Array<[number, number]>;
    contou: boolean;
  }> = [];

  const client = {
    from(table: string) {
      const record = {
        tabela: table,
        filtros: [] as Array<[string, unknown]>,
        ordens: [] as string[],
        faixas: [] as Array<[number, number]>,
        contou: false,
      };
      queries.push(record);

      const filters: Array<(row: Row) => boolean> = [];
      let pediuCount = false;
      let pediuHead = false;

      const executar = (): RpcResult => {
        if (errorAt === table) return { data: null, count: null, error: { message: "falhou" } };
        const base = (dataset[table] ?? []).filter((l) => filters.every((f) => f(l)));
        return {
          data: pediuHead ? null : base,
          count: pediuCount ? base.length : null,
          error: null,
        };
      };

      const builder: Record<string, unknown> = {};
      builder.select = (_columns: string, options?: { count?: string; head?: boolean }) => {
        pediuCount = options?.count === "exact";
        pediuHead = options?.head === true;
        record.contou = pediuCount;
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        record.filtros.push([column, value]);
        filters.push((l) => !(column in l) || l[column] === value);
        return builder;
      };
      builder.gte = (column: string, value: unknown) => {
        record.filtros.push([`${column} >=`, value]);
        filters.push(
          (l) => l[column] !== null && l[column] !== undefined && String(l[column]) >= String(value),
        );
        return builder;
      };
      builder.lt = (column: string, value: unknown) => {
        record.filtros.push([`${column} <`, value]);
        filters.push(
          (l) => l[column] !== null && l[column] !== undefined && String(l[column]) < String(value),
        );
        return builder;
      };
      builder.order = (column: string) => {
        record.ordens.push(column);
        return builder;
      };
      builder.range = (start: number, end: number) => {
        record.faixas.push([start, end]);
        const response = executar();
        return Promise.resolve({
          ...response,
          data: ((response.data as Row[] | null) ?? []).slice(start, end + 1),
        });
      };
      builder.then = (
        ok?: (v: RpcResult) => unknown,
        error?: (e: unknown) => unknown,
      ): Promise<unknown> => Promise.resolve(executar()).then(ok, error);
      return builder;
    },
  };
  return { consultas: queries, client };
}

function meta(id: string, parcial: Record<string, unknown>): Row {
  return {
    id,
    organization_id: ORG_ID,
    indicador: "vendas_ganhas",
    periodo: PERIOD,
    pipeline_id: null,
    alvo: 10,
    ...parcial,
  };
}

function lead(id: string, parcial: Record<string, unknown>): Row {
  return {
    id,
    organization_id: ORG_ID,
    status: "won",
    pipeline_id: null,
    closed_at: "2026-09-10T12:00:00.000Z",
    currency: "BRL",
    value_cents: null,
    // The slice 1 trio (#3602): "not filled in" is `null` — and that's what most
    // organizations have, so it's the fixture default.
    recurring_value_cents: null,
    recurring_period: null,
    ...parcial,
  };
}

function setembro(): Record<string, Row[]> {
  return {
    crm_metas: [meta("m1", { alvo: 10 })],
    crm_leads: [
      lead("g1", {}),
      lead("g2", { closed_at: "2026-09-20T12:00:00.000Z" }),
      lead("g3", { closed_at: "2026-09-30T23:00:00.000Z" }),
      lead("g4", { closed_at: "2026-08-31T23:00:00.000Z" }),
      lead("p1", { status: "lost" }),
      lead("o1", { status: "open", closed_at: null }),
      // The neighbor: the SAME goal, in the other organization. It can't show up.
      meta("m2", { organization_id: NEIGHBOR_ORG, alvo: 999 }),
      lead("v1", { organization_id: NEIGHBOR_ORG }),
    ],
    crm_pipelines: [{ id: "f1", name: "Comercial", organization_id: ORG_ID }],
  };
}

type GoalInResponse = {
  escopo: string;
  pipeline_id: string | null;
  alvo: number;
  realizado: number;
  percentual: number;
  falta: number;
  atingida: boolean;
};

async function call(url = URL): Promise<{ status: number; data: Record<string, unknown> }> {
  const { GET } = await import("./route");
  const res = await GET(new NextRequest(url));
  return { status: res.status, data: ((await res.json()) as { data: Record<string, unknown> }).data };
}

function allowed(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: fakeUser(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/metrics/metas", () => {
  it("with a goal: returns target, window actual, percentage and how much is left", async () => {
    allowed();
    const { consultas: queries, client } = fakeSupabase(setembro());
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { status, data } = await call();
    expect(status).toBe(200);
    expect(data.periodo).toBe(PERIOD);
    expect(data.motivo).toBeNull();

    const goals = data.metas as GoalInResponse[];
    expect(goals).toHaveLength(1);
    const m = goals[0]!;
    expect(m.escopo).toBe("empresa");
    expect(m.pipeline_id).toBeNull();
    expect(m.alvo).toBe(10);
    // Three wins in the window: August's, the lost one and the one without `closed_at` do NOT count.
    expect(m.realizado).toBe(3);
    expect(m.percentual).toBe(30);
    expect(m.falta).toBe(7);
    expect(m.atingida).toBe(false);

    // The count was requested as `head` + `count exact` — it's not a `.limit()`.
    const count = queries.find((c) => c.tabela === "crm_leads")!;
    expect(count.contou).toBe(true);
    expect(count.filtros).toContainEqual(["status", "won"]);
    expect(count.filtros).toContainEqual(["closed_at >=", DE]);
    expect(count.filtros).toContainEqual(["closed_at <", UNTIL]);
  });

  it("the window is the split: a win closed OUTSIDE it doesn't enter the actual", async () => {
    allowed();
    const dataset = setembro();
    // Only the AUGUST win, outside the window: the actual has to be zero.
    dataset.crm_leads = [lead("g4", { closed_at: "2026-08-31T23:00:00.000Z" })];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    const m = (data.metas as GoalInResponse[])[0]!;
    expect(m.realizado).toBe(0);
    expect(m.percentual).toBe(0);
    expect(m.falta).toBe(10);
  });

  it("the neighbor's goal doesn't show up: the scope is the session's organization", async () => {
    allowed();
    const { client } = fakeSupabase(setembro());
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    const goals = data.metas as GoalInResponse[];
    expect(goals).toHaveLength(1);
    expect(goals[0]!.alvo).toBe(10);
    expect(goals.some((m) => m.alvo === 999)).toBe(false);
    // And the neighbor's win wasn't counted either.
    expect(goals[0]!.realizado).toBe(3);
  });

  it("goal reached: the percentage goes past 100 and what's left zeroes out (never negative)", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_metas = [meta("m1", { alvo: 2 })];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    const m = (data.metas as GoalInResponse[])[0]!;
    expect(m.alvo).toBe(2);
    expect(m.realizado).toBe(3);
    expect(m.percentual).toBe(150);
    expect(m.falta).toBe(0);
    expect(m.atingida).toBe(true);
  });

  it("without a goal: responds empty EXPLAINING, and no number becomes NaN", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_metas = [];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { status, data } = await call();
    expect(status).toBe(200);
    expect(data.metas).toEqual([]);
    expect(data.motivo).toBe("sem_meta");
    expect(typeof data.explicacao).toBe("string");
    expect((data.explicacao as string).length).toBeGreaterThan(20);
    // The proof there's no fake measurement: no numeric goal field.
    expect(JSON.stringify(data)).not.toContain("NaN");
    expect(JSON.stringify(data)).not.toContain("null,\"alvo\"");
  });

  it("a goal from another indicator/period isn't read as if it were this month's", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_metas = [
      meta("m1", { periodo: "2026-08-01" }),
      meta("m2", { indicador: "valor_vendido" }),
    ];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    expect(data.metas).toEqual([]);
    expect(data.motivo).toBe("sem_meta");
  });

  it("a failing read on the goals table returns 500, not a silent zero", async () => {
    allowed();
    const { client } = fakeSupabase(setembro(), "crm_metas");
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("internal_error");
  });

  it("returns one-off sold (R$ 3,000) and new recurrence (R$ 500/month) SEPARATED", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_leads = [
      lead("g1", {
        value_cents: 300_000,
        recurring_value_cents: 50_000,
        recurring_period: "monthly",
      }),
      // The window's other win has no recurrence: it enters the one-off, not the
      // recurrence.
      lead("g2", { value_cents: null }),
    ];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { status, data } = await call();
    expect(status).toBe(200);

    // Before the fix the block didn't exist: the panel summed only `value_cents` and
    // the month's new recurrence didn't appear in any number.
    expect(data).toHaveProperty("valores_do_periodo");

    const values = data.valores_do_periodo as {
      base: string;
      moeda: string | null;
      moeda_mista: boolean;
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null; negocios: number };
      negocios_com_recorrencia: number;
      truncado: boolean;
    };
    expect(values.unico.centavos).toBe(300_000);
    expect(values.unico.negocios).toBe(2);
    expect(values.recorrente_mensal.centavos).toBe(50_000);
    expect(values.recorrente_mensal.negocios).toBe(1);
    expect(values.negocios_com_recorrencia).toBe(1);
    expect(values.moeda).toBe("BRL");
    expect(values.moeda_mista).toBe(false);
    expect(values.truncado).toBe(false);

    // The boundary: NO number summed. Neither field nor value, in the response.
    expect(values).not.toHaveProperty("total");
    expect(values).not.toHaveProperty("total_centavos");
    expect(JSON.stringify(data)).not.toContain("350000");

    // And what already existed stays the same: the goal counts SALES, not value.
    const m = (data.metas as GoalInResponse[])[0]!;
    expect(m.realizado).toBe(2);
    expect(m.alvo).toBe(10);
    expect(m.percentual).toBe(20);
  });

  it("backward compatible: a deal without recurrence doesn't enter the recurrence and the rest doesn't change", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_leads = [lead("g1", { value_cents: 300_000 })];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    const values = data.valores_do_periodo as {
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null; negocios: number };
      negocios_com_recorrencia: number;
      por_moeda: Array<{ moeda: string; unico_centavos: number }>;
    };
    // The one-off is the usual one (the `value_cents` the screen already showed)…
    expect(values.unico.centavos).toBe(300_000);
    // …and the recurrence is ZERO, not the deal's value repeated.
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.recorrente_mensal.negocios).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
    expect(values.por_moeda).toEqual([
      {
        moeda: "BRL",
        unico_centavos: 300_000,
        recorrente_mensal_centavos: 0,
        negocios: 1,
        negocios_com_recorrencia: 0,
      },
    ]);

    const m = (data.metas as GoalInResponse[])[0]!;
    expect(m.realizado).toBe(1);
    expect(m.alvo).toBe(10);
  });

  it("period respected: a win OUTSIDE the window counts in neither of the two parts", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_leads = [
      // Closed in August, with setup and monthly fee: outside the window.
      lead("g4", {
        closed_at: "2026-08-31T23:00:00.000Z",
        value_cents: 300_000,
        recurring_value_cents: 50_000,
        recurring_period: "monthly",
      }),
      lead("g1", { closed_at: "2026-09-10T12:00:00.000Z", value_cents: 200_000 }),
    ];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    const values = data.valores_do_periodo as {
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null; negocios: number };
      negocios_com_recorrencia: number;
    };
    expect(values.unico.centavos).toBe(200_000);
    expect(values.unico.negocios).toBe(1);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
  });

  it("without a registered goal the parts keep coming out: 'no target' isn't 'no value'", async () => {
    allowed();
    const dataset = setembro();
    dataset.crm_metas = [];
    dataset.crm_leads = [
      lead("g1", { value_cents: 300_000, recurring_value_cents: 50_000, recurring_period: "monthly" }),
    ];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const { data } = await call();
    expect(data.motivo).toBe("sem_meta");
    const values = data.valores_do_periodo as {
      unico: { centavos: number | null };
      recorrente_mensal: { centavos: number | null };
    };
    expect(values.unico.centavos).toBe(300_000);
    expect(values.recorrente_mensal.centavos).toBe(50_000);
  });

  it("an invalid window (from >= to) is refused before any read", async () => {
    allowed();
    const { consultas: queries, client } = fakeSupabase(setembro());
    vi.mocked(createClient).mockResolvedValue(client as never);

    const url = `http://localhost/api/v1/metrics/metas?from=${UNTIL}&to=${DE}`;
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(url));
    expect(res.status).toBe(422);
    expect(queries).toHaveLength(0);
  });
});
