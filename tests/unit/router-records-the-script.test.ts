import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  support: vi.fn(),
  admin: vi.fn(),
  pool: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.guard }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.support }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: mocks.pool }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));

import { PUT } from "@/app/api/v1/ai/routers/[id]/members/route";

const ORG = "10000000-0000-4000-8000-000000000001";
const ROUTER = "10000000-0000-4000-8000-000000000002";
const AGENT = "10000000-0000-4000-8000-000000000003";
const SCRIPT = "10000000-0000-4000-8000-000000000004";

function order(flow: string | null) {
  return new NextRequest(`http://localhost/api/v1/ai/routers/${ROUTER}/members`, {
    method: "PUT",
    body: JSON.stringify({
      members: [
        { agent_id: AGENT, intent_name: "financiar", intent_description: "quer financiar", examples: [], flow_pointer_id: flow },
      ],
    }),
  });
}

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  mocks.support.mockResolvedValue(null);
  mocks.guard.mockResolvedValue({ ok: true, user: { id: AGENT, idioma: "pt-BR" }, org: { orgId: ORG } });
});


function postgres(scriptValido: boolean) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("from ai_routers")) return { rows: [{ id: ROUTER }] };
      if (sql.includes("from ai_agents")) return { rows: [{ id: AGENT }] };
      if (sql.includes("from followup_flow_pointers")) return { rows: scriptValido ? [{ id: SCRIPT }] : [] };
      return { rows: [] };
    }),
  };
  mocks.pool.mockReturnValue({ connect: async () => db });
  vi.stubEnv("SUPABASE_DB_URL", "postgresql://local-test");
  return queries;
}

describe("Postgres path", () => {
  it("⭐ writes flow_pointer_id to the intent line", async () => {
    const queries = postgres(true);
    const r = await PUT(order(SCRIPT), { params: Promise.resolve({ id: ROUTER }) });
    expect(r.status).toBe(200);
    const insert = queries.find((c) => c.sql.includes("insert into ai_router_members"));
    expect(insert?.sql).toContain("flow_pointer_id");
    expect(insert?.params).toContain(SCRIPT);

    const check = queries.find((c) => c.sql.includes("from followup_flow_pointers"));
    expect(check?.sql).toContain("surface='atendimento'");
    expect(check?.params[0]).toBe(ORG);
  });

  it("⭐ script from another company or common follow-up (the consultation doesn't find it): 422, nothing recorded", async () => {
    const queries = postgres(false);
    const r = await PUT(order(SCRIPT), { params: Promise.resolve({ id: ROUTER }) });
    expect(r.status).toBe(422);
    expect(queries.some((c) => c.sql.startsWith("delete") || c.sql.includes("insert into"))).toBe(false);
    expect(queries.some((c) => c.sql === "rollback")).toBe(true);
  });

  it("without script: writes null and does not even consult flows", async () => {
    const queries = postgres(true);
    const r = await PUT(order(null), { params: Promise.resolve({ id: ROUTER }) });
    expect(r.status).toBe(200);
    expect(queries.some((c) => c.sql.includes("from followup_flow_pointers"))).toBe(false);
    const insert = queries.find((c) => c.sql.includes("insert into ai_router_members"));
    expect(insert?.params[6]).toBeNull();
  });
});


function http(scriptValido: boolean) {
  const inserted: unknown[] = [];
  const filtersDoScript: Array<[string, unknown]> = [];
  const from = vi.fn((table: string) => {
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => {
        if (table === "followup_flow_pointers") filtersDoScript.push([c, v]);
        return chain;
      },
      is: () => chain,
      in: () => chain,
      delete: () => chain,
      upsert: () => chain,
      maybeSingle: async () => ({ data: { id: ROUTER }, error: null }),
      insert: (rows: unknown[]) => {
        inserted.push(...rows);
        return chain;
      },
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({
          data:
            table === "ai_agents"
              ? [{ id: AGENT }]
              : table === "followup_flow_pointers"
                ? scriptValido
                  ? [{ id: SCRIPT }]
                  : []
                : [],
          error: null,
        }).then(resolve),
    };
    return chain;
  });
  mocks.admin.mockReturnValue({ from });
  return { inseridos: inserted, filtrosDoRoteiro: filtersDoScript };
}

describe("HTTP path (installation without SUPABASE_DB_URL)", () => {
  it("⭐ records flow_pointer_id, checking company and surface", async () => {
    const { inseridos: inserted, filtrosDoRoteiro: filtersDoScript } = http(true);
    const r = await PUT(order(SCRIPT), { params: Promise.resolve({ id: ROUTER }) });
    expect(r.status).toBe(200);
    expect(inserted).toEqual([expect.objectContaining({ flow_pointer_id: SCRIPT, organization_id: ORG })]);
    expect(filtersDoScript).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["surface", "atendimento"],
      ]),
    );
  });

  it("⭐ script that the query does not find: 422, nothing entered", async () => {
    const { inseridos: inserted } = http(false);
    const r = await PUT(order(SCRIPT), { params: Promise.resolve({ id: ROUTER }) });
    expect(r.status).toBe(422);
    expect(inserted).toEqual([]);
  });
});
