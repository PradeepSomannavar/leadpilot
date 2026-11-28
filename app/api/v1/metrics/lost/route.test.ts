import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const WINDOW = "?from=2026-09-01T00:00:00.000Z&to=2026-10-01T00:00:00.000Z";
const URL = `http://localhost/api/v1/metrics/lost${WINDOW}`;

/** PostgREST's `max_rows = 1000`: the cut is the SERVER's, not `.limit()`'s. */
const MAX_ROWS = 1000;
/** The ceiling declared in the route: 5 pages of 1000 = 5000. */
const MAX_PAGES = 5;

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

      const executar = (range: [number, number] | null) => {
        if (errorAt === table) {
          return { data: null, count: null, error: { message: "falhou" } } as const;
        }
        const base = (dataset[table] ?? []).filter((l) => filters.every((f) => f(l)));
        const slice = range ? base.slice(range[0], range[1] + 1) : base;
        return {
          data: slice.slice(0, MAX_ROWS),
          count: pediuCount ? base.length : null,
          error: null,
        } as const;
      };

      const builder: Record<string, unknown> = {};
      builder.select = (_columns: string, options?: { count?: string }) => {
        pediuCount = options?.count === "exact";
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
          (l) =>
            l[column] !== null && l[column] !== undefined && String(l[column]) >= String(value),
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
        return Promise.resolve(executar([start, end]));
      };
      // The path of whoever did NOT paginate (and the sabotage's): also cut at 1000.
      builder.limit = (n: number) => {
        const response = executar(null);
        return Promise.resolve({
          ...response,
          data: (response.data ?? []).slice(0, Math.min(n, MAX_ROWS)),
        });
      };
      builder.then = (
        ok?: (v: ReturnType<typeof executar>) => unknown,
        error?: (e: unknown) => unknown,
      ): Promise<unknown> => Promise.resolve(executar(null)).then(ok, error);
      return builder;
    },
  };
  return { consultas: queries, client };
}

const PIPELINES: Row[] = [{ id: "f1", settings: { lost_reasons: ["price"] } }];
const STAGES: Row[] = [{ id: "S1", name: "Proposal" }];

function loss(i: number, partial: Row = {}): Row {
  return {
    id: `p${String(i).padStart(4, "0")}`,
    organization_id: ORG_ID,
    status: "lost",
    lost_reason: "price",
    lost_from_stage_id: "S1",
    value_cents: 100,
    currency: "BRL",
    pipeline_id: "f1",
    closed_at: "2026-09-15T12:00:00.000Z",
    ...partial,
  };
}

function makeDataset(): { crm_leads: Row[]; crm_pipelines: Row[]; crm_stages: Row[] } {
  return { crm_leads: [], crm_pipelines: PIPELINES, crm_stages: STAGES };
}

async function call(url = URL): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(url));
}

function allowed(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: fakeUser(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

function body(res: Response): Promise<Record<string, unknown>> {
  return res.json().then((r) => (r as { data: Record<string, unknown> }).data);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/metrics/lost", () => {
  it("reads all 1,200 losses despite PostgREST's 1,000 ceiling (issue #2548)", async () => {
    allowed();
    const N = 1200;
    const dataset = makeDataset();
    dataset.crm_leads = Array.from({ length: N }, (_, i) => loss(i));
    const { consultas: queries, client } = fakeSupabase(dataset);
    vi.mocked(createAdminClient).mockReturnValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const data = await body(res);

    // With `.limit(LIMIT)` this would be 1000: the server cuts at max_rows.
    expect(data.total).toBe(N);
    expect(data.truncado).toBe(false);
    expect(data.porMoeda).toEqual([{ moeda: "BRL", quantidade: N, valor_cents: N * 100 }]);

    const pages = queries.filter((c) => c.tabela === "crm_leads");
    expect(pages.map((c) => c.faixas[0])).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    // Stable order: the most RECENT period is left if the ceiling cuts.
    expect(pages.map((c) => c.ordens)).toEqual([
      ["closed_at", "id"],
      ["closed_at", "id"],
    ]);
    // Exact `count` ONLY on the first page — it's what proves the end.
    expect(pages.map((c) => c.contou)).toEqual([true, false]);
    expect(pages[0]?.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["status", "lost"],
      ["closed_at >=", "2026-09-01T00:00:00.000Z"],
      ["closed_at <", "2026-10-01T00:00:00.000Z"],
    ]);
    // The supporting tables stay in a single read.
    expect(queries.filter((c) => c.tabela !== "crm_leads")).toHaveLength(2);
  });

  it("above the 5,000-row ceiling responds truncado: true", async () => {
    allowed();
    const N = MAX_PAGES * 1000 + 1;
    const dataset = makeDataset();
    dataset.crm_leads = Array.from({ length: N }, (_, i) => loss(i));
    const { consultas: queries, client } = fakeSupabase(dataset);
    vi.mocked(createAdminClient).mockReturnValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const data = await body(res);

    expect(data.total).toBe(MAX_PAGES * 1000);
    expect(data.truncado).toBe(true);
    const pages = queries.filter((c) => c.tabela === "crm_leads");
    expect(pages.map((c) => c.faixas[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [3000, 3999],
      [4000, 4999],
    ]);
  });

  it("counts only the window and doesn't count a move between pipelines as a loss", async () => {
    allowed();
    const dataset = makeDataset();
    dataset.crm_leads = [
      loss(1, { closed_at: "2026-08-15T12:00:00.000Z" }), // excluded: before from
      loss(2, { closed_at: "2026-10-15T12:00:00.000Z" }), // excluded: after to
      loss(3, { status: "open" }), // out: it isn't a loss
      loss(4, { lost_reason: MOTIVO_DA_TRANSFERENCIA }), // remains live at the destination
      loss(5), // the only match
    ];
    const { client } = fakeSupabase(dataset);
    vi.mocked(createAdminClient).mockReturnValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const data = await body(res);
    expect(data.total).toBe(1);
    expect(data.truncado).toBe(false);
    expect(data.porMotivo as Array<{ chave: string; quantidade: number }>).toEqual([
      { chave: "price", quantidade: 1 },
    ]);
  });

  it("a read error becomes 500", async () => {
    allowed();
    const { client } = fakeSupabase(makeDataset(), "crm_leads");
    vi.mocked(createAdminClient).mockReturnValue(client as never);

    const res = await call();
    expect(res.status).toBe(500);
    const error = (await res.json()) as { error: { message: string } };
    expect(error.error.message).toContain("falhou");
  });

  it("read refused for a non-manager doesn't touch the database", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
    } as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL));
    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("an inverted window (from >= to) responds 422 without touching the database", async () => {
    allowed();
    const { consultas: queries, client } = fakeSupabase(makeDataset());
    vi.mocked(createAdminClient).mockReturnValue(client as never);

    const res = await call(
      "http://localhost/api/v1/metrics/lost?from=2026-10-01T00:00:00.000Z&to=2026-09-01T00:00:00.000Z",
    );
    expect(res.status).toBe(422);
    expect(queries).toHaveLength(0);
  });
});
