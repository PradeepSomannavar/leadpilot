import { beforeEach, describe, expect, it, vi } from "vitest";


const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const OUT = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const USER = "11111111-1111-4111-8111-111111111111";

interface Query {
  table: string;
  op: "select" | "update";
  payload: Record<string, unknown> | null;
  filtros: Record<string, unknown>;
}
type ErrorDb = { code?: string; message: string } | null;
interface Answer {
  data: unknown;
  error: ErrorDb;
}

let responder: (c: Query) => Answer;

let updates: string[] = [];

interface Member {
  organization_id: string;
  organization_name: string;
  role: string;
  org_status: string;
}
const m: Member = { organization_id: ORG, organization_name: "Org A", role: "admin", org_status: "active" };
const mB: Member = { organization_id: ORG_B, organization_name: "Org B", role: "admin", org_status: "active" };


const world = vi.hoisted(() => ({
  membros: [] as unknown[],
  support: null as unknown,
  redirects: [] as string[],
}));

vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    world.redirects.push(destination);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => {
    throw new Error(
      "o passo NÃO pode gravar em `organizations` pelo client de sessão (policy orgs_write_platform_admin)",
    );
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: USER,
    email: "dono@qa.local",
    full_name: "Dona",
    organizations: world.membros,
    support: world.support,
  })),

  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG_B, name: "Org B", role: "admin" })),
}));

import { acceptWelcome } from "@/app/actions/onboarding/acceptWelcome";

async function run(formData: FormData): Promise<void> {
  try {
    await acceptWelcome(formData);
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") return;
    throw err;
  }
}


function customerFalse() {
  const open = (table: string) => {
    const c: Query = { table, op: "select", payload: null, filtros: {} };
    const resolve = () => Promise.resolve(responder(c));
    const b = {
      select: () => b,
      update: (payload: Record<string, unknown>) => {
        c.op = "update";
        c.payload = payload;
        return b;
      },
      eq: (column: string, value: unknown) => {
        c.filtros[column] = value;
        return b;
      },
      is: (column: string, value: unknown) => {
        c.filtros[`is:${column}`] = value;
        return b;
      },
      limit: () => b,
      single: () => resolve(),
      maybeSingle: () => resolve(),
      then: (ok: (r: Answer) => unknown, inValue?: (e: unknown) => unknown) => resolve().then(ok, inValue),
    };
    return b;
  };
  return { from: open } as never;
}

function buildDatabase(world: { jaOnboarded?: boolean } = {}) {
  responder = (c) => {
    if (c.table === "organizations") {
      if (c.op === "select") {

        return {
          data: {
            onboarding_state: {},
            onboarded_at: world.jaOnboarded ? "2026-01-01T00:00:00.000Z" : null,
          },
          error: null,
        };
      }
      updates.push(String(c.filtros.id ?? ""));
      return { data: null, error: null };
    }
    throw new Error(`tabela não dublada no teste: ${c.table}`);
  };
}

function form(orgId: string, name = "Clinica A"): FormData {
  const fd = new FormData();
  fd.set("display_name", name);
  fd.set("timezone", "America/Sao_Paulo");
  fd.set("organization_id", orgId);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  updates = [];
  world.membros = [m, mB];
  world.support = null;
  world.redirects = [];
});

describe("onboarding/welcome: welcome writes to the tab organization, not the active one", () => {
  it("#2068: tab open to A, active org switched to B on submit → writes to A, not B", async () => {
    buildDatabase();



    await run(form(ORG));

    expect(updates).toHaveLength(1);


    expect(updates[0]).toBe(ORG);
    expect(updates[0]).not.toBe(ORG_B);
  });

  it("body id that is NOT membership is refused: it does not record anywhere, not even in the active org", async () => {
    buildDatabase();

    const r = await acceptWelcome(form(OUT));

    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(updates).toEqual([]);
  });

  it("tab for B and org activates B: writes to B (if identity, nothing changes)", async () => {
    buildDatabase();

    await run(form(ORG_B, "Clinica B"));

    expect(updates).toEqual([ORG_B]);
  });

  it("lost link with A, A tab open, B active: refuses and does not save to B", async () => {
    world.membros = [mB];
    buildDatabase();

    const r = await acceptWelcome(form(ORG));

    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(updates).toEqual([]);
  });

  it("org from the SUSPENDED tab (real link), B activates: goes to /account-suspended and does not save", async () => {
    world.membros = [{ ...m, org_status: "suspended" }, mB];
    buildDatabase();

    await run(form(ORG));

    expect(world.redirects).toEqual(["/account-suspended"]);
    expect(updates).toEqual([]);
  });

  it("monitoring (full support, no link) in the monitored org tab is refused", async () => {


    world.membros = [];
    world.support = { organization_id: ORG, name: "Org A", status: "active", access_mode: "full" };
    buildDatabase();

    const r = await acceptWelcome(form(ORG));

    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(updates).toEqual([]);
  });

  it("agency session (#4034) is refused even though the org is active and the client is open", async () => {
    world.membros = [mB];
    world.support = { organization_id: ORG_B, agency_id: ORG, name: "Org B", status: "active", access_mode: "full" };
    buildDatabase();

    const r = await acceptWelcome(form(ORG_B));

    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(updates).toEqual([]);
  });
});
