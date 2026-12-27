import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, isMfaOutstandingStrict, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({


  isMfaOutstanding: vi.fn(async () => false),
  isMfaOutstandingStrict: vi.fn(async () => false),
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

function authUserFixture(role: Role | null, platformAdmin = false, scope = "full"): AuthUser {
  return {
    id: USER_ID,
    email: "user@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: platformAdmin,
    platform_admin_scope: platformAdmin ? scope : null,
    idioma: "en" as const,
    organizations: role
      ? [{ organization_id: ORG_ID, organization_name: "Org", role, org_status: "active" }]
      : [],
  };
}


function session(
  role: Role | null,
  opts: { dbRole?: string | null; platformAdmin?: boolean; scope?: string; orgStatus?: string } = {},
) {
  const platformAdmin = opts.platformAdmin ?? false;
  const dbRole = opts.dbRole === undefined ? role : opts.dbRole;
  vi.mocked(loadAuthUser).mockResolvedValue(
    role || platformAdmin ? authUserFixture(role, platformAdmin, opts.scope ?? "full") : null,
  );
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue(
    role ? { orgId: ORG_ID, name: "Org", role, org_status: opts.orgStatus ?? "active" } : null,
  );
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async (fn: string) =>
      fn === "fn_user_role_in_org" ? { data: dbRole, error: null } : { data: null, error: null },
    ),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requireRole — single helper (spec 13 §4)", () => {
  it("denies 401 unauthenticated without a session", async () => {
    session(null);
    const res = await requireRole("viewer");
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(401);
    const body = await res.response.json();
    expect(body.error.code).toBe("unauthenticated");
  });

  it("denies 403 forbidden_tenant without an active org", async () => {
    session("agent");
    vi.mocked(activeOrganizationWithoutGate).mockResolvedValue(null);
    const res = await requireRole("viewer");
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    const body = await res.response.json();
    expect(body.error.code).toBe("forbidden_tenant");
  });

  describe("temporary-password gate (#3876)", () => {
    function sessionWithTemporaryPassword(role: Role, temporaryPassword: boolean) {
      session(role);
      vi.mocked(loadAuthUser).mockResolvedValue({
        ...authUserFixture(role),
        organizations: [
          {
            organization_id: ORG_ID,
            organization_name: "Org",
            role,
            org_status: "active",
            senha_provisoria: temporaryPassword,
          },
        ],
      });
    }

    it("rejects 403 password_change_required BEFORE resolving role", async () => {
      sessionWithTemporaryPassword("admin", true);
      const res = await requireRole("viewer", { requestId: "req-1", resource: "team" });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.response.status).toBe(403);
      const body = await res.response.json();
      expect(body.error.code).toBe("password_change_required");
      expect(body.error.details).toEqual({ organization_id: ORG_ID });

      expect(createClient).not.toHaveBeenCalled();
      expect(audit).not.toHaveBeenCalled();
    });

    it("an invitee without the marker passes normally", async () => {
      sessionWithTemporaryPassword("admin", false);
      const res = await requireRole("viewer");
      expect(res.ok).toBe(true);
    });

    it("the platform-admin shortcut does not skip password change", async () => {
      sessionWithTemporaryPassword("admin", true);
      vi.mocked(loadAuthUser).mockResolvedValue({
        ...authUserFixture("admin", true),
        organizations: [
          { organization_id: ORG_ID, organization_name: "Org", role: "admin", org_status: "active", senha_provisoria: true },
        ],
      });
      const res = await requireRole("admin", { allowPlatformAdmin: true });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect((await res.response.json()).error.code).toBe("password_change_required");
    });

    it("a route outside requireRole (orgAtivaDaApi) refuses identically", async () => {
      sessionWithTemporaryPassword("agent", true);
      const user = await loadAuthUser();
      const res = await apiActiveOrganization(user, "req-2");
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.response.status).toBe(403);
      expect((await res.response.json()).error.code).toBe("password_change_required");
    });

    it("orgAtivaDaApi without the marker returns the org (positive control)", async () => {
      sessionWithTemporaryPassword("agent", false);
      const res = await apiActiveOrganization(await loadAuthUser(), "req-3");
      expect(res).toMatchObject({ ok: true, org: { orgId: ORG_ID } });
    });
  });

  it("denies standardized 403 forbidden_role and audits authz.denied (no PII)", async () => {
    session("agent");
    const res = await requireRole("manager", { requestId: "req-1", resource: "team" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    const body = await res.response.json();
    expect(body.error.code).toBe("forbidden_role");

    expect(audit).toHaveBeenCalledTimes(1);
    const entry = vi.mocked(audit).mock.calls[0]![0];
    expect(entry.action).toBe("authz.denied");
    expect(entry.actorUserId).toBe(USER_ID);
    expect(entry.organizationId).toBe(ORG_ID);
    expect(entry.resourceType).toBe("team");
    expect(entry.metadata).toEqual({ required_role: "manager", effective_role: "agent" });
    // LGPD: nada de PII no payload de audit
    expect(JSON.stringify(entry.metadata)).not.toContain("@");
  });

  it("allows at the exact minimum role (effective role from database)", async () => {
    session("manager");
    const res = await requireRole("manager");
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.org.orgId).toBe(ORG_ID);
    expect(res.org.role).toBe("manager");
    expect(audit).not.toHaveBeenCalled();
  });

  it("fail-closed: null fn_user_role_in_org (revoked membership) → 403", async () => {
    session("admin", { dbRole: null });
    const res = await requireRole("viewer");
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    expect(audit).toHaveBeenCalledTimes(1);
  });



  describe("opts.organizationId (resource org)", () => {
    const OTHER_ORG = "33333333-3333-4333-8333-333333333333";


    function dualOrgSession(roleInActive: Role, roleInOther: Role | null) {
      vi.mocked(loadAuthUser).mockResolvedValue({
        ...authUserFixture(roleInActive),
        organizations: [
          { organization_id: ORG_ID, organization_name: "Org A", role: roleInActive, org_status: "active" },
          ...(roleInOther
            ? [{ organization_id: OTHER_ORG, organization_name: "Org B", role: roleInOther, org_status: "active" }]
            : []),
        ],
      });
      vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({
        orgId: ORG_ID,
        name: "Org A",
        role: roleInActive,
        org_status: "active",
      });
      vi.mocked(createClient).mockResolvedValue({
        rpc: vi.fn(async (fn: string, args: { p_org: string }) =>
          fn === "fn_user_role_in_org"
            ? { data: args.p_org === ORG_ID ? roleInActive : roleInOther, error: null }
            : { data: null, error: null },
        ),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
    }

    it("admin in resource org → ok even with a different active org", async () => {
      dualOrgSession("agent", "admin");
      const res = await requireRole("admin", { organizationId: OTHER_ORG });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      expect(res.org.orgId).toBe(OTHER_ORG);
      expect(res.org.role).toBe("admin");
    });

    it("agent in resource org → 403 and authz.denied IN resource org even when admin in active org", async () => {
      dualOrgSession("admin", "agent");
      const res = await requireRole("admin", { organizationId: OTHER_ORG, resource: "contact" });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.response.status).toBe(403);
      const body = await res.response.json();
      expect(body.error.code).toBe("forbidden_role");
      expect(audit).toHaveBeenCalledTimes(1);
      const entry = vi.mocked(audit).mock.calls[0]![0];
      expect(entry.action).toBe("authz.denied");
      expect(entry.organizationId).toBe(OTHER_ORG);
      expect(entry.metadata).toEqual({ required_role: "admin", effective_role: "agent" });
    });

    it("no membership in resource org and no platform-admin status → 403 fail-closed", async () => {
      dualOrgSession("admin", null);
      const res = await requireRole("admin", { organizationId: OTHER_ORG });
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.response.status).toBe(403);
      const body = await res.response.json();
      expect(body.error.code).toBe("forbidden_tenant");
    });
  });

  it("platform admin does NOT bypass by default; does with allowPlatformAdmin", async () => {
    session("viewer", { platformAdmin: true });
    const denied = await requireRole("admin");
    expect(denied.ok).toBe(false);

    session("viewer", { platformAdmin: true });
    const granted = await requireRole("admin", { allowPlatformAdmin: true });
    expect(granted.ok).toBe(true);
  });
});

