import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate, resolveActiveOrg } from "@/lib/auth/server";
import type { AuthUser, Role } from "@/lib/auth/types";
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

interface Scenario {
  role: Role;
  temFator: boolean;
  aal: "aal1" | "aal2";
  isPlatformAdmin?: boolean;

  confiavel?: boolean;
}

function buildStub({ role, temFator: hasFactor, aal, confiavel: trustworthy = false }: Scenario) {
  return {
    rpc: vi.fn(async (name: string) =>
      name === "fn_session_mfa_proven" ? { data: trustworthy, error: null } : { data: role, error: null },
    ),
    auth: {


      getUser: vi.fn(async () => ({
        data: {
          user: {
            id: USER_ID,
            factors: hasFactor ? [{ id: "f1", factor_type: "totp", status: "verified" }] : [],
          },
        },
        error: null,
      })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: aal, nextLevel: hasFactor ? "aal2" : aal },
          error: null,
        })),
      },
    },
  };
}


const callsOfRole = (stub: ReturnType<typeof buildStub>) =>
  stub.rpc.mock.calls.filter(([name]) => name === "fn_user_role_in_org").length;

function prepare(scenario: Scenario): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "admin@teste.local",
    is_platform_admin: scenario.isPlatformAdmin ?? false,
    platform_admin_scope: scenario.isPlatformAdmin ? "full" : null,
    organizations: [],
  } as unknown as AuthUser;

  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: scenario.role, org_status: "active" });
  vi.mocked(createClient).mockResolvedValue(
    buildStub(scenario) as unknown as Awaited<ReturnType<typeof createClient>>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requireRole — MFA is a session policy, not a registration policy", () => {
  it("admin with registered factor and session aal1 is BARRED (the find)", async () => {
    prepare({ role: "admin", temFator: true, aal: "aal1" });
    const r = await requireRole("admin", { requestId: "req-1" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      const body = (await r.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("mfa_required");
    }
  });

  it("POSITIVE CONTROL: SAME admin with aal2 session PASSES", async () => {
    prepare({ role: "admin", temFator: true, aal: "aal2" });
    const r = await requireRole("admin", { requestId: "req-2" });
    expect(r.ok).toBe(true);
  });

  it("aal1 session that the BANK recognizes as a trusted device PASSES", async () => {
    prepare({ role: "admin", temFator: true, aal: "aal1", confiavel: true });
    const r = await requireRole("admin", { requestId: "req-3" });
    expect(r.ok).toBe(true);
  });

  it("trusted device DOES NOT open platform power: platform admin who is a viewer is blocked here", async () => {
    prepare({ role: "viewer", temFator: true, aal: "aal1", isPlatformAdmin: true, confiavel: true });
    const r = await requireRole("admin", { allowPlatformAdmin: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect((await r.response.json()).error.code).toBe("mfa_required");
  });

  it("target via the path in an org where the platform admin is NOT a member: trust is not enough", async () => {

    prepare({ role: "admin", temFator: true, aal: "aal1", isPlatformAdmin: true, confiavel: true });
    const r = await requireRole("admin", {
      allowPlatformAdmin: true,
      organizationId: "33333333-3333-4333-8333-333333333333",

      permiteOrgSuspensa: true,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect((await r.response.json()).error.code).toBe("mfa_required");
  });

  it("the owner of the installation, ADMIN of the company itself, uses trust in it", async () => {
    prepare({ role: "admin", temFator: true, aal: "aal1", isPlatformAdmin: true, confiavel: true });


    const r = await requireRole("admin", { allowPlatformAdmin: true });
    expect(r.ok).toBe(true);
  });

  it("admin who has NOT yet registered factor passes — otherwise he would not be able to register", async () => {


    prepare({ role: "admin", temFator: false, aal: "aal1" });
    const r = await requireRole("admin", { requestId: "req-3" });
    expect(r.ok).toBe(true);
  });

  it("WHO HAS THE PROOF FACTOR — even in a role that politics does not require", async () => {
    prepare({ role: "manager", temFator: true, aal: "aal1" });
    const r = await requireRole("manager", { requestId: "req-4" });
    expect(r.ok).toBe(false);
  });

  it("and anyone who DOESN'T have a factor is not charged, whatever the role", async () => {

    for (const role of ["admin", "manager", "viewer"] as const) {
      prepare({ role, temFator: false, aal: "aal1" });
      const r = await requireRole(role, { requestId: `req-4-${role}` });
      expect(r.ok, role).toBe(true);
    }
  });

  it("platform admin in aal1 with factor is BARRED — now because I HAVE factor", async () => {
    prepare({ role: "viewer", temFator: true, aal: "aal1", isPlatformAdmin: true });
    const r = await requireRole("viewer", { requestId: "req-5" });
    expect(r.ok).toBe(false);
  });

  it("lack of ROLE keeps responding forbidden_role, not mfa_required", async () => {


    prepare({ role: "viewer", temFator: true, aal: "aal1" });
    const r = await requireRole("admin", { requestId: "req-6" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const body = (await r.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("forbidden_role");
    }
  });
});

describe("requireRole — independent reads in parallel", () => {
  it("initiates MFA while paper query still awaits bank", async () => {
    prepare({ role: "admin", temFator: false, aal: "aal1" });
    const stub = buildStub({ role: "admin", temFator: false, aal: "aal1" });
    let release!: (value: { data: Role; error: null }) => void;
    stub.rpc.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const result = requireRole("admin");
    await vi.waitFor(() => expect(stub.auth.getUser).toHaveBeenCalled());
    release({ data: "admin", error: null });
    expect((await result).ok).toBe(true);
  });

  it("preserves forbidden_role even if MFA read fails", async () => {
    prepare({ role: "viewer", temFator: false, aal: "aal1" });
    const stub = buildStub({ role: "viewer", temFator: false, aal: "aal1" });
    stub.auth.getUser.mockRejectedValue(new Error("MFA indisponível"));
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const result = await requireRole("admin");
    expect(result.ok).toBe(false);
    if (!result.ok) expect((await result.response.json()).error.code).toBe("forbidden_role");
  });

  it("does not release access when required MFA read fails", async () => {
    prepare({ role: "admin", temFator: false, aal: "aal1" });
    const stub = buildStub({ role: "admin", temFator: false, aal: "aal1" });
    stub.auth.getUser.mockRejectedValue(new Error("MFA indisponível"));
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    await expect(requireRole("admin")).rejects.toThrow("MFA indisponível");
  });
});

describe("requireRole — paths that do not pass parallel reading", () => {
  const SUPPORT = {
    id: "33333333-3333-4333-8333-333333333333",
    organization_id: ORG_ID,
    actor_user_id: USER_ID,
    auth_session_id: "44444444-4444-4444-8444-444444444444",
    previous_organization_id: null,
    expires_at: "2099-01-01T00:00:00Z",
    name: "Org em suporte",
    locale: null,
    access_mode: "full" as const,
  };

  function withSupport(status: "active" | "expired", scenario: Scenario) {
    prepare(scenario);
    const stub = buildStub(scenario);
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: USER_ID,
      email: "admin@teste.local",
      is_platform_admin: scenario.isPlatformAdmin ?? false,
      organizations: [],
      support: { ...SUPPORT, status },
    } as unknown as AuthUser);
    return stub;
  }

  it("follow-up closed is 403 without reading paper or MFA", async () => {
    withSupport("expired", { role: "admin", temFator: true, aal: "aal1" });
    const r = await requireRole("viewer", { organizationId: ORG_ID });
    expect(r.ok).toBe(false);
    if (!r.ok) expect((await r.response.json()).error.code).toBe("forbidden");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("platform admin FULL with opt-in and aal2 session passes without reading paper", async () => {
    prepare({ role: "viewer", temFator: true, aal: "aal2", isPlatformAdmin: true });
    const stub = buildStub({ role: "viewer", temFator: true, aal: "aal2" });
    vi.mocked(createClient).mockResolvedValue(stub as unknown as Awaited<ReturnType<typeof createClient>>);
    const r = await requireRole("admin", { allowPlatformAdmin: true });
    expect(r.ok).toBe(true);
    expect(stub.rpc).not.toHaveBeenCalled();
  });

  it("platform admin FULL with factor in aal1 is BARRED: writing shortcut charges MFA", async () => {
    prepare({ role: "viewer", temFator: true, aal: "aal1", isPlatformAdmin: true });
    const r = await requireRole("admin", { allowPlatformAdmin: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect((await r.response.json()).error.code).toBe("mfa_required");
  });

  it("active tracking DOES NOT use the platform admin shortcut: role and MFA are read", async () => {
    const stub = withSupport("active", {
      role: "admin",
      temFator: true,
      aal: "aal1",
      isPlatformAdmin: true,
    });
    const r = await requireRole("admin", { organizationId: ORG_ID, allowPlatformAdmin: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect((await r.response.json()).error.code).toBe("mfa_required");
    expect(callsOfRole(stub)).toBe(1);
    expect(stub.auth.getUser).toHaveBeenCalledTimes(1);
  });
});

describe("requireRole — parallel reading does not leak or save anything", () => {
  it("MFA that rejects AFTER the 403 paper does not become unhandled rejection", async () => {
    prepare({ role: "viewer", temFator: false, aal: "aal1" });
    const stub = buildStub({ role: "viewer", temFator: false, aal: "aal1" });
    let rejectLocal!: (e: Error) => void;
    stub.auth.getUser.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectLocal = reject;
        }),
    );
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const escapadas: unknown[] = [];
    const ouvinte = (reason: unknown) => escapadas.push(reason);
    process.on("unhandledRejection", ouvinte);
    try {
      const r = await requireRole("admin");
      expect(r.ok).toBe(false);
      if (!r.ok) expect((await r.response.json()).error.code).toBe("forbidden_role");
      rejectLocal(new Error("MFA indisponível depois do 403"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(escapadas).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvinte);
    }
  });

  it("each request rereads paper and MFA — nothing is saved between calls", async () => {
    prepare({ role: "admin", temFator: true, aal: "aal2" });
    const stub = buildStub({ role: "admin", temFator: true, aal: "aal2" });
    vi.mocked(createClient).mockResolvedValue(
      stub as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    expect((await requireRole("admin")).ok).toBe(true);
    stub.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal2" },
      error: null,
    });
    const r = await requireRole("admin");
    expect(r.ok).toBe(false);
    expect(callsOfRole(stub)).toBe(2);
    expect(stub.auth.getUser).toHaveBeenCalledTimes(2);
  });
});
