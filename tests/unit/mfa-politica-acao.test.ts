import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "admin" as string,
  settings: {} as Record<string, unknown>,
  updates: [] as unknown[],
  audits: [] as Array<Record<string, unknown>>,
  emDivida: false,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async (e: Record<string, unknown>) => { state.audits.push(e); }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "u1", is_platform_admin: false, support: null }),
  resolveActiveOrg: async () => ({ orgId: "o1", role: state.role }),
  sessionAal: async () => "aal2",
  isMfaEnrolled: async () => true,
  isMfaOutstanding: async () => state.emDivida,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: state.settings }, error: null }) }) }),
      update: (v: unknown) => ({ eq: async () => { state.updates.push(v); return { error: null }; } }),
    }),
  }),
}));

import { definirExigenciaDeMfa } from "@/app/actions/auth/politicaDeMfa";

beforeEach(() => {
  state.role = "admin";
  state.settings = {};
  state.updates = [];
  state.audits = [];
  state.emDivida = false;
});

describe("definirExigenciaDeMfa (#2163)", () => {
  it("anyone who is not an admin is rejected and nothing is recorded", async () => {
    state.role = "manager";
    const r = await definirExigenciaDeMfa({ minRole: "agent", graceDays: 0 });
    expect(r.ok).toBe(false);
    expect(state.updates).toHaveLength(0);
  });

  it("admin with factor NOT proven in this session is also rejected at the minimum level and grace period", async () => {
    state.emDivida = true;
    const r = await definirExigenciaDeMfa({ minRole: "agent", graceDays: 7 });
    expect(r.ok).toBe(false);
    expect(state.updates).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  it("paper outside the list and grace period outside 0..30 are refused", async () => {
    expect((await definirExigenciaDeMfa({ minRole: "owner" as never, graceDays: 0 })).ok).toBe(false);
    expect((await definirExigenciaDeMfa({ minRole: "agent", graceDays: 31 })).ok).toBe(false);
    expect((await definirExigenciaDeMfa({ minRole: "agent", graceDays: 1.5 })).ok).toBe(false);
    expect(state.updates).toHaveLength(0);
  });

  it("input that is neither boolean nor valid object is REFUSED, does not turn 'off'", async () => {
    state.settings = { security: { mfa_required: true, mfa_required_min_role: "agent", mfa_grace_days: 0 } };
    const r = await definirExigenciaDeMfa("admin" as never);
    expect(r.ok).toBe(false);
    expect(state.updates).toHaveLength(0);
  });

  it("writes the three keys + legacy boolean, and audits previous and new", async () => {
    const r = await definirExigenciaDeMfa({ minRole: "agent", graceDays: 7 });
    expect(r.ok).toBe(true);
    const sec = (state.updates[0] as { settings: { security: Record<string, unknown> } }).settings.security;
    expect(sec.mfa_required).toBe(true);
    expect(sec.mfa_required_min_role).toBe("agent");
    expect(sec.mfa_grace_days).toBe(7);
    expect(typeof sec.mfa_policy_changed_at).toBe("string");
    expect(state.audits[0]?.action).toBe("security.mfa_exigida");
    expect(state.audits[0]?.metadata).toEqual({
      papel_minimo_anterior: "none",
      papel_minimo_novo: "agent",
      dias_de_carencia_anterior: 0,
      dias_de_carencia_novo: 7,
    });
  });

  it("same value (legacy true = admin) does not rewrite or audit", async () => {
    state.settings = { security: { mfa_required: true } };
    const r = await definirExigenciaDeMfa({ minRole: "admin", graceDays: 0 });
    expect(r.ok).toBe(true);
    expect(state.updates).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });
});
