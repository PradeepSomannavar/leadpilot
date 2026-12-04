import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthServer from "@/lib/auth/server";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/server", async (importOriginal) => {
  const real = await importOriginal<typeof AuthServer>();
  return { ...real, loadAuthUser: vi.fn(), resolveActiveOrg: vi.fn() };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/poder-de-plataforma", () => ({ isActingWithPlatformAuthority: vi.fn(async () => false) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
const deps = vi.hoisted(() => ({ update: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: {} }, error: null }) }) }),
      update: (v: unknown) => {
        deps.update(v);
        return { eq: async () => ({ error: null }) };
      },
    }),
  }),
}));

import { definirExigenciaDeMfa } from "./politicaDeMfa";

function preparar({ temFator: hasFactor, aal }: { temFator: boolean; aal: "aal1" | "aal2" }): void {
  vi.mocked(loadAuthUser).mockResolvedValue({ id: "eu", is_platform_admin: false } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: "org", role: "admin" } as never);
  vi.mocked(createClient).mockResolvedValue({
    // `fn_session_mfa_proven`: no trusted device recognizes this session.
    rpc: async () => ({ data: false, error: null }),
    auth: {
      // Factors come from `getUser()`, the same GoTrue call made by `loadAuthUser`.
      getUser: async () => ({
        data: { user: { id: "eu", factors: hasFactor ? [{ id: "f1", factor_type: "totp", status: "verified" }] : [] } },
        error: null,
      }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: aal }, error: null }),
      },
    },
  } as never);
}

beforeEach(() => vi.clearAllMocks());

describe("definirExigenciaDeMfa", () => {
  it.each([true, false])("an admin with a factor and an aal1 session cannot change the policy (require=%s)", async (requireMfa) => {
    preparar({ temFator: true, aal: "aal1" });
    expect(await definirExigenciaDeMfa(requireMfa)).toEqual({
      ok: false,
      erro: "Confirm two-step verification in this session.",
    });
    expect(deps.update).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("an admin with a verified factor (aal2) can change the policy", async () => {
    preparar({ temFator: true, aal: "aal2" });
    // `true` on empty settings is a CHANGE (nobody → administrators): since
    // #2163, resaving the same value neither writes nor audits.
    expect(await definirExigenciaDeMfa(true)).toEqual({ ok: true });
    expect(deps.update).toHaveBeenCalledTimes(1);
  });

  // MFA is optional: users who have not enrolled a factor have nothing to prove.
  it("an admin without a factor can change the policy", async () => {
    preparar({ temFator: false, aal: "aal1" });
    expect(await definirExigenciaDeMfa(true)).toEqual({ ok: true });
    expect(deps.update).toHaveBeenCalledTimes(1);
  });
});
