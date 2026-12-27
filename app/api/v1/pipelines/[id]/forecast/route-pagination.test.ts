import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { createClient } from "@/lib/supabase/server";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const PIPE = "44444444-4444-4444-8444-444444444444";
const OTHER_PIPELINE = "55555555-5555-4555-8555-555555555555";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;
interface Call {
  metodo: string;
  args: unknown[];
}

function database(rowsByTable: Record<string, Row[]>, maxRows = 1000) {
  const queries: Array<{ tabela: string; chamadas: Call[] }> = [];

  const getValue = (row: Row, column: string): unknown => {
    let current: unknown = row;
    for (const part of column.split(".")) {
      current = (current as Record<string, unknown> | null | undefined)?.[part];
    }
    return current;
  };

  const from = (table: string) => {
    let rows = [...(rowsByTable[table] ?? [])];
    let count = false;
    let range: [number, number] | null = null;
    const orders: string[] = [];
    const calls: Call[] = [];
    queries.push({ tabela: table, chamadas: calls });

    const q = {
      select: (cols?: string, opts?: { count?: string }) => {
        calls.push({ metodo: "select", args: [cols, opts] });
        count = opts?.count === "exact";
        return q;
      },
      order: (col: string) => {
        calls.push({ metodo: "order", args: [col] });
        orders.push(col);
        return q;
      },
      range: (de: number, to: number) => {
        calls.push({ metodo: "range", args: [de, to] });
        range = [de, to];
        return q;
      },
      eq: (col: string, value: unknown) => {
        calls.push({ metodo: "eq", args: [col, value] });
        rows = rows.filter((l) => getValue(l, col) === value);
        return q;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) => {
        const ordenadas = [...rows].sort((a, b) => {
          for (const col of orders) {
            const x = getValue(a, col) as string | number;
            const y = getValue(b, col) as string | number;
            if (x !== y) return x < y ? -1 : 1;
          }
          return 0;
        });
        const page = (range ? ordenadas.slice(range[0], range[1] + 1) : ordenadas).slice(
          0,
          maxRows,
        );
        return Promise.resolve({
          data: page,
          error: null,
          count: count ? ordenadas.length : null,
        }).then(ok, error);
      },
    };
    return q;
  };

  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return {
    consultas: queries,
    /** A table's paginated read: the one that uses `.range()`. */
    leituraPaginada(table: string): Call[] {
      const found = queries.find(
        (c) => c.tabela === table && c.chamadas.some((m) => m.metodo === "range"),
      );
      if (!found) throw new Error(`a rota não emitiu leitura paginada de ${table}`);
      return found.chamadas;
    },
  };
}

const argDe = (calls: Call[], metodo: string) =>
  calls.filter((c) => c.metodo === metodo).map((c) => c.args);

const pipeline = (source?: string) => ({
  id: PIPE,
  organization_id: ORG,
  settings: source ? { previsao: { fonte: source } } : null,
});

const stage = {
  id: "e1",
  name: "Qualificada",
  organization_id: ORG,
  pipeline_id: PIPE,
  is_won: false,
  is_lost: false,
  is_archived: false,
  win_probability: 50,
  position: 1000,
};

/** An open R$ 100.00 deal, weighted at 50% by its stage, with a date in 2026-11. */
const deal = (i: number, over: Row = {}): Row => ({
  id: `n${String(i).padStart(5, "0")}`,
  organization_id: ORG,
  pipeline_id: PIPE,
  stage_id: "e1",
  status: "open",
  position_in_stage: (i % 37) * 10,
  value_cents: 10_000,
  currency: "BRL",
  expected_close_date: "2026-11-15",
  recurring_value_cents: null,
  recurring_period: null,
  recurring_months: null,
  ...over,
});

/** A deal's score, with the embed returned by `crm_leads!inner`. */
const score = (
  leadId: string,
  prob: number,
  over: { org?: string; funil?: string; status?: string } = {},
): Row => ({
  lead_id: leadId,
  organization_id: over.org ?? ORG,
  ai_probability: prob,
  crm_leads: { pipeline_id: over.funil ?? PIPE, status: over.status ?? "open" },
});

interface ForecastBody {
  data: {
    totais: Array<{
      n: number;
      bruto_cents: number;
      ponderado_cents: number;
    }>;
    truncado?: true;
  };
}

