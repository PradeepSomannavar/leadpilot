import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { acessoFoiRevogado } from "@/lib/auth/vinculo-revogado";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const USER = "11111111-1111-4111-8111-111111111111";

function databaseThat(response: { data: unknown[] | null; error: unknown }) {
  const limit = vi.fn(async () => response);
  const not = vi.fn(() => ({ limit }));
  const eq = vi.fn(() => ({ not }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  vi.mocked(createClient).mockResolvedValue({ from } as unknown as Awaited<
    ReturnType<typeof createClient>
  >);
  return { from, select, eq, not, limit };
}

describe("acessoFoiRevogado", () => {
  beforeEach(() => vi.clearAllMocks());

  it("finds a revoked membership", async () => {
    const spy = databaseThat({ data: [{ id: "m1" }], error: null });
    await expect(acessoFoiRevogado(USER)).resolves.toBe(true);

    expect(spy.eq).toHaveBeenCalledWith("user_id", USER);
    expect(spy.not).toHaveBeenCalledWith("revoked_at", "is", null);
  });

  it("without revoked membership, returns false; never-members continue to /get-started", async () => {
    databaseThat({ data: [], error: null });
    await expect(acessoFoiRevogado(USER)).resolves.toBe(false);
  });

  it("query errors do NOT crash the screen: degrade to previous behavior", async () => {
    databaseThat({ data: null, error: { message: "connection reset" } });
    await expect(acessoFoiRevogado(USER)).resolves.toBe(false);
  });

  it("exceptions also degrade because the whole layout depends on this", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("boom"));
    await expect(acessoFoiRevogado(USER)).resolves.toBe(false);
  });
});

describe("revocation refusal has screen text", () => {
  it("the form recognizes code access_revoked", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "components/auth/RecoverOrganizationForm.tsx"),
      "utf8",
    );
    expect(source).toContain("access_revoked");
    expect(source).toContain("Talk to whoever administers the company — creating a new organization won't restore access.");
  });

  it("the action refuses before examining invitations, preserving the correct reason", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "app/actions/auth/recoverOrganization.ts"),
      "utf8",
    );
    const afterRevocation = source.indexOf("acessoFoiRevogado");
    const afterInvitation = source.indexOf("decidirConviteDoSignup(authUser)");
    expect(afterRevocation).toBeGreaterThan(-1);
    expect(afterInvitation).toBeGreaterThan(-1);
    expect(afterRevocation).toBeLessThan(afterInvitation);
  });
});
