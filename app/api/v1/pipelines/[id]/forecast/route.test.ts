import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { createClient } from "@/lib/supabase/server";

const ORG = "22222222-2222-4222-8222-222222222222";
const PIPE = "44444444-4444-4444-8444-444444444444";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;

interface Call {
  metodo: string;
  args: unknown[];
}

function fakeClient(rowsByTable: Record<string, Row[]>, options: { maxRows?: number } = {}) {
  const queries: Array<{ tabela: string; colunas: string; chamadas: Call[] }> = [];

  const getValue = (row: Row, column: string): unknown => {
    const [head, ...tail] = column.split(".");
    let current: unknown = row[head as string];
    for (const part of tail) {
      current = (current as Record<string, unknown> | null | undefined)?.[part];
    }
    return current;
  };

  const from = (table: string) => {
    let rows = [...(rowsByTable[table] ?? [])];
    let columns = "";
    let count = false;
    let range: [number, number] | null = null;
    const orders: string[] = [];
    const calls: Call[] = [];

    const executar = () => {
      const ordenadas = [...rows].sort((a, b) => {
        for (const col of orders) {
          const x = getValue(a, col) as string | number;
          const y = getValue(b, col) as string | number;
          if (x === y) continue;
          return x < y ? -1 : 1;
        }
        return 0;
      });
      const total = ordenadas.length;
      let page = range ? ordenadas.slice(range[0], range[1] + 1) : ordenadas;
      if (options.maxRows !== undefined) page = page.slice(0, options.maxRows);
      queries.push({ tabela: table, colunas: columns, chamadas: calls });
      return { data: page, error: null, count: count ? total : null };
    };

    const q: {
      select: (cols?: string, opts?: { count?: string }) => typeof q;
      order: (col: string) => typeof q;
      range: (de: number, to: number) => typeof q;
      eq: (col: string, value: unknown) => typeof q;
      maybeSingle: () => Promise<{ data: Row | null; error: null }>;
      then: (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) => Promise<unknown>;
    } = {
      select: (cols, opts) => {
        calls.push({ metodo: "select", args: [cols, opts] });
        columns = cols ?? "";
        count = opts?.count === "exact";
        return q;
      },
      order: (col) => {
        calls.push({ metodo: "order", args: [col] });
        orders.push(col);
        return q;
      },
      range: (de, to) => {
        calls.push({ metodo: "range", args: [de, to] });
        range = [de, to];
        return q;
      },
      eq: (col, value) => {
        calls.push({ metodo: "eq", args: [col, value] });
        rows = rows.filter((l) => getValue(l, col) === value);
        return q;
      },
      maybeSingle: async () => {
        queries.push({ tabela: table, colunas: columns, chamadas: calls });
        return { data: rows[0] ?? null, error: null };
      },
      then: (ok, error) => Promise.resolve(executar()).then(ok, error),
    };
    return q;
  };

  return { client: { from } as never, consultas: queries };
}

const PIPELINE_ROW = { id: PIPE, organization_id: ORG, settings: null };
const CALIBRATED_STAGE = {
  id: "qualificada",
  name: "Qualificada",
  organization_id: ORG,
  pipeline_id: PIPE,
  is_won: false,
  is_lost: false,
  is_archived: false,
  win_probability: 50,
};

/** Acceptance scenario: a R$ 3,000 setup and a R$ 500/month contract, both weighted at 50%. */
const TWO_DEALS = [
  {
    id: "setup",
    organization_id: ORG,
    pipeline_id: PIPE,
    stage_id: "qualificada",
    status: "open",
    value_cents: 300_000,
    currency: "BRL",
    expected_close_date: "2026-11-10",
    recurring_value_cents: null,
    recurring_period: null,
    recurring_months: null,
  },
  {
    id: "mensal",
    organization_id: ORG,
    pipeline_id: PIPE,
    stage_id: "qualificada",
    status: "open",
    value_cents: 0,
    currency: "BRL",
    expected_close_date: "2026-11-20",
    recurring_value_cents: 50_000,
    recurring_period: "monthly",
    recurring_months: 12,
  },
];

