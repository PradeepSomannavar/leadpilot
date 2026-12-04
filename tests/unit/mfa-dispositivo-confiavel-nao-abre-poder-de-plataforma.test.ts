import { beforeEach, describe, expect, it, vi } from "vitest";

import { isActingWithPlatformAuthority } from "@/lib/auth/poder-de-plataforma";
import { isMfaOutstanding } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/poder-de-plataforma", () => ({ isActingWithPlatformAuthority: vi.fn() }));

function sessionAal1WithFactorRecognizedByDatabase() {
  return {
    rpc: vi.fn(async (name: string) => ({ data: name === "fn_session_mfa_proven", error: null })),
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: "u1", factors: [{ id: "f1", factor_type: "totp", status: "verified" }] } },
        error: null,
      })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: "aal1", nextLevel: "aal2" },
          error: null,
        })),
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createClient).mockResolvedValue(
    sessionAal1WithFactorRecognizedByDatabase() as unknown as Awaited<ReturnType<typeof createClient>>,
  );
});

describe("isMfaOutstanding — trusted device and platform power", () => {
  it("CONTROL: outside of the platform power, the session that the bank recognizes should not code", async () => {
    vi.mocked(isActingWithPlatformAuthority).mockResolvedValue(false);
    expect(await isMfaOutstanding()).toBe(false);
  });

  it("acting by platform power, the same session MUST code", async () => {
    vi.mocked(isActingWithPlatformAuthority).mockResolvedValue(true);
    expect(await isMfaOutstanding()).toBe(true);
  });
});
