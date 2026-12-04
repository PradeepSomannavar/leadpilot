import { beforeEach, describe, expect, it, vi } from "vitest";
import { salvarRegrasDeConversaoGoogle } from "@/app/actions/settings/salvarRegrasDeConversaoGoogle";

const mock = vi.hoisted(() => ({
  user: vi.fn(),
  org: vi.fn(),
  mfa: vi.fn(),
  support: vi.fn(),
  admin: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mock.user,
  resolveActiveOrg: mock.org,
  isMfaOutstanding: mock.mfa,
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: mock.support }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/audit", () => ({ audit: mock.audit }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const LEGADA = "33333333-3333-4333-8333-333333333333";

const rule = (stage_id: string, over: Record<string, unknown> = {}) => ({
  stage_id,
  enabled: true,
  label: "Qualified lead",
  google_action_id: "42",
  category: "QUALIFIED_LEAD" as const,
  included_in_conversions: true,
  channel: "todos" as const,
  ...over,
});

let stagesValid: string[];
let existing: Array<Record<string, unknown>>;
let upserts: Array<{ linhas: Array<Record<string, unknown>>; onConflict: string }>;
let updates: Array<{ valores: Record<string, unknown>; filtros: Array<[string, unknown]> }>;
let filtersOfReading: Array<[string, unknown]>;

beforeEach(() => {
  vi.clearAllMocks();
  stagesValid = [A, B];
  existing = [];
  upserts = [];
  updates = [];
  filtersOfReading = [];
  mock.user.mockResolvedValue({ id: "u", is_platform_admin: false });
  mock.org.mockResolvedValue({ orgId: "org-autenticada", role: "admin" });
  mock.support.mockReturnValue(false);
  mock.mfa.mockResolvedValue(false);
  mock.admin.mockReturnValue({
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      let updating: Record<string, unknown> | null = null;
      const resolve = () => {
        if (updating) {
          updates.push({ valores: updating, filtros: filters });
          return { data: null, error: null };
        }
        filtersOfReading.push(...filters);
        if (table === "crm_stages") {
          const requests = (filters.find(([k]) => k === "id:in")?.[1] ?? []) as string[];
          return {
            data: requests.filter((id) => stagesValid.includes(id)).map((id) => ({ id })),
            error: null,
          };
        }
        return { data: existing, error: null };
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        in: (k: string, v: unknown) => {
          filters.push([`${k}:in`, v]);
          return q;
        },
        update: (v: Record<string, unknown>) => {
          updating = v;
          return q;
        },
        upsert: async (rows: Array<Record<string, unknown>>, options: { onConflict: string }) => {
          upserts.push({ linhas: rows, onConflict: options.onConflict });
          return { error: null };
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok),
      };
      return q;
    },
  });
});

describe("save conversion rules per step", () => {
  it("new rule gains event Stage:<uuid>, in the authenticated organization, and is audited", async () => {
    expect(await salvarRegrasDeConversaoGoogle([rule(A), rule(B, { enabled: false })])).toEqual({
      ok: true,
    });
    expect(filtersOfReading).toContainEqual(["organization_id", "org-autenticada"]);
    expect(filtersOfReading).toContainEqual(["is_won", false]);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.onConflict).toBe("organization_id,stage_id");

    expect(upserts[0]!.linhas).toHaveLength(1);
    expect(upserts[0]!.linhas[0]).toMatchObject({
      organization_id: "org-autenticada",
      stage_id: A,
      event_name: `Etapa:${A}`,
      google_action_id: "42",
    });
    expect(mock.audit).toHaveBeenCalledOnce();
  });
  it("the migrated qualification keeps the name QualifiedLead and the one that disappears from the list is turned off, not deleted", async () => {
    existing = [
      { stage_id: A, event_name: "QualifiedLead", label: "Antiga", google_action_id: "9" },
      { stage_id: LEGADA, event_name: `Etapa:${LEGADA}`, label: "X", google_action_id: "8" },
    ];
    expect(await salvarRegrasDeConversaoGoogle([rule(A)])).toEqual({ ok: true });
    expect(upserts[0]!.linhas[0]).toMatchObject({ stage_id: A, event_name: "QualifiedLead" });
    expect(updates).toHaveLength(1);
    expect(updates[0]!.valores).toMatchObject({ enabled: false });
    expect(updates[0]!.filtros).toContainEqual(["organization_id", "org-autenticada"]);
    expect(updates[0]!.filtros).toContainEqual(["stage_id:in", [LEGADA]]);
  });
  it("turning off an existing rule with no action preserves the recorded action (NOT NULL columns)", async () => {
    existing = [
      { stage_id: A, event_name: `Etapa:${A}`, label: "Antiga", google_action_id: "9" },
    ];
    await salvarRegrasDeConversaoGoogle([
      rule(A, { enabled: false, google_action_id: "", label: "" }),
    ]);
    expect(upserts[0]!.linhas[0]).toMatchObject({
      enabled: false,
      google_action_id: "9",
      label: "Antiga",
    });
  });
  it("stage from another organization or closed is refused without writing", async () => {
    stagesValid = [A];
    expect(await salvarRegrasDeConversaoGoogle([rule(A), rule(B)])).toMatchObject({
      error: "etapa_invalida",
    });
    expect(upserts).toHaveLength(0);
  });
  it("rule linked with no action, repeated step and unknown category are rejected", async () => {
    expect(await salvarRegrasDeConversaoGoogle([rule(A, { google_action_id: "" })])).toMatchObject(
      {
        error: "validation_failed",
      },
    );
    expect(await salvarRegrasDeConversaoGoogle([rule(A), rule(A)])).toMatchObject({
      error: "validation_failed",
    });
    expect(
      await salvarRegrasDeConversaoGoogle([rule(A, { category: "VENDA" as never })]),
    ).toMatchObject({ error: "validation_failed" });
    expect(mock.admin).not.toHaveBeenCalled();
  });
  it.each(["agent", "viewer", "manager"])("paper %s does not change rules", async (role) => {
    mock.org.mockResolvedValue({ orgId: "org-autenticada", role });
    expect(await salvarRegrasDeConversaoGoogle([rule(A)])).toMatchObject({
      error: "forbidden_role",
    });
    expect(mock.admin).not.toHaveBeenCalled();
  });
  it("Read-only support and pending MFA blocks", async () => {
    mock.support.mockReturnValue(true);
    expect(await salvarRegrasDeConversaoGoogle([rule(A)])).toMatchObject({
      error: "forbidden_role",
    });
    mock.support.mockReturnValue(false);
    mock.mfa.mockResolvedValue(true);
    expect(await salvarRegrasDeConversaoGoogle([rule(A)])).toMatchObject({
      error: "mfa_required",
    });
    expect(upserts).toHaveLength(0);
  });
});

it("platform administrator in support does not exceed the tenant role", async () => {
  mock.user.mockResolvedValue({ id: "u", is_platform_admin: true, support: {} });
  mock.org.mockResolvedValue({ orgId: "org-autenticada", role: "viewer" });
  expect(await salvarRegrasDeConversaoGoogle([rule(A)])).toEqual({
    ok: false,
    error: "forbidden_role",
  });
  expect(mock.admin).not.toHaveBeenCalled();
});
