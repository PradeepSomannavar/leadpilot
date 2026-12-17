import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { ensureTenantForUser } from "@/lib/auth/provision";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: () => null })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", () => ({
  requirePlatformAdminWrite: vi.fn(async () => ({ user: { id: "99999999-9999-4999-8999-999999999999" } })),
}));
vi.mock("@/lib/auth/provision", () => ({ ensureTenantForUser: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const REQUEST = {
  id: "44444444-4444-4444-8444-444444444444",
  user_id: "11111111-1111-4111-8111-111111111111",
  requested_organization_name: "Clínica Boa Vista",
};

function mockDatabase({
  pedido: request = REQUEST as typeof REQUEST | null,
  emailConfirmado: isEmailConfirmed = true,
  metadata = {} as Record<string, unknown>,
}: { pedido?: typeof REQUEST | null; emailConfirmado?: boolean; metadata?: Record<string, unknown> } = {}) {
  const updateSpy = vi.fn();
  const update = vi.fn((values: Record<string, unknown>) => {
    updateSpy(values);
    return { eq: () => ({ eq: async () => ({ error: null }) }) };
  });
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: request, error: null }) }) }) }),
      update,
    }),
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: {
            user: {
              id: REQUEST.user_id,
              email: "dono@exemplo.com.br",
              email_confirmed_at: isEmailConfirmed ? "2026-09-22T10:00:00Z" : null,
              user_metadata: metadata,
            },
          },
        })),
      },
    },
  } as never);
  return { atualizacao: updateSpy };
}

describe("decideRegistrationRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ensureTenantForUser).mockResolvedValue({
      provisioned: true,
      organizationId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("⭐ approving creates the company with the requested name and closes the request", async () => {
    const { atualizacao: updateSpy } = mockDatabase();
    const { decideRegistrationRequest } = await import("./decides");

    await expect(
      decideRegistrationRequest({ requestId: REQUEST.id, decision: "approve" }),
    ).resolves.toEqual({ ok: true });

    const [user, options] = vi.mocked(ensureTenantForUser).mock.calls[0]!;
    expect(user.id).toBe(REQUEST.user_id);
    expect(user.user_metadata?.org_name).toBe("Clínica Boa Vista");
    expect(options?.source).toBe("signup");
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "approved" }));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "registration.approved",
        organizationId: "22222222-2222-4222-8222-222222222222",
      }),
    );
  });

  it("⭐ the approved company receives the plan selected at sign-up (#2846), not the full metadata", async () => {
    mockDatabase({ metadata: { cobranca_plan_id: "55555555-5555-4555-8555-555555555555", org_name: "Client's name", invite_token: "x" } });
    const { decideRegistrationRequest } = await import("./decides");

    await expect(decideRegistrationRequest({ requestId: REQUEST.id, decision: "approve" })).resolves.toEqual({ ok: true });
    const [user] = vi.mocked(ensureTenantForUser).mock.calls[0]!;
    expect(user.user_metadata).toEqual({
      org_name: "Clínica Boa Vista",
      cobranca_plan_id: "55555555-5555-4555-8555-555555555555",
    });
  });

  it("⭐ rejecting does not create a company", async () => {
    const { atualizacao: updateSpy } = mockDatabase();
    const { decideRegistrationRequest } = await import("./decides");

    await expect(
      decideRegistrationRequest({ requestId: REQUEST.id, decision: "reject" }),
    ).resolves.toEqual({ ok: true });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected" }));
  });

  it("⭐ an email the provider has not confirmed does not yield a company, and the server does not confirm it", async () => {
    const { atualizacao: updateSpy } = mockDatabase({ emailConfirmado: false });
    const { decideRegistrationRequest } = await import("./decides");

    await expect(
      decideRegistrationRequest({ requestId: REQUEST.id, decision: "approve" }),
    ).resolves.toEqual({ ok: false, error: "account_unavailable" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("does not decide an already resolved or missing request again", async () => {
    mockDatabase({ pedido: null });
    const { decideRegistrationRequest } = await import("./decides");

    await expect(
      decideRegistrationRequest({ requestId: REQUEST.id, decision: "approve" }),
    ).resolves.toEqual({ ok: false, error: "not_found" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("no approval-based sign-up file confirms email from the server", async () => {
    // The blocker reported in #714: confirming an email without proof of ownership.
    // The auth provider confirms it through the link it sends.
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const file of [
      "app/actions/registration/decides.ts",
      "lib/auth/registration-requests.ts",
      "app/actions/auth/recoverOrganization.ts",
      "app/actions/auth/signUp.ts",
    ]) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      expect(source, file).not.toMatch(/email_confirm\s*:|updateUserById/);
    }
  });

  it("rejects a non-UUID ID at Zod validation", async () => {
    mockDatabase();
    const { decideRegistrationRequest } = await import("./decides");

    await expect(
      decideRegistrationRequest({ requestId: "1 or 1=1", decision: "approve" }),
    ).resolves.toEqual({ ok: false, error: "invalid_input" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });
});
