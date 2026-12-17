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
import { OnboardingError, patchOnboardingState } from "@/app/actions/onboarding/_shared";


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

function buildDatabase(opts: { onboardedAt: string | null }) {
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

describe("patchOnboardingState: already configured organization is not rewritten", () => {
  it("org with onboarded_at: launches org_ja_configurada and display_name/onboarding_state are intact", async () => {
    buildDatabase({ onboardedAt: "2026-01-01T00:00:00.000Z" });
    const stateBefore = structuredClone(row.onboarding_state);

    const error = await patchOnboardingState(
      ORG,
      { welcome: { accepted_at: "2026-02-02T00:00:00.000Z", timezone: "America/Sao_Paulo", display_name: "Clínica Nova" } },
      { display_name: "Clínica Nova", timezone: "America/Sao_Paulo" },
      { soNoWizard: true },
    ).then(
      () => null,
      (e: unknown) => e,
    );


    expect(error).toBeInstanceOf(OnboardingError);
    expect((error as OnboardingError).code).toBe("org_ja_configurada");
    expect((error as OnboardingError).message).toBe("Organization already set up.");
    expect(row.display_name).toBe("Nome Antigo");
    expect(row.onboarding_state).toEqual(stateBefore);
    expect(writes).toEqual([]);
  });

  it("control: org with null onboarded_at continues recording normally", async () => {
    buildDatabase({ onboardedAt: null });

    await patchOnboardingState(
      ORG,
      { welcome: { accepted_at: "2026-02-02T00:00:00.000Z", timezone: "America/Sao_Paulo", display_name: "Clínica Nova" } },
      { display_name: "Clínica Nova", timezone: "America/Sao_Paulo" },
      { soNoWizard: true },
    );

    expect(writes).toHaveLength(1);
    expect(row.display_name).toBe("Clínica Nova");
    expect(row.onboarding_state).toEqual({
      welcome: {
        accepted_at: "2026-02-02T00:00:00.000Z",
        timezone: "America/Sao_Paulo",
        display_name: "Clínica Nova",
      },
    });
    expect(row.onboarded_at).toBeNull();
  });

  it("without soNoWizard (the other steps) the configured org continues recording, as before #2113", async () => {
    buildDatabase({ onboardedAt: "2026-01-01T00:00:00.000Z" });

    await patchOnboardingState(ORG, { teste: { skipped: true } });

    expect(writes).toHaveLength(1);
    expect(row.onboarding_state).toMatchObject({ teste: { skipped: true } });
  });

  it("old tab sending welcome after end: exits to /app/inbox and nothing is recorded", async () => {
    buildDatabase({ onboardedAt: "2026-01-01T00:00:00.000Z" });

    const r = await run(form("Clínica Nova"));

    expect(r).toBe("REDIRECT");
    expect(world.redirects).toEqual(["/app/inbox"]);
    expect(row.display_name).toBe("Nome Antigo");
    expect(writes).toEqual([]);
  });
});
