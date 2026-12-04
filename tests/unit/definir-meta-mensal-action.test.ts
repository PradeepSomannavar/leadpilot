import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

let role = "manager";
let inDebt = false;
let existing: { id: string; alvo: number } | null = null;
const inseridas: Array<Record<string, unknown>> = [];
const updated: Array<{ valores: Record<string, unknown>; filtros: Array<[string, unknown]> }> = [];
const readingsByOrg: unknown[] = [];
const auditadas: Array<Record<string, unknown>> = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    auditadas.push(e);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: USER,
    is_platform_admin: false,
    platform_admin_scope: null,
    support: null,
  })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Store", role: role })),
  isMfaOutstanding: vi.fn(async () => inDebt),
}));

function chainOfReading() {
  const c = {
    select: () => c,
    eq: (column: string, value: unknown) => {
      if (column === "organization_id") readingsByOrg.push(value);
      return c;
    },
    is: () => c,
    maybeSingle: async () => ({ data: existing, error: null }),
  };
  return c;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      ...chainOfReading(),
      insert: async (row: Record<string, unknown>) => {
        inseridas.push(row);
        return { error: null };
      },
      update: (values: Record<string, unknown>) => {
        const filters: Array<[string, unknown]> = [];
        updated.push({ valores: values, filtros: filters });
        const u = {
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return u;
          },
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
        return u;
      },
    }),
  }),
}));

const { definirMetaMensal: setGoalMensal } = await import("@/app/actions/settings/definirMetaMensal");

beforeEach(() => {
  role = "manager";
  inDebt = false;
  existing = null;
  inseridas.length = 0;
  updated.length = 0;
  readingsByOrg.length = 0;
  auditadas.length = 0;
});

describe("definirMetaMensal", () => {
  it.each(["manager", "admin"])("%s records the company's goal", async (p) => {
    role = p;
    expect(await setGoalMensal({ periodo: "2026-10", alvo: 40 })).toEqual({ ok: true });
    expect(inseridas).toEqual([
      expect.objectContaining({
        organization_id: ORG,
        periodo: "2026-10-01",
        indicador: "vendas_ganhas",
        pipeline_id: null,
        alvo: 40,
        created_by: USER,
      }),
    ]);
    expect(auditadas).toEqual([
      expect.objectContaining({ action: "crm_meta.created", organizationId: ORG }),
    ]);
  });

  it.each(["agent", "viewer"])("%s → forbidden_role, and nothing is recorded or audited", async (p) => {
    role = p;
    expect(await setGoalMensal({ periodo: "2026-10", alvo: 40 })).toEqual({
      ok: false,
      error: "forbidden_role",
    });
    expect(inseridas).toEqual([]);
    expect(updated).toEqual([]);
    expect(auditadas).toEqual([]);
  });

  it("session owing the code → mfa_required, and nothing is read, written or audited", async () => {
    inDebt = true;
    expect(await setGoalMensal({ periodo: "2026-10", alvo: 40 })).toEqual({
      ok: false,
      error: "mfa_required",
    });
    expect(readingsByOrg).toEqual([]);
    expect(inseridas).toEqual([]);
    expect(auditadas).toEqual([]);
  });

  it("organization comes from session: an organization_id in the input is ignored", async () => {
    const input = { periodo: "2026-10", alvo: 40, organization_id: "outra" } as unknown as Parameters<
      typeof setGoalMensal
    >[0];
    expect(await setGoalMensal(input)).toEqual({ ok: true });
    expect(readingsByOrg).toEqual([ORG]);
    expect(inseridas[0]?.organization_id).toBe(ORG);
  });

  it("re-record the same month UPDATE the organization line and audit from how much to how much", async () => {
    existing = { id: "meta-1", alvo: 40 };
    expect(await setGoalMensal({ periodo: "2026-10", alvo: 25 })).toEqual({ ok: true });
    expect(inseridas).toEqual([]);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.valores).toEqual(expect.objectContaining({ alvo: 25 }));
    expect(updated[0]?.filtros).toEqual([
      ["id", "meta-1"],
      ["organization_id", ORG],
    ]);
    expect(auditadas).toEqual([
      expect.objectContaining({
        action: "crm_meta.updated",
        resourceId: "meta-1",
        metadata: expect.objectContaining({ alvo: 25, alvo_anterior: 40 }),
      }),
    ]);
  });

  it("month out of format is refused before any reading", async () => {
    const r = await setGoalMensal({ periodo: "2026-13", alvo: 40 });
    expect(r).toEqual(expect.objectContaining({ ok: false, error: "validation_failed" }));
    expect(readingsByOrg).toEqual([]);
  });
});
