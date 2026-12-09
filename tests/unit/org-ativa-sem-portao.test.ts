import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthUser, UserOrgMembership } from "@/lib/auth/types";
import { isOperating } from "@/lib/organization/operante";

const state = vi.hoisted(() => ({ cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (state.cookie ? { value: state.cookie } : undefined),
    getAll: () => [],
    set: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect:${destination}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const c = {
        select: () => c,
        eq: () => c,
        maybeSingle: async () => ({ data: { timezone: null, currency: null, country: null } }),
      };
      return c;
    },
  }),
}));

const { activeOrganizationWithoutGate: orgActiveWithoutPortao, resolveActiveOrg } = await import("@/lib/auth/server");

const ACTIVE = "aaaaaaaa-0000-4000-8000-000000000001";
const SUSPENDED = "aaaaaaaa-0000-4000-8000-000000000002";

function member(id: string, org_status: string | null, suspended_kind: string | null = null): UserOrgMembership {
  return { organization_id: id, organization_name: id, role: "admin", org_status, suspended_kind };
}
function user(organizations: UserOrgMembership[], extra: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "u1", email: "a@b.c", full_name: null, avatar_url: null,
    is_platform_admin: false, idioma: "en", organizations, ...extra,
  };
}

beforeEach(() => {
  state.cookie = undefined;
});

describe("orgAtivaSemPortao / resolveActiveOrg — the stopped org", () => {
  it("without cookie, prefers the OPERANT membership even with the suspended one in the order", async () => {
    const org = await orgActiveWithoutPortao(user([member(SUSPENDED, "suspended", "administrativa"), member(ACTIVE, "active")]));
    expect(org).toMatchObject({ orgId: ACTIVE, org_status: "active" });
  });

  it("with cookie in the suspended, KEEP the suspended (this is how you get to the hub to pay)", async () => {
    state.cookie = SUSPENDED;
    const org = await orgActiveWithoutPortao(user([member(ACTIVE, "active"), member(SUSPENDED, "suspended", "cobranca")]));
    expect(org).toMatchObject({ orgId: SUSPENDED, org_status: "suspended", suspended_kind: "cobranca" });
  });

  it("unlinked org cookie falls on the first OPERANT", async () => {
    state.cookie = "ffffffff-0000-4000-8000-00000000000f";
    const org = await orgActiveWithoutPortao(user([member(SUSPENDED, "suspended", "administrativa"), member(ACTIVE, "active")]));
    expect(org?.orgId).toBe(ACTIVE);
  });

  it("without any operant it falls on the first one, and resolveActiveOrg redirects to the hub", async () => {
    const u = user([member(SUSPENDED, "suspended", "administrativa")]);
    expect((await orgActiveWithoutPortao(u))?.orgId).toBe(SUSPENDED);
    await expect(resolveActiveOrg(u)).rejects.toThrow("redirect:/account-suspended");
  });

  it("unknown status (null) is also stop — failure closed", async () => {
    await expect(resolveActiveOrg(user([member(ACTIVE, null)]))).rejects.toThrow("redirect:/account-suspended");
  });

  it("CONTROL: operant org passes through resolveActiveOrg without redirecting", async () => {
    await expect(resolveActiveOrg(user([member(ACTIVE, "active")]))).resolves.toMatchObject({ orgId: ACTIVE });
  });



  it.each([
    ["sem cookie, suspensa antes", undefined, [member(SUSPENDED, "suspended", "administrativa"), member(ACTIVE, "active")]],
    ["cookie na suspensa", SUSPENDED, [member(ACTIVE, "active"), member(SUSPENDED, "suspended", "cobranca")]],
    ["cookie na ativa", ACTIVE, [member(SUSPENDED, "suspended", "administrativa"), member(ACTIVE, "active")]],
    ["só a suspensa", undefined, [member(SUSPENDED, "suspended", "administrativa")]],
    ["cookie órfão", "ffffffff-0000-4000-8000-00000000000f", [member(SUSPENDED, "suspended", null)]],
  ] as const)("without loop (%s): resolveActiveOrg redirects ONLY when the org of orgAtivaSemPortao does not operate", async (name, cookie, orgs) => {
    state.cookie = cookie;
    const u = user([...orgs]);
    const withoutPortao = await orgActiveWithoutPortao(u);
    if (isOperating(withoutPortao?.org_status)) {
      await expect(resolveActiveOrg(u)).resolves.toMatchObject({ orgId: withoutPortao!.orgId });
    } else {
      await expect(resolveActiveOrg(u)).rejects.toThrow("redirect:/account-suspended");
    }
  });

  it("active monitoring enters as operative; terminated go to /support-ended", async () => {
    const support = {
      id: "33333333-3333-4333-8333-333333333333", organization_id: SUSPENDED,
      actor_user_id: "u1", auth_session_id: "44444444-4444-4444-8444-444444444444",
      previous_organization_id: null, expires_at: "2099-01-01T00:00:00Z", name: "Org",
      locale: null, access_mode: "support_readonly" as const, status: "active" as const,
    };
    await expect(resolveActiveOrg(user([], { support: support }))).resolves.toMatchObject({
      orgId: SUSPENDED, role: "viewer", org_status: "active",
    });
    await expect(orgActiveWithoutPortao(user([], { support: { ...support, status: "expired" } }))).rejects.toThrow(
      "redirect:/support-ended",
    );
  });
});