describe("nonoperational org and platform-admin scope (billing spec §4 item 4)", () => {
  it("suspended org → 403 org_suspended without reading role", async () => {
    session("admin", { orgStatus: "suspended" });
    const res = await requireRole("viewer");
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    expect((await res.response.json()).error.code).toBe("org_suspended");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("permiteOrgSuspensa allows suspended org (LGPD)", async () => {
    session("admin", { orgStatus: "suspended" });
    expect((await requireRole("admin", { permiteOrgSuspensa: true })).ok).toBe(true);
  });

  it("platform-admin shortcut does NOT bypass suspension", async () => {
    session("viewer", { platformAdmin: true, orgStatus: "suspended" });
    const res = await requireRole("admin", { allowPlatformAdmin: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect((await res.response.json()).error.code).toBe("org_suspended");
  });

  it("allowPlatformAdmin:true with support_readonly does NOT bypass (rank fallback → 403)", async () => {
    session("viewer", { platformAdmin: true, scope: "support_readonly" });
    const res = await requireRole("admin", { allowPlatformAdmin: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect((await res.response.json()).error.code).toBe("forbidden_role");
  });

  it("allowPlatformAdmin:true with full and overdue MFA → 403 mfa_required", async () => {

    session("viewer", { platformAdmin: true });
    vi.mocked(isMfaOutstandingStrict).mockResolvedValueOnce(true);
    const res = await requireRole("admin", { allowPlatformAdmin: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect((await res.response.json()).error.code).toBe("mfa_required");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("allowPlatformAdmin:'leitura' permits support_readonly", async () => {
    session("viewer", { platformAdmin: true, scope: "support_readonly" });
    expect((await requireRole("admin", { allowPlatformAdmin: "leitura" })).ok).toBe(true);
  });

  it("CONTROL: full with current session bypasses without reading role", async () => {
    session("viewer", { platformAdmin: true });
    expect((await requireRole("admin", { allowPlatformAdmin: true })).ok).toBe(true);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("suspended RESOURCE org → org_suspended; permiteOrgSuspensa continues to role", async () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    vi.mocked(loadAuthUser).mockResolvedValue({
      ...authUserFixture("admin"),
      organizations: [
        { organization_id: ORG_ID, organization_name: "A", role: "admin", org_status: "active" },
        { organization_id: OTHER, organization_name: "B", role: "admin", org_status: "suspended" },
      ],
    });
    vi.mocked(createClient).mockResolvedValue({
      rpc: vi.fn(async () => ({ data: "admin", error: null })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const blocked = await requireRole("admin", { organizationId: OTHER });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect((await blocked.response.json()).error.code).toBe("org_suspended");
    expect((await requireRole("admin", { organizationId: OTHER, permiteOrgSuspensa: true })).ok).toBe(true);
  });
});

describe("orgAtivaDaApi", () => {
  it("suspended org → JSON 403 org_suspended with requestId", async () => {
    session("admin", { orgStatus: "suspended" });
    const res = await apiActiveOrganization(authUserFixture("admin"), "req-1");
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    expect(res.response.headers.get("location")).toBeNull();
    const body = await res.response.json();
    expect(body.error.code).toBe("org_suspended");
    expect(body.error.message).toBe("This company's account is suspended.");
  });

  it("operational org → returns org", async () => {
    session("agent");
    const res = await apiActiveOrganization(authUserFixture("agent"));
    expect(res).toEqual({ ok: true, org: expect.objectContaining({ orgId: ORG_ID }) });
  });

  it("without org or user → null org and route responds with its own no-org error", async () => {
    session(null);
    expect(await apiActiveOrganization(authUserFixture(null))).toEqual({ ok: true, org: null });
    expect(await apiActiveOrganization(null)).toEqual({ ok: true, org: null });
  });
});
