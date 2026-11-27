import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET } from "./route";

vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdmin: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const USER = "11111111-1111-4111-8111-111111111111";
const ORG_A = "22222222-2222-4222-8222-222222222222";
const ORG_B = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;
type Predicate = (row: Row) => boolean;

/** Service-role client stub: chains, filters, and SORTS for real, and is thenable. */
function dubleAdmin(
  tables: Record<string, Row[]>,
  shouldFail?: (table: string, callNumber: number) => boolean,
) {
  const calls: Record<string, number> = {};
  function query(
    table: string,
    predicados: Predicate[] = [],
    sortOrder?: (a: Row, b: Row) => number,
    rowLimit = 1000,
  ) {
    const rows = () => {
      const filtradas = (tables[table] ?? []).filter((l) => predicados.every((p) => p(l)));
      return (sortOrder ? [...filtradas].sort(sortOrder) : filtradas).slice(0, rowLimit);
    };
    const api: Record<string, unknown> = {
      select: () => query(table, predicados, sortOrder),
      eq: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value], sortOrder),
      is: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value], sortOrder),
      not: (column: string, op: string, value: unknown) =>
        query(
          table,
          [
            ...predicados,
            (l) =>
              op === "in"
                ? !String(value).slice(1, -1).split(",").includes(String(l[column]))
                : l[column] !== value,
          ],
          sortOrder,
        ),
      in: (column: string, values: unknown[]) =>
        query(table, [...predicados, (l) => values.includes(l[column])], sortOrder),
      limit: (n: number) => query(table, predicados, sortOrder, Math.min(n, 1000)),
      gt: (column: string, value: string) =>
        query(table, [...predicados, (l) => String(l[column]) > value], sortOrder, rowLimit),
      gte: (column: string, value: string) =>
        query(table, [...predicados, (l) => String(l[column]) >= value], sortOrder, rowLimit),
      lt: (column: string, value: string) =>
        query(table, [...predicados, (l) => String(l[column]) < value], sortOrder, rowLimit),
      order: (column: string, opts?: { ascending?: boolean }) =>
        query(table, predicados, (a, b) => {
          const direction = opts?.ascending === false ? -1 : 1;
          return (
            direction *
            (typeof a[column] === "number"
              ? Number(a[column] ?? 0) - Number(b[column] ?? 0)
              : String(a[column] ?? "").localeCompare(String(b[column] ?? "")))
          );
        }),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: { data: Row[] | null; error: unknown }) => unknown) =>
        resolve(
          shouldFail?.(table, (calls[table] = (calls[table] ?? 0) + 1))
            ? { data: null, error: { code: "timeout" } }
            : { data: rows(), error: null },
        ),
    };
    return api;
  }
  return { from: (table: string) => query(table) };
}

function org(id: string, displayName: string): Row {
  return { id, display_name: displayName, slug: id.slice(0, 6) };
}

function publishedAgent(over: Row = {}): Row {
  return {
    organization_id: ORG_A,
    name: "Agente A",
    priority: 0,
    published_version_id: "88888888-8888-4888-8888-888888888888",
    archived_at: null,
    ...over,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.mocked(requirePlatformAdmin).mockReset();
  vi.mocked(requirePlatformAdmin).mockResolvedValue({ user: { id: USER } } as never);
  vi.mocked(audit).mockClear();
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(createAdminClient).mockReturnValue(
    dubleAdmin({ organizations: [org(ORG_A, "Cliente A"), org(ORG_B, "Cliente B")] }) as never,
  );
});

function callRoute() {
  return GET(new NextRequest("http://localhost/api/v1/admin/usage?range=30d"));
}

describe("GET /api/v1/admin/usage — agent in the portfolio", () => {
  it("rejects users who are not platform admins", async () => {
    vi.mocked(requirePlatformAdmin).mockRejectedValue(new Error("nope"));

    const res = await callRoute();

    expect(res.status).toBe(403);
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });

  it("returns each organization's published agent name", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A"), org(ORG_B, "Cliente B")],
        ai_agents: [
          publishedAgent(),
          publishedAgent({ organization_id: ORG_B, name: "Agente B" }),
        ],
      }) as never,
    );

    const body = await (await callRoute()).json();
    const byOrg = Object.fromEntries(
      body.data.tenants.map((t: { organization_id: string; agent_name: string | null }) => [
        t.organization_id,
        t.agent_name,
      ]),
    );

    expect(byOrg[ORG_A]).toBe("Agente A");
    expect(byOrg[ORG_B]).toBe("Agente B");
  });

  it("an agent without a published version does not count as serving", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A")],
        ai_agents: [publishedAgent({ published_version_id: null })],
      }) as never,
    );

    const body = await (await callRoute()).json();

    expect(body.data.tenants[0].agent_name).toBeNull();
  });

  it("an archived agent does not count as serving", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A")],
        ai_agents: [publishedAgent({ archived_at: "2026-08-01T00:00:00.000Z" })],
      }) as never,
    );

    const body = await (await callRoute()).json();

    expect(body.data.tenants[0].agent_name).toBeNull();
  });

  it("when two agents are published, the higher-priority one wins", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A")],
        ai_agents: [
          publishedAgent({ name: "Prioridade baixa", priority: 0 }),
          publishedAgent({ name: "Prioridade alta", priority: 10 }),
        ],
      }) as never,
    );

    const body = await (await callRoute()).json();

    expect(body.data.tenants[0].agent_name).toBe("Prioridade alta");
  });

  it("an agent from another organization does not appear in this organization's row", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A")],
        ai_agents: [publishedAgent({ organization_id: ORG_B, name: "Do vizinho" })],
      }) as never,
    );

    const body = await (await callRoute()).json();

    expect(body.data.tenants).toHaveLength(1);
    expect(body.data.tenants[0].agent_name).toBeNull();
  });
});

