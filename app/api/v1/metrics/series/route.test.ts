import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const WINDOW = "from=2026-10-01T03:00:00.000Z&to=2026-10-31T03:00:00.000Z";
const MAX_ROWS = 1000;

type Row = Record<string, unknown>;

function fakeSupabase(dataset: Record<string, Row[]>) {
  const queries: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
  const client = {
    from(table: string) {
      const record = { tabela: table, filtros: [] as Array<[string, unknown]> };
      queries.push(record);
      const filters: Array<(l: Row) => boolean> = [];
      let pediuCount = false;
      const base = () => (dataset[table] ?? []).filter((l) => filters.every((f) => f(l)));

      const builder: Record<string, unknown> = {};
      builder.select = (_c: string, options?: { count?: string }) => {
        pediuCount = options?.count === "exact";
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        record.filtros.push([column, value]);
        filters.push((l) => l[column] === value);
        return builder;
      };
      builder.gte = (column: string, value: unknown) => {
        record.filtros.push([`${column} >=`, value]);
        filters.push((l) => typeof l[column] === "string" && String(l[column]) >= String(value));
        return builder;
      };
      builder.lt = (column: string, value: unknown) => {
        record.filtros.push([`${column} <`, value]);
        filters.push((l) => typeof l[column] === "string" && String(l[column]) < String(value));
        return builder;
      };
      builder.order = () => builder;
      builder.range = (start: number, end: number) => {
        const all = base();
        return Promise.resolve({
          data: all.slice(start, end + 1).slice(0, MAX_ROWS),
          count: pediuCount ? all.length : null,
          error: null,
        });
      };
      builder.maybeSingle = () => Promise.resolve({ data: base()[0] ?? null, error: null });
      return builder;
    },
  };
  return { consultas: queries, client };
}

function allowed(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR", organizations: [] } as unknown as AuthUser,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

function win(id: string, closedAt: string, organizationId = ORG_ID): Row {
  return { id, organization_id: organizationId, status: "won", closed_at: closedAt };
}

async function call(query: string): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(`http://localhost/api/v1/metrics/serie?${query}`));
}

type Payload = {
  baldes: Array<{ balde: string; ganhos: number }>;
  total: number;
  truncado: boolean;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/metrics/serie", () => {
  it("refuses (403) whoever is below the floor, without touching the database", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
    } as never);

    const res = await call(WINDOW);
    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("the organization comes from the cookie, even with a forged ?organization_id= in the query", async () => {
    allowed();
    const { consultas: queries, client } = fakeSupabase({
      organizations: [{ id: ORG_ID, timezone: "UTC" }],
      crm_leads: [
        win("meu", "2026-10-10T12:00:00.000Z"),
        win("alheio", "2026-10-10T12:00:00.000Z", OTHER_ORG),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${WINDOW}&organization_id=${OTHER_ORG}`);
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Payload }).data;
    expect(body.total).toBe(1);

    const reads = queries.filter((c) => c.tabela === "crm_leads");
    expect(reads.length).toBeGreaterThan(0);
    for (const c of reads) expect(c.filtros).toContainEqual(["organization_id", ORG_ID]);
    expect(queries.find((c) => c.tabela === "organizations")?.filtros).toEqual([["id", ORG_ID]]);
  });

  it("granularity outside the list is refused (422), never treated as day", async () => {
    allowed();
    const res = await call(`${WINDOW}&granularidade=trimestre`);
    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("a window with from >= to is refused (422)", async () => {
    allowed();
    const res = await call("from=2026-10-10T00:00:00.000Z&to=2026-10-10T00:00:00.000Z");
    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("above the 5-page ceiling responds truncado: true", async () => {
    allowed();
    const N = 5 * MAX_ROWS + 1;
    const { client } = fakeSupabase({
      organizations: [{ id: ORG_ID, timezone: "UTC" }],
      crm_leads: Array.from({ length: N }, (_, i) => win(`g${i}`, "2026-10-10T12:00:00.000Z")),
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(WINDOW);
    const body = ((await res.json()) as { data: Payload }).data;
    expect(body.truncado).toBe(true);
    expect(body.total).toBe(5 * MAX_ROWS);
  });

  it("the buckets turn over in the organization's timezone: 23:30 in São Paulo stays on the local day", async () => {
    allowed();
    const { client } = fakeSupabase({
      organizations: [{ id: ORG_ID, timezone: "America/Sao_Paulo" }],
      // 2026-10-21 23:30 -03:00.
      crm_leads: [win("noite", "2026-10-22T02:30:00.000Z")],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${WINDOW}&granularidade=dia`);
    const body = ((await res.json()) as { data: Payload }).data;
    expect(body.baldes.find((b) => b.ganhos === 1)?.balde).toBe("2026-10-21");
  });

  it("a timezone Intl refuses falls back to the product default, without bringing the route down", async () => {
    allowed();
    const { client } = fakeSupabase({
      organizations: [{ id: ORG_ID, timezone: "São Paulo" }],
      crm_leads: [win("noite", "2026-10-22T02:30:00.000Z")],
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(WINDOW);
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Payload }).data;
    expect(body.baldes.find((b) => b.ganhos === 1)?.balde).toBe("2026-10-21");
  });
});
