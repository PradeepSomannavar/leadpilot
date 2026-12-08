import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { isMfaEnrolled, loadAuthUser, isMfaOutstanding, activeOrganizationWithoutGate, resolveActiveOrg } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/server")>();
  return { ...real, loadAuthUser: vi.fn(), resolveActiveOrg: vi.fn(), activeOrganizationWithoutGate: vi.fn() };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/poder-de-plataforma", () => ({ isActingWithPlatformAuthority: vi.fn(async () => false) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

const FAILURE_DO_GETUSER = Object.assign(new Error("fetch failed"), { name: "AuthRetryableFetchError", status: 0 });

function prepare(getUser: () => Promise<unknown>): void {
  vi.mocked(loadAuthUser).mockResolvedValue({
    id: USER_ID,
    email: "admin@teste.local",
    is_platform_admin: false,
    organizations: [],
  } as unknown as AuthUser);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "admin" });
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "admin", org_status: "active" });
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () => ({ data: "admin", error: null })),
    auth: {
      getUser: vi.fn(getUser),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: "aal1", nextLevel: "aal2" },
          error: null,
        })),
      },
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reading of MFA factors — failure returned does not become 'no factor'", () => {
  it("getUser RETURN {data:{user:null}, error}: isMfaEnrolled throws instead of responding false", async () => {
    prepare(async () => ({ data: { user: null }, error: FAILURE_DO_GETUSER }));
    await expect(isMfaEnrolled()).rejects.toBe(FAILURE_DO_GETUSER);
  });

  it("…and isMfaOutstanding does not respond 'no debt' — the routes that call it directly do not release it", async () => {
    prepare(async () => ({ data: { user: null }, error: FAILURE_DO_GETUSER }));
    await expect(isMfaOutstanding()).rejects.toBe(FAILURE_DO_GETUSER);
  });

  it("…and requireRole does NOT return ok:true for session aal1", async () => {
    prepare(async () => ({ data: { user: null }, error: FAILURE_DO_GETUSER }));
    const outcome = await requireRole("admin", { requestId: "req-1" }).then(
      (r) => (r.ok ? "liberou" : `negou ${r.response.status}`),
      () => "lançou",
    );
    expect(outcome).not.toBe("liberou");
  });

  it("CONTROL: reading successful with factor and session aal1 remains blocked with 403", async () => {
    prepare(async () => ({
      data: { user: { id: USER_ID, factors: [{ id: "f1", factor_type: "totp", status: "verified" }] } },
      error: null,
    }));
    const r = await requireRole("admin", { requestId: "req-2" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
  });

  it("CONTROL: successful reading WITHOUT factor passes (those who have not registered must register)", async () => {
    prepare(async () => ({ data: { user: { id: USER_ID, factors: [] } }, error: null }));
    const r = await requireRole("admin", { requestId: "req-3" });
    expect(r.ok).toBe(true);
  });
});
