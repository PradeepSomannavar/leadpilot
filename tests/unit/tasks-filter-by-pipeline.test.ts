import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "77777777-7777-4777-8777-777777777777";

function session(role: Role = "agent") {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}


function doSupabase() {
  const filters: Array<[string, string, unknown]> = [];
  const selects: string[] = [];
  const elo: Record<string, unknown> = {};
  for (const metodo of ["order", "limit", "in", "gte", "lte"]) elo[metodo] = () => elo;
  elo.select = (columns: string) => (selects.push(columns), elo);
  elo.eq = (column: string, value: unknown) => (filters.push(["eq", column, value]), elo);
  elo.is = (column: string, value: unknown) => (filters.push(["is", column, value]), elo);
  elo.then = (response: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(response);
  vi.mocked(createClient).mockResolvedValue({ from: () => elo } as never);
  return { filtros: filters, selects };
}

async function list(qs: string) {
  const { GET } = await import("@/app/api/v1/tasks/route");
  return GET(new NextRequest(`http://localhost/api/v1/tasks${qs}`));
}

describe("GET /api/v1/tasks?pipeline_id=", () => {
  it("⭐ filters by the BUSINESS funnel of the task, and joining the business becomes mandatory", async () => {
    session();
    const { filtros: filters, selects } = doSupabase();
    const response = await list(`?aberto=true&pipeline_id=${PIPELINE}`);
    expect(response.status).toBe(200);
    expect(filters).toContainEqual(["eq", "lead.pipeline_id", PIPELINE]);
    expect(selects[0]).toContain("lead:crm_leads!inner(");
  });

  it("without the parameter, the query is as before: common join (loose task remains in the list) and without funnel filter", async () => {
    session();
    const { filtros: filters, selects } = doSupabase();
    await list("?aberto=true");
    expect(selects[0]).toContain("lead:crm_leads(");
    expect(selects[0]).not.toContain("!inner");
    expect(filters.filter(([, column]) => column === "lead.pipeline_id")).toEqual([]);

    expect(filters).toContainEqual(["eq", "organization_id", ORG]);
  });

  it("matches the person responsible: both filters enter the same query", async () => {
    session();
    const { filtros: filters } = doSupabase();
    await list(`?assigned_to=me&pipeline_id=${PIPELINE}`);
    expect(filters).toContainEqual(["eq", "assigned_to", ANA]);
    expect(filters).toContainEqual(["eq", "lead.pipeline_id", PIPELINE]);
  });

  it("value that is not id is rejected (422), does not turn 'all funnels' silent", async () => {
    session();
    doSupabase();
    const response = await list("?pipeline_id=vendas");
    expect(response.status).toBe(422);
  });
});

describe("the screen filter → the route parameter", () => {
  it("the screen sends the chosen funnel to the route (the wire that disappears without noise)", () => {
    const screen = readFileSync("app/app/tasks/_components/TasksClient.tsx", "utf8");
    expect(screen).toMatch(/pipeline_id: funil === "todos" \? undefined : funil/);
    expect(screen).toMatch(/aria-label=\{t\("Pipeline"\)\}/);
    const hook = readFileSync("hooks/tasks/useTasks.ts", "utf8");
    expect(hook).toMatch(/params\.set\("pipeline_id", filtros\.pipeline_id\)/);
    const page = readFileSync("app/app/tasks/page.tsx", "utf8");
    expect(page).toMatch(/\.eq\("is_archived", false\)/);
    expect(page).toMatch(/\.eq\("organization_id", activeOrg\.orgId\)/);
  });
});