function authOk() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER,
      email: "a@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "pt-BR" as const,
      organizations: [{ organization_id: ORG, organization_name: "Org", role: "agent" }],
    },
    org: { orgId: ORG, name: "Org", role: "agent" as const },
  } as never);
}

function reqGet() {
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/forecast`, { method: "GET" });
}

const routeContext = { params: Promise.resolve({ id: PIPE }) };

interface ForecastBody {
  data: {
    fonte: string;
    meses: Array<{
      moeda: string;
      mes: string;
      bruto_cents: number;
      ponderado_cents: number;
      n: number;
      unico: { bruto_cents: number; ponderado_cents: number };
      recorrente_mensal: { bruto_cents: number; ponderado_cents: number };
    }>;
    totais: Array<{
      moeda: string;
      bruto_cents: number;
      ponderado_cents: number;
      n: number;
      unico: { bruto_cents: number; ponderado_cents: number };
      recorrente_mensal: { bruto_cents: number; ponderado_cents: number };
    }>;
    sem_data: Array<{
      moeda: string;
      unico: { bruto_cents: number; ponderado_cents: number };
      recorrente_mensal: { bruto_cents: number; ponderado_cents: number };
    }>;
    recorrencia_nao_mensal: Array<{ moeda: string; bruto_cents: number; n: number }>;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/forecast — both components (#3602)", () => {
  it("⭐ returns one-time 300,000/150,000 and monthly recurring 50,000/25,000 — no field totals 350,000", async () => {
    authOk();
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: TWO_DEALS,
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("./route");
    const res = await GET(reqGet(), routeContext);
    expect(res.status).toBe(200);

    const rawBody = await res.clone().text();
    const body = JSON.parse(rawBody) as ForecastBody;
    const month = body.data.meses[0];
    expect(month?.mes).toBe("2026-11");
    expect(month?.unico).toEqual({ bruto_cents: 300_000, ponderado_cents: 150_000 });
    expect(month?.recorrente_mensal).toEqual({ bruto_cents: 50_000, ponderado_cents: 25_000 });
    expect(body.data.totais[0]?.unico).toEqual({
      bruto_cents: 300_000,
      ponderado_cents: 150_000,
    });
    expect(body.data.totais[0]?.recorrente_mensal).toEqual({
      bruto_cents: 50_000,
      ponderado_cents: 25_000,
    });

    // Backward compatibility: flat fields contain ONLY the one-time value.
    expect(month?.bruto_cents).toBe(300_000);
    expect(month?.ponderado_cents).toBe(150_000);

    // The full JSON does not contain the sum of both components.
    expect(rawBody).not.toContain("350000");
    expect(rawBody).not.toContain("175000");
  });

  it("the read requests all three recurring columns from the database (without them there is no second component)", async () => {
    authOk();
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: TWO_DEALS,
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("./route");
    await GET(reqGet(), routeContext);

    const dealColumns = session.consultas.find((c) => c.tabela === "crm_leads")?.colunas ?? "";
    expect(dealColumns).toContain("recurring_value_cents");
    expect(dealColumns).toContain("recurring_period");
    expect(dealColumns).toContain("recurring_months");
    // The one-time value is still read: the first component is unchanged.
    expect(dealColumns).toContain("value_cents");
  });

  it("organization with NO recurrence: monthly recurring is ZERO (not null), and the response stays readable", async () => {
    authOk();
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: [
        {
          id: "so-unico",
          organization_id: ORG,
          pipeline_id: PIPE,
          stage_id: "qualificada",
          status: "open",
          value_cents: 100_000,
          currency: "BRL",
          expected_close_date: "2026-11-10",
          // The column exists and is null — this is what PostgREST returns today.
          recurring_value_cents: null,
          recurring_period: null,
          recurring_months: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("./route");
    const res = await GET(reqGet(), routeContext);
    const body = (await res.json()) as ForecastBody;

    expect(body.data.totais[0]?.unico).toEqual({ bruto_cents: 100_000, ponderado_cents: 50_000 });
    expect(body.data.totais[0]?.recorrente_mensal).toEqual({
      bruto_cents: 0,
      ponderado_cents: 0,
    });
    expect(body.data.meses[0]?.recorrente_mensal).toEqual({
      bruto_cents: 0,
      ponderado_cents: 0,
    });
    expect(body.data.recorrencia_nao_mensal).toEqual([]);
    // Zero is a number; `null` would mean absence and consumers would sum it as NaN.
    expect(body.data.totais[0]?.recorrente_mensal.bruto_cents).not.toBeNull();
  });

  it("deal without an expected date: recurrence appears in the 'no date' bucket", async () => {
    authOk();
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: [
        {
          id: "sem-data",
          organization_id: ORG,
          pipeline_id: PIPE,
          stage_id: "qualificada",
          status: "open",
          value_cents: 0,
          currency: "BRL",
          expected_close_date: null,
          recurring_value_cents: 80_000,
          recurring_period: "monthly",
          recurring_months: null,
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("./route");
    const res = await GET(reqGet(), routeContext);
    const body = (await res.json()) as ForecastBody;

    expect(body.data.meses).toEqual([]);
    expect(body.data.sem_data).toHaveLength(1);
    expect(body.data.sem_data[0]?.recorrente_mensal).toEqual({
      bruto_cents: 80_000,
      ponderado_cents: 40_000,
    });
  });

  it("pipeline from another organization still returns 404 — the new slice does not open access", async () => {
    authOk();
    const session = fakeClient({ crm_pipelines: [], crm_stages: [], crm_leads: [] });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("./route");
    expect((await GET(reqGet(), routeContext)).status).toBe(404);
  });

  it("insufficient role → forwards the requireRole response without creating a client", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {}),
    });

    const { GET } = await import("./route");
    expect((await GET(reqGet(), routeContext)).status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("crm_get_pipeline_forecast — the MCP tool returns the SAME two components", () => {
  it("⭐ handler returns one-time and monthly recurring values per bucket, using period-value names", async () => {
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: TWO_DEALS,
    });

    const ctxMcp = {
      organizationId: ORG,
      requestId: "req-3602",
      supabase: session.client,
    } as unknown as McpContext;

    const { crmGetPipelineForecast } = await import("@/lib/mcp/tools/pipelines");
    const result = (await crmGetPipelineForecast.handler(
      { pipeline_id: PIPE },
      ctxMcp,
    )) as unknown as ForecastBody["data"];

    expect(result.meses[0]?.unico).toEqual({
      bruto_cents: 300_000,
      ponderado_cents: 150_000,
    });
    expect(result.meses[0]?.recorrente_mensal).toEqual({
      bruto_cents: 50_000,
      ponderado_cents: 25_000,
    });
    // The tool reads the SAME select as the route: without these columns, the component would be zero
    // and the model would say "there is no recurrence" for customers who have it.
    const columns = session.consultas.find((c) => c.tabela === "crm_leads")?.colunas ?? "";
    expect(columns).toContain("recurring_value_cents");
  });

  it("organization without recurrence: the tool returns zero monthly recurrence, never an absent field", async () => {
    const session = fakeClient({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [CALIBRATED_STAGE],
      crm_leads: [
        {
          id: "so-unico",
          organization_id: ORG,
          pipeline_id: PIPE,
          stage_id: "qualificada",
          status: "open",
          value_cents: 100_000,
          currency: "BRL",
          expected_close_date: "2026-11-10",
        },
      ],
    });

    const ctxMcp = {
      organizationId: ORG,
      requestId: "req-3602",
      supabase: session.client,
    } as unknown as McpContext;

    const { crmGetPipelineForecast } = await import("@/lib/mcp/tools/pipelines");
    const result = (await crmGetPipelineForecast.handler(
      { pipeline_id: PIPE },
      ctxMcp,
    )) as unknown as ForecastBody["data"];

    expect(result.totais[0]?.recorrente_mensal).toEqual({
      bruto_cents: 0,
      ponderado_cents: 0,
    });
  });
});