async function readForecast(): Promise<{ status: number; corpo: ForecastBody; headers: Headers }> {
  const { GET } = await import("./route");
  const res = await GET(
    new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/forecast`, { method: "GET" }),
    { params: Promise.resolve({ id: PIPE }) },
  );
  return { status: res.status, corpo: (await res.json()) as ForecastBody, headers: res.headers };
}

beforeEach(() => {
  vi.clearAllMocks();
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
});

describe("GET /forecast — reads never truncate silently (#4322)", () => {
  it("⭐ (a) deal reads are paginated, organization-scoped, and stably ordered", async () => {
    const reg = database({
      crm_pipelines: [pipeline()],
      crm_stages: [stage],
      crm_leads: [deal(1)],
    });

    const { status } = await readForecast();
    expect(status).toBe(200);

    const calls = reg.leituraPaginada("crm_leads");
    expect(argDe(calls, "eq")).toContainEqual(["organization_id", ORG]);
    expect(argDe(calls, "eq")).toContainEqual(["pipeline_id", PIPE]);
    expect(argDe(calls, "eq")).toContainEqual(["status", "open"]);
    // Only `id`: totals have no display order, and ordering by position could let
    // a card dragged during the read move between pages and disappear from the total.
    expect(argDe(calls, "order").map((a) => a[0])).toEqual(["id"]);
    expect(argDe(calls, "range")[0]).toEqual([0, 999]);
    // The exact `count` on the first page proves where the portfolio ends.
    expect(argDe(calls, "select")[0]?.[1]).toEqual({ count: "exact" });
  });

  it("⭐ (b) ALL 1,200 open deals are included in the total, with no warning", async () => {
    const leads = Array.from({ length: 1200 }, (_, i) => deal(i));
    database({ crm_pipelines: [pipeline()], crm_stages: [stage], crm_leads: leads });

    const { status, corpo: body, headers } = await readForecast();
    expect(status).toBe(200);

    // Silent truncation at 1,000 is the bug: 200 deals (R$ 20,000
    // gross) disappeared from the forecast without any error.
    expect(body.data.totais[0]?.n).toBe(1200);
    expect(body.data.totais[0]?.bruto_cents).toBe(1200 * 10_000);
    expect(body.data.totais[0]?.ponderado_cents).toBe(1200 * 5_000);
    expect(body.data.truncado).toBeUndefined();
    expect(headers.get("X-Previsao-Truncada")).toBeNull();
  });

  it("⭐ (c) with AI as the source, scores are pipeline-scoped and all over 1,000 are included", async () => {
    // 1,100 deals, all with score 100: stage weighting would be 50%, AI weighting 100%.
    // Reading only 1,000 scores would silently drop 100 deals to 50%.
    const leads = Array.from({ length: 1100 }, (_, i) => deal(i));
    const fromPipeline = leads.map((l) => score(l.id as string, 100));
    // 4,500 scores from ANOTHER pipeline and 1 from another organization: the
    // organization total (5,601) exceeds 5 pages, but the pipeline total (1,100) does not.
    const deFora = Array.from({ length: 4500 }, (_, i) =>
      score(`x${String(i).padStart(5, "0")}`, 10, { funil: OTHER_PIPELINE }),
    );
    const fromOtherOrg = score("y00000", 10, { org: OTHER_ORG });

    const reg = database({
      crm_pipelines: [pipeline("ia_quando_houver")],
      crm_stages: [stage],
      crm_leads: leads,
      crm_lead_scores: [...fromPipeline, ...deFora, fromOtherOrg],
    });

    const { status, corpo: body, headers } = await readForecast();
    expect(status).toBe(200);

    expect(body.data.totais[0]?.n).toBe(1100);
    expect(body.data.totais[0]?.ponderado_cents).toBe(1100 * 10_000);
    expect(body.data.truncado).toBeUndefined();
    expect(headers.get("X-Previsao-Truncada")).toBeNull();

    // Query shape: filter by pipeline and organization, order by `lead_id`
    // (the primary key), and use an exact `count` to prove the end.
    const calls = reg.leituraPaginada("crm_lead_scores");
    const columns = String(argDe(calls, "select")[0]?.[0] ?? "");
    expect(columns).toContain("crm_leads!inner");
    expect(argDe(calls, "eq")).toContainEqual(["organization_id", ORG]);
    expect(argDe(calls, "eq")).toContainEqual(["crm_leads.pipeline_id", PIPE]);
    expect(argDe(calls, "order").map((a) => a[0])).toEqual(["lead_id"]);
    expect(argDe(calls, "select")[0]?.[1]).toEqual({ count: "exact" });
  });

  it("⭐ (d) when the end cannot be proven, WARN instead of staying silent", async () => {
    // 5,200 > 5 pages × 1,000: the loop reaches its limit without reaching `count`.
    const leads = Array.from({ length: 5200 }, (_, i) => deal(i));
    database({ crm_pipelines: [pipeline()], crm_stages: [stage], crm_leads: leads });

    const { status, corpo: body, headers } = await readForecast();
    expect(status).toBe(200);

    expect(body.data.truncado).toBe(true);
    expect(headers.get("X-Previsao-Truncada")).toBe("1");
    // The result is honest about itself: a slice of 5,000, not the full portfolio.
    expect(body.data.totais[0]?.n).toBe(5000);
  });

  it("(e) a deal from ANOTHER organization is excluded from the total", async () => {
    database({
      crm_pipelines: [pipeline()],
      crm_stages: [stage],
      crm_leads: [deal(1), deal(2), deal(3, { organization_id: OTHER_ORG })],
    });

    const { corpo: body } = await readForecast();
    expect(body.data.totais[0]?.n).toBe(2);
  });
});
