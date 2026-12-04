import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { responsavelDoFiltro } from "@/lib/tarefas/filtro-de-responsavel";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BETO = "66666666-6666-4666-8666-666666666666";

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
  const elo: Record<string, unknown> = {};
  for (const metodo of ["select", "order", "limit", "in", "gte", "lte"]) elo[metodo] = () => elo;
  elo.eq = (column: string, value: unknown) => (filters.push(["eq", column, value]), elo);
  elo.is = (column: string, value: unknown) => (filters.push(["is", column, value]), elo);
  elo.then = (response: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(response);
  vi.mocked(createClient).mockResolvedValue({ from: () => elo } as never);
  return filters;
}

async function list(qs: string) {
  const { GET } = await import("@/app/api/v1/tasks/route");
  return GET(new NextRequest(`http://localhost/api/v1/tasks${qs}`));
}

describe("GET /api/v1/tasks?assigned_to=", () => {
  it("with a member's id, filters by HIS tasks", async () => {
    session();
    const filters = doSupabase();
    const response = await list(`?aberto=true&assigned_to=${BETO}`);
    expect(response.status).toBe(200);
    expect(filters).toContainEqual(["eq", "assigned_to", BETO]);
  });

  it("`ninguem` brings the SEM responsible (is null), not everyone's", async () => {
    session();
    const filters = doSupabase();
    const response = await list("?assigned_to=ninguem");
    expect(response.status).toBe(200);
    expect(filters).toContainEqual(["is", "assigned_to", null]);
    expect(filters.filter(([op, column]) => op === "eq" && column === "assigned_to")).toEqual([]);
  });

  it("without the parameter, does not filter by responsible party — the behavior as before", async () => {
    session();
    const filters = doSupabase();
    await list("?aberto=true");
    expect(filters.filter(([, column]) => column === "assigned_to")).toEqual([]);

    expect(filters).toContainEqual(["eq", "organization_id", ORG]);
  });

  it("`me` is resolved by the SESSION user, not a browser id", async () => {
    session();
    const filters = doSupabase();
    const response = await list("?assigned_to=me");
    expect(response.status).toBe(200);
    expect(filters).toContainEqual(["eq", "assigned_to", ANA]);
  });

  it("value that is not id nor `ninguem` is rejected (422), does not become 'all' in silence", async () => {
    session();
    doSupabase();
    const response = await list("?assigned_to=mariana");
    expect(response.status).toBe(422);
  });
});

describe("the screen filter → the route parameter", () => {
  it("all = no parameter; my = `me` (the route resolves through the session); nobody and id pass as they are", () => {
    expect(responsavelDoFiltro("todos")).toBeUndefined();
    expect(responsavelDoFiltro("eu")).toBe("me");
    expect(responsavelDoFiltro("ninguem")).toBe("ninguem");
    expect(responsavelDoFiltro(BETO)).toBe(BETO);
  });

  it("the screen uses the filter and sends it to the route (the wire that disappears without noise)", () => {
    const screen = readFileSync("app/app/tasks/_components/TarefasClient.tsx", "utf8");
    expect(screen).toMatch(/assigned_to: responsavelDoFiltro\(responsavel\)/);
    expect(screen).toMatch(/aria-label=\{t\("Responsável"\)\}/);
    const hook = readFileSync("hooks/tasks/useTasks.ts", "utf8");
    expect(hook).toMatch(/params\.set\("assigned_to", filtros\.assigned_to\)/);
  });
});
