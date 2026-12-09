import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/installation/modulos", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isModuleEnabled: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BETO = "33333333-3333-4333-8333-333333333333";
const SETOR = "77777777-7777-4777-8777-777777777777";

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


function doSupabase(members: { data: unknown; error: unknown }) {
  const filters: Record<string, Array<[string, string, unknown]>> = {};
  function chain(table: string, answer: { data: unknown; error: unknown }) {
    const anotados = (filters[table] ??= []);
    const elo: Record<string, unknown> = {};
    for (const metodo of ["order", "limit", "gte", "lte", "select"]) elo[metodo] = () => elo;
    for (const metodo of ["eq", "in", "is"]) {
      elo[metodo] = (column: string, value: unknown) => (anotados.push([metodo, column, value]), elo);
    }
    elo.then = (response: (v: unknown) => unknown) => Promise.resolve(answer).then(response);
    return elo;
  }
  vi.mocked(createClient).mockResolvedValue({
    from: (table: string) =>
      chain(table, table === "attendant_sector_members" ? members : { data: [], error: null }),
  } as never);
  return filters;
}

async function list(qs: string) {
  const { GET } = await import("@/app/api/v1/tasks/route");
  return GET(new NextRequest(`http://localhost/api/v1/tasks${qs}`));
}

describe("GET /api/v1/tasks?sector_id=", () => {
  beforeEach(() => vi.mocked(isModuleEnabled).mockResolvedValue(true));

  it("⭐ filter by the tasks of those in the sector, reading members only from this organization", async () => {
    session();
    const filters = doSupabase({ data: [{ user_id: ANA }, { user_id: BETO }], error: null });
    const response = await list(`?aberto=true&sector_id=${SETOR}`);
    expect(response.status).toBe(200);
    expect(filters.attendant_sector_members).toContainEqual(["eq", "sector_id", SETOR]);
    expect(filters.attendant_sector_members).toContainEqual(["eq", "organization_id", ORG]);
    expect(filters.crm_tasks).toContainEqual(["in", "assigned_to", [ANA, BETO]]);
  });

  it("sector with no one returns empty list, not the entire list", async () => {
    session();
    doSupabase({ data: [], error: null });
    const response = await list(`?sector_id=${SETOR}`);
    expect(response.status).toBe(200);
    expect((await response.json()).data.tasks).toEqual([]);
  });

  it("failure to read sector members is 500, not an empty list silently", async () => {
    session();
    doSupabase({ data: null, error: { message: "boom" } });
    const response = await list(`?sector_id=${SETOR}`);
    expect(response.status).toBe(500);
  });

  it("with the sector module turned off, the filter does not exist: 404", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    session();
    const filters = doSupabase({ data: [{ user_id: ANA }], error: null });
    const response = await list(`?sector_id=${SETOR}`);
    expect(response.status).toBe(404);
    expect(filters.attendant_sector_members ?? []).toEqual([]);
  });

  it("without the parameter, the query is as before and the module is not even consulted", async () => {
    vi.mocked(isModuleEnabled).mockClear();
    session();
    const filters = doSupabase({ data: [], error: null });
    const response = await list("?aberto=true");
    expect(response.status).toBe(200);
    expect(filters.attendant_sector_members).toBeUndefined();
    expect(isModuleEnabled).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/tasks?contact_id= — the conversation panel search (#4630)", () => {
  it("is a single query, filtered by the session organization and contact", async () => {
    session();
    const filters = doSupabase({ data: [], error: null });
    const CONTACT = "44444444-4444-4444-8444-444444444444";
    const response = await list(`?contact_id=${CONTACT}&aberto=true`);
    expect(response.status).toBe(200);
    expect(Object.keys(filters)).toEqual(["crm_tasks"]);
    expect(filters.crm_tasks).toContainEqual(["eq", "organization_id", ORG]);
    expect(filters.crm_tasks).toContainEqual(["eq", "contact_id", CONTACT]);
  });
});

describe("the Tasks screen respects the module being turned off", () => {
  it("only the Tasks screen asks for sectors, with the module turned on; the roster (agent+) only for those who edit", () => {
    const screen = readFileSync("app/app/tasks/_components/TarefasClient.tsx", "utf8");
    expect(screen).toMatch(/useSectors\(setoresLigados\)/);
    expect(screen).toMatch(/useAttendants\(setoresLigados && podeEditar\)/);
    expect(screen).toMatch(/setoresLigados = false/);
    const page = readFileSync("app/app/tasks/page.tsx", "utf8");
    expect(page).toMatch(/setoresLigados=\{await isModuleEnabled\(createAdminClient\(\), "setores"\)\}/);


    for (const file of [
      "app/app/tasks/_components/ListaDeTarefas.tsx",
      "app/app/tasks/_components/QuadroDeTarefas.tsx",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/useSectors\(|useAttendants\(/);
      expect(source, file).toMatch(/setorDoResponsavel = SEM_SETOR/);
    }
  });

  it("the screen sends the chosen sector for the route", () => {
    const screen = readFileSync("app/app/tasks/_components/TarefasClient.tsx", "utf8");
    expect(screen).toMatch(/sector_id: setor === "todos" \? undefined : setor/);
    const hook = readFileSync("hooks/tasks/useTasks.ts", "utf8");
    expect(hook).toMatch(/params\.set\("sector_id", filtros\.sector_id\)/);
  });
});