describe("usage without a 1,000-row cutoff", () => {
  it("aggregates the table and series over the same 1,501 calls", async () => {
    const now = new Date().toISOString();
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "Cliente A")],
        llm_calls: Array.from({ length: 1501 }, (_, i) => ({
          id: String(i).padStart(6, "0"),
          organization_id: ORG_A,
          created_at: now,
          input_tokens: 2,
          output_tokens: 3,
          cost_cents: i === 1500 ? null : 1,
        })),
      }) as never,
    );
    const res = await callRoute();
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.tenants[0].ai_invocations_count).toBe(1501);
    expect(data.tenants[0].ai_tokens_total).toBe(7505);
    expect(data.tenants[0].ai_cost_cents).toBe(1500);
    expect(data.tenants[0].ai_unpriced_count).toBe(1);
    expect(data.series.ai_cost.reduce((n: number, d: { cents: number }) => n + d.cents, 0)).toBe(
      1500,
    );
  });
});

describe("measurement period and failures", () => {
  it("does not return a partial total if the second page fails", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin(
        {
          organizations: [org(ORG_A, "A")],
          llm_calls: Array.from({ length: 600 }, (_, i) => ({
            id: String(i).padStart(6, "0"),
            organization_id: ORG_A,
            created_at: new Date().toISOString(),
            cost_cents: 1,
          })),
        },
        (t, n) => t === "llm_calls" && n === 2,
      ) as never,
    );
    const res = await callRoute();
    expect(res.status).toBe(500);
    expect((await res.json()).data).toBeUndefined();
  });
  it("uses the same UTC bounds for the table and series", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-04T15:00:00Z"));
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "A")],
        llm_calls: [
          "2026-10-05T23:59:59Z",
          "2026-10-06T00:00:00Z",
          "2026-11-04T23:59:59Z",
          "2026-11-05T00:00:00Z",
        ].map((created_at, i) => ({
          id: String(i),
          organization_id: ORG_A,
          created_at,
          cost_cents: 1,
        })),
      }) as never,
    );
    const { data } = await (await callRoute()).json();
    expect(data.tenants[0].ai_invocations_count).toBe(2);
    expect(data.series.ai_cost).toHaveLength(30);
    expect(data.series.ai_cost[0]).toEqual({ date: "2026-10-06", cents: 1 });
    expect(data.series.ai_cost[29]).toEqual({ date: "2026-11-04", cents: 1 });
  });
  it("preserves the organization filter on every page", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      dubleAdmin({
        organizations: [org(ORG_A, "A"), org(ORG_B, "B")],
        llm_calls: Array.from({ length: 1201 }, (_, i) => ({
          id: String(i).padStart(6, "0"),
          organization_id: i % 2 === 0 ? ORG_A : ORG_B,
          created_at: new Date().toISOString(),
          cost_cents: 1,
        })),
      }) as never,
    );
    const { data } = await (
      await GET(new NextRequest(`http://localhost/api/v1/admin/usage?range=30d&tenant_id=${ORG_A}`))
    ).json();
    expect(data.tenants).toHaveLength(1);
    expect(data.tenants[0].ai_invocations_count).toBe(601);
    expect(data.series.ai_cost.reduce((s: number, x: { cents: number }) => s + x.cents, 0)).toBe(
      601,
    );
  });
});

it("excludes internal messages from the table and series, including after the first page", async () => {
  const now = new Date().toISOString();
  vi.mocked(createAdminClient).mockReturnValue(
    dubleAdmin({
      organizations: [org(ORG_A, "A")],
      contacts: [{ id: "personal", organization_id: ORG_A, is_personal: true }],
      messages: Array.from({ length: 1502 }, (_, i) => ({
        id: String(i).padStart(6, "0"),
        organization_id: ORG_A,
        created_at: now,
        contact_id: i === 1501 ? "personal" : "commercial",
      })),
      conversations: Array.from({ length: 1501 }, (_, i) => ({
        id: String(i).padStart(6, "0"),
        organization_id: ORG_A,
        created_at: now,
      })),
    }) as never,
  );
  const { data } = await (await callRoute()).json();
  expect(data.tenants[0].messages_count).toBe(1501);
  expect(data.tenants[0].conversations_count).toBe(1501);
  expect(data.series.messages.reduce((s: number, x: { count: number }) => s + x.count, 0)).toBe(
    1501,
  );
});
