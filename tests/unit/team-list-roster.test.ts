import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser, activeOrganizationWithoutGate, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),


  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));


vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const MANAGER_ID = "cccccccc-1111-4000-8000-000000000004";
const ORG_ID = "cccccccc-0000-4000-8000-000000000001";

const ROSTER = [
  { user_id: "u-viewer", role: "viewer" },
  { user_id: "u-agent-a", role: "agent" },
  { user_id: "u-agent-b", role: "agent" },
  { user_id: MANAGER_ID, role: "manager" },
  { user_id: "u-admin", role: "admin" },
].map((m) => ({
  ...m,
  invited_at: null,
  accepted_at: "2026-07-18T00:00:00Z",
  revoked_at: null,
  created_at: "2026-07-18T00:00:00Z",
}));


interface QuerySpy {
  eqCalls: Array<[string, unknown]>;
}

function makeSupabaseStub(rows: Array<Record<string, unknown>>, spy: QuerySpy) {
  const selectChain = {
    eq: (col: string, val: unknown) => {
      spy.eqCalls.push([col, val]);
      return selectChain;
    },
    is: () => selectChain,
    order: () => Promise.resolve({ data: rows, error: null }),
  };
  return {
    from: (table: string) => {
      if (table !== "user_organizations") throw new Error(`unexpected table ${table}`);
      return { select: () => selectChain };
    },

    rpc: async (fn: string) =>
      fn === "fn_user_role_in_org"
        ? { data: "manager", error: null }
        : { data: null, error: null },
  };
}

function managerSession(rows: Array<Record<string, unknown>>, spy: QuerySpy) {
  const user: AuthUser = {
    id: MANAGER_ID,
    email: "manager@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  };
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "manager" });
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "manager", org_status: "active" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(makeSupabaseStub(rows, spy) as any);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/team — full roster for manager (G6-06)", () => {
  it("manager receives ALL members that the RLS-scoped query delivers (5), not 1", async () => {
    const spy: QuerySpy = { eqCalls: [] };
    managerSession(ROSTER, spy);
    const { GET } = await import("@/app/api/v1/team/route");
    const response = await GET(new NextRequest("http://localhost/api/v1/team"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ user_id: string; role: string }> };
    expect(body.data).toHaveLength(5);
    expect(body.data.map((m) => m.role).sort()).toEqual(
      ["admin", "agent", "agent", "manager", "viewer"],
    );
  });

  it("the query is org-scoped and does NOT filter by user_id (the roster comes only from RLS)", async () => {
    const spy: QuerySpy = { eqCalls: [] };
    managerSession(ROSTER, spy);
    const { GET } = await import("@/app/api/v1/team/route");
    await GET(new NextRequest("http://localhost/api/v1/team"));
    expect(spy.eqCalls).toContainEqual(["organization_id", ORG_ID]);
    expect(spy.eqCalls.some(([col]) => col === "user_id")).toBe(false);
  });
});
