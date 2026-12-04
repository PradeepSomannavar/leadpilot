import { beforeEach, describe, expect, it, vi } from "vitest";


const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";

interface Row {
  id: string;
  display_name: string;
  onboarding_state: Record<string, unknown>;
  onboarded_at: string | null;
}


let row: Row;

let writes: Record<string, unknown>[] = [];

interface Query {
  table: string;
  op: "select" | "update";
  payload: Record<string, unknown> | null;
  filtros: Record<string, unknown>;
  colunas: string;
}
type ErrorDb = { code?: string; message: string } | null;
interface Answer {
  data: unknown;
  error: ErrorDb;
}

let responder: (c: Query) => Answer;


const world = vi.hoisted(() => ({
  membros: [] as unknown[],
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
    throw new Error("o submit não pode gravar em `organizations` pelo client de sessão");
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: USER,
    email: "dono@qa.local",
    full_name: "Dona",
    organizations: world.membros,
    support: null,
  })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Org Antiga", role: "admin" })),
}));

import { acceptWelcome } from "@/app/actions/onboarding/acceptWelcome";


function customerFalse() {
  const open = (table: string) => {
    const c: Query = { table, op: "select", payload: null, filtros: {}, colunas: "" };
    const resolve = () => Promise.resolve(responder(c));
    const b = {
      select: (columns?: string) => {
        if (typeof columns === "string") c.colunas = columns;
        return b;
      },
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
      maybeSingle: () =>
        resolve().then((r) => ({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data })),
      then: (ok: (r: Answer) => unknown, inValue?: (e: unknown) => unknown) => resolve().then(ok, inValue),
    };
    return b;
  };
  return { from: open } as never;
}

function buildDatabase(opts: { onboardedAt: string | null; falhaDb?: string }) {
  row = {
    id: ORG,
    display_name: "Nome Antigo",
    onboarding_state: {
      welcome: {
        accepted_at: "2026-01-01T00:00:00.000Z",
        timezone: "America/Sao_Paulo",
        display_name: "Nome Antigo",
      },
    },
    onboarded_at: opts.onboardedAt,
  };
  writes = [];
  responder = (c) => {
    if (c.table !== "organizations") throw new Error(`tabela não dublada no teste: ${c.table}`);
    if (c.op === "select") {
      return { data: { onboarding_state: row.onboarding_state, onboarded_at: row.onboarded_at }, error: null };
    }
    if (opts.falhaDb) return { data: null, error: { message: opts.falhaDb } };
    const idBate = String(c.filtros.id ?? "") === row.id;
    const filterOnboarded = c.filtros["is:onboarded_at"];
    const onboardedBate =
      !("is:onboarded_at" in c.filtros) || (filterOnboarded === null && row.onboarded_at === null);
    if (!idBate || !onboardedBate) return { data: [], error: null };
    writes.push({ ...(c.payload ?? {}) });
    row = { ...row, ...(c.payload as Partial<Row>) };
    return { data: [{ id: row.id }], error: null };
  };
}

function form(name = "Clínica Nova"): FormData {
  const fd = new FormData();
  fd.set("display_name", name);
  fd.set("timezone", "America/Sao_Paulo");
  fd.set("organization_id", ORG);
  return fd;
}


async function run(formData: FormData) {
  try {
    return await acceptWelcome(formData);
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") return "REDIRECT" as const;
    throw err;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  world.membros = [{ organization_id: ORG, organization_name: "Org Antiga", role: "admin", org_status: "active" }];
  world.redirects = [];
});

describe("acceptWelcome: organization already configured does not show db_error on the screen (#2146)", () => {
  it("org already configured: submit goes to /app/inbox and never returns db_error", async () => {
    buildDatabase({ onboardedAt: "2026-01-01T00:00:00.000Z" });

    const r = await run(form("Clínica Nova"));

    expect(r).toBe("REDIRECT");
    expect(world.redirects).toEqual(["/app/inbox"]);

    expect(writes).toEqual([]);
    expect(row.display_name).toBe("Nome Antigo");
  });

  it("control: real bank error continues db_error with the same details as today", async () => {
    buildDatabase({ onboardedAt: null, falhaDb: "permission denied for table organizations" });

    const r = await run(form("Clínica Nova"));

    expect(r).toEqual({
      ok: false,
      error: "db_error",
      details: "permission denied for table organizations",
    });
    expect(world.redirects).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("control: invalid input continues invalid_input with zod flatten", async () => {
    buildDatabase({ onboardedAt: null });


    const r = await run(form("x"));

    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
    const details = (r as { details?: { fieldErrors?: Record<string, string[]> } }).details;
    expect(details?.fieldErrors?.display_name).toEqual([
      "Too small: expected string to have >=2 characters",
    ]);
    expect(world.redirects).toEqual([]);

    expect(writes).toEqual([]);
  });
});
