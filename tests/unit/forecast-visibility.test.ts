import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const ORG = "22222222-2222-4222-8222-222222222222";
const PIPE = "44444444-4444-4444-8444-444444444444";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Row = Record<string, unknown>;

function customerFake(
  rowsByTable: Record<string, Row[]>,
  options: { visibilityOwn?: boolean } = {},
) {
  const tables: string[] = [];
  const filters: Array<[string, unknown]> = [];

  const from = (table: string) => {
    tables.push(table);
    let rows = [...(rowsByTable[table] ?? [])];
    if (table === "crm_leads" && options.visibilityOwn) {
      rows = rows.filter((l) => l.owner_user_id === USER);
    }


    const functionvalueOfnativecode = (row: Row, column: string): unknown => {
      const [head, ...rest] = column.split(".");
      let current: unknown = row[head as string];
      for (const part of rest) {
        current = (current as Record<string, unknown> | null | undefined)?.[part];
      }
      return current;
    };
    let count = false;
    let range: [number, number] | null = null;
    const orders: string[] = [];
    const run = () => {
      const ordenadas = [...rows].sort((a, b) => {
        for (const col of orders) {
          const x = functionvalueOfnativecode(a, col) as string | number;
          const y = functionvalueOfnativecode(b, col) as string | number;
          if (x === y) continue;
          return x < y ? -1 : 1;
        }
        return 0;
      });
      const page = range ? ordenadas.slice(range[0], range[1] + 1) : ordenadas;
      return { data: page, error: null, count: count ? ordenadas.length : null };
    };
    const q: {
      select: (cols?: string, opts?: { count?: string }) => typeof q;
      order: (col: string) => typeof q;
      range: (ofValue: number, until: number) => typeof q;
      eq: (col: string, value: unknown) => typeof q;
      maybeSingle: () => Promise<{ data: Row | null; error: null }>;
      then: (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) => Promise<unknown>;
    } = {
      select: (colsLocal, opts) => {
        count = opts?.count === "exact";
        return q;
      },
      order: (col) => {
        orders.push(col);
        return q;
      },
      range: (ofValue, until) => {
        range = [ofValue, until];
        return q;
      },
      eq: (col, value) => {
        filters.push([col, value]);
        rows = rows.filter((l) => functionvalueOfnativecode(l, col) === value);
        return q;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok, error) => Promise.resolve(run()).then(ok, error),
    };
    return q;
  };

  return { client: { from } as never, tabelas: tables, filtros: filters };
}

const PIPELINE_ROW = {
  id: PIPE,
  organization_id: ORG,
  settings: null as Record<string, unknown> | null,
};
const STAGE_ROW = {
  id: "etapa-1",
  name: "Proposal",
  organization_id: ORG,
  pipeline_id: PIPE,
  is_won: false,
  is_lost: false,
  is_archived: false,
  win_probability: 50,
};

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
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/forecast`, {
    method: "GET",
  });
}

const ctx = { params: Promise.resolve({ id: PIPE }) };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/forecast — visibility", () => {
  it("with visibility_mode own, the attendant sees ONLY their own businesses", async () => {
    authOk();



    const session = customerFake(
      {
        crm_pipelines: [PIPELINE_ROW],
        crm_stages: [STAGE_ROW],
        crm_leads: [
          {
            id: "meu",
            organization_id: ORG,
            pipeline_id: PIPE,
            stage_id: "etapa-1",
            status: "open",
            value_cents: 100_000,
            currency: "BRL",
            expected_close_date: "2026-10-10",
            owner_user_id: USER,
          },
          {
            id: "do-outro",
            organization_id: ORG,
            pipeline_id: PIPE,
            stage_id: "etapa-1",
            status: "open",
            value_cents: 900_000,
            currency: "BRL",
            expected_close_date: "2026-10-10",
            owner_user_id: OTHER,
          },
        ],
      },
      { visibilityOwn: true },
    );
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("@/app/api/v1/pipelines/[id]/forecast/route");
    const response = await GET(reqGet(), ctx);
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      data: {
        totais: Array<{
          moeda: string;
          bruto_cents: number;
          ponderado_cents: number;
          n: number;
          unico: { bruto_cents: number; ponderado_cents: number };
          recorrente_mensal: { bruto_cents: number; ponderado_cents: number };
        }>;
      };
    };



    expect(body.data.totais).toEqual([
      {
        moeda: "BRL",
        bruto_cents: 100_000,
        ponderado_cents: 50_000,
        n: 1,
        unico: { bruto_cents: 100_000, ponderado_cents: 50_000 },
        recorrente_mensal: { bruto_cents: 0, ponderado_cents: 0 },
      },
    ]);


    expect(createAdminClient).not.toHaveBeenCalled();
    expect(createClient).toHaveBeenCalledTimes(1);
  });

  it("filters by JWT organization_id on every read", async () => {
    authOk();

    const session = customerFake({
      crm_pipelines: [PIPELINE_ROW],
      crm_stages: [STAGE_ROW],
      crm_leads: [],
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("@/app/api/v1/pipelines/[id]/forecast/route");
    await GET(reqGet(), ctx);

    const orgsConsulted = session.filtros.filter(
      ([col, value]) => col === "organization_id" && value === ORG,
    );

    expect(orgsConsulted).toHaveLength(3);
  });

  it("role smaller than agent → requireRole's response, without even opening client", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {}),
    });

    const { GET } = await import("@/app/api/v1/pipelines/[id]/forecast/route");
    const response = await GET(reqGet(), ctx);

    expect(response.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("funnel from another organization → 404, without leaking that it exists", async () => {
    authOk();

    const session = customerFake({
      crm_pipelines: [],
      crm_stages: [],
      crm_leads: [],
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("@/app/api/v1/pipelines/[id]/forecast/route");
    const response = await GET(reqGet(), ctx);

    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Pipeline not found");
  });

  it("source 'ia_ Quando_houver' reads the AI score along", async () => {
    authOk();

    const session = customerFake({
      crm_pipelines: [
        {
          id: PIPE,
          organization_id: ORG,
          settings: { previsao: { fonte: "ia_quando_houver" } },
        },
      ],
      crm_stages: [STAGE_ROW],
      crm_leads: [
        {
          id: "meu",
          organization_id: ORG,
          pipeline_id: PIPE,
          stage_id: "etapa-1",
          status: "open",
          value_cents: 100_000,
          currency: "BRL",
          expected_close_date: "2026-10-10",
        },
      ],
      crm_lead_scores: [
        {
          lead_id: "meu",
          organization_id: ORG,
          ai_probability: 80,
          crm_leads: { pipeline_id: PIPE, status: "open" },
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(session.client);

    const { GET } = await import("@/app/api/v1/pipelines/[id]/forecast/route");
    const response = await GET(reqGet(), ctx);
    const body = (await response.json()) as {
      data: { fonte: string; totais: Array<{ ponderado_cents: number }> };
    };

    expect(body.data.fonte).toBe("ia_quando_houver");

    expect(body.data.totais[0]?.ponderado_cents).toBe(80_000);
    expect(session.tabelas).toContain("crm_lead_scores");
  });
});
