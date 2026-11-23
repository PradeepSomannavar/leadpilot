import { beforeEach, describe, expect, it, vi } from "vitest";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ensureTenantForUser } from "@/lib/auth/provision";
import { modoDeCadastro } from "@/lib/auth/politica-de-cadastro";
import { createRegistrationRequest, estadoDoPedido } from "@/lib/auth/registration-requests";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  // Next's `redirect()` THROWS. Reproducing it distinguishes taking the exit
  // from continuing onward and provisioning anyway.
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn(), resolveActiveOrg: vi.fn() }));
vi.mock("@/lib/auth/provision", () => ({ ensureTenantForUser: vi.fn() }));
vi.mock("@/lib/auth/politica-de-cadastro", () => ({
  modoDeCadastro: vi.fn(async () => "aberto"),
}));
vi.mock("@/lib/auth/registration-requests", () => ({
  createRegistrationRequest: vi.fn(async () => ({ created: true, id: "pedido-1" })),
  estadoDoPedido: vi.fn(async () => null),
}));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "dono@exemplo.com.br" };

const updateAccount = vi.fn(async (_: unknown) => ({ error: null }));
function withUser(user_metadata: Record<string, unknown> = {}) {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { ...USER, user_metadata } } })), updateUser: updateAccount },
  } as never);
}
const PLANO = "33333333-3333-4333-8333-333333333333";

describe("recoverOrganization", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.mocked(headers).mockResolvedValue({
      // A different IP per case is not possible here, so the per-IP limit (5)
      // is greater than the number of writes in any single case.
      get: (k: string) => (k === "x-forwarded-for" ? "203.0.113.42" : null),
    } as never);
    vi.mocked(requireAuth).mockResolvedValue({ id: USER.id } as never);
    vi.mocked(resolveActiveOrg).mockResolvedValue(null);
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");
    vi.mocked(ensureTenantForUser).mockResolvedValue({
      provisioned: true,
      organizationId: "22222222-2222-4222-8222-222222222222",
    } as never);
    withUser();
  });

  it("⭐ provisions an organization for an account without one and redirects to onboarding", async () => {
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista")).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding/welcome",
    );
    expect(ensureTenantForUser).toHaveBeenCalledTimes(1);

    // The NAME is the only client data passed through, in the same field sign-up
    // uses. `organization_id` and role never come from outside.
    const [user, options] = vi.mocked(ensureTenantForUser).mock.calls[0]!;
    expect(user.user_metadata?.org_name).toBe("Clínica Boa Vista");
    expect(options?.source).toBe("recovery");
  });

  it("⭐ does not provision a second organization for an account that already has one", async () => {
    // Without this guard, anyone with a valid session who entered the URL
    // could create as many companies as they wanted.
    vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: "existente" } as never);
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Empresa Nova")).rejects.toThrow("NEXT_REDIRECT:/app");
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("⭐ a pending invitation prevents creating a company of one's own", async () => {
    withUser({ invite_token: "token-que-nao-decodifica" });
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Empresa Nova")).resolves.toEqual({
      ok: false,
      error: "invite_pending",
    });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("validates the name with Zod before doing anything else", async () => {
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("x")).resolves.toEqual({
      ok: false,
      error: "validation_error",
    });
    await expect(recoverOrganization("n".repeat(121))).resolves.toEqual({
      ok: false,
      error: "validation_error",
    });
    expect(requireAuth, "o Zod ficou DEPOIS da sessão — inverta").not.toHaveBeenCalled();
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("⭐ applies the per-identity limit BEFORE writing", async () => {
    // `AUTH_LIMITS.org_recovery.id = 3`. Each success CREATES an organization;
    // an account uses the legitimate path once in its lifetime.
    const { recoverOrganization } = await import("./recoverOrganization");

    const outcomes: string[] = [];
    for (let i = 0; i < 4; i++) {
      try {
        await recoverOrganization(`Empresa ${i}`);
        outcomes.push("ok");
      } catch (e) {
        outcomes.push(e instanceof Error && e.message.includes("NEXT_REDIRECT") ? "ok" : "erro");
      }
    }
    // The 4th returns a value without redirecting, so the loop above records it
    // through `resolves` on the result; the count here verifies it.
    expect(
      vi.mocked(ensureTenantForUser).mock.calls.length,
      "o teto não segurou: houve mais escritas que o limite por identidade",
    ).toBeLessThanOrEqual(3);
  });

  it("⭐ #2846 the plan chosen here overrides the account plan and reaches provisioning", async () => {
    withUser({ org_name: "Velho", cobranca_plan_id: "44444444-4444-4444-8444-444444444444" });
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista", PLANO)).rejects.toThrow("NEXT_REDIRECT:/onboarding/welcome");
    expect(vi.mocked(ensureTenantForUser).mock.calls[0]![0].user_metadata).toMatchObject({
      org_name: "Clínica Boa Vista", cobranca_plan_id: PLANO,
    });
  });

  it("⭐ #2846 when the trigger rejects a missing plan, asks the user to choose one rather than try again", async () => {
    vi.mocked(ensureTenantForUser).mockRejectedValue(new Error("signup provisioning: org insert failed: plano_obrigatorio"));
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista")).resolves.toEqual({ ok: false, error: "plano_obrigatorio" });
  });

  it("rejects a non-UUID plan before writing", async () => {
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista", "1 or 1=1")).resolves.toEqual({ ok: false, error: "validation_error" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("handles a provisioning exception instead of showing a blank page", async () => {
    vi.mocked(ensureTenantForUser).mockRejectedValue(new Error("banco fora do ar"));
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista")).resolves.toEqual({
      ok: false,
      error: "provision_failed",
    });
  });
});

describe("breaks the loop at all three entry points", () => {
  const ENTRY_POINTS: Array<[string, string]> = [
    ["app/onboarding/layout.tsx", 'if (!activeOrg) redirect("/get-started")'],
    ["app/onboarding/page.tsx", 'if (!activeOrg) redirect("/get-started")'],
    ["app/auth/confirm/route.ts", 'return redirectTo("/get-started")'],
  ];

  it.each(ENTRY_POINTS)("%s sends the user to recovery rather than back to login", async (file, expected) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(process.cwd(), file), "utf8");
    expect(source).toContain(expected);
  });

  it("the empty Inbox offers a way forward, not just a message", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(join(process.cwd(), "app/app/inbox/page.tsx"), "utf8");
    expect(source).toContain('href="/get-started"');
  });
});

describe("recoverOrganization — invitation-only installation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-forwarded-for" ? "203.0.113.43" : null),
    } as never);
    vi.mocked(requireAuth).mockResolvedValue({ id: USER.id } as never);
    vi.mocked(resolveActiveOrg).mockResolvedValue(null);
    vi.mocked(ensureTenantForUser).mockResolvedValue({
      provisioned: true,
      organizationId: "22222222-2222-4222-8222-222222222222",
    } as never);
    withUser();
  });

  it("rejects without provisioning", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("so_convite");

    const { recoverOrganization } = await import("./recoverOrganization");
    const res = await recoverOrganization("Plata Iphones");

    expect(res).toEqual({ ok: false, error: "somente_convite" });
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("CONTROL — recovery still works when sign-up is open", async () => {
    // Without this case, unconditional rejection would pass, and anyone signed in
    // without a company on an OPEN installation would lose their only way out.
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");

    const { recoverOrganization } = await import("./recoverOrganization");
    await expect(recoverOrganization("Plata Iphones")).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding/welcome",
    );

    expect(ensureTenantForUser).toHaveBeenCalled();
  });
});

describe("recoverOrganization — installation with approval", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.mocked(headers).mockResolvedValue({
      get: (k: string) => (k === "x-forwarded-for" ? "203.0.113.44" : null),
    } as never);
    vi.mocked(requireAuth).mockResolvedValue({ id: USER.id } as never);
    vi.mocked(resolveActiveOrg).mockResolvedValue(null);
    vi.mocked(ensureTenantForUser).mockResolvedValue({
      provisioned: true,
      organizationId: "22222222-2222-4222-8222-222222222222",
    } as never);
    vi.mocked(createRegistrationRequest).mockResolvedValue({ created: true, id: "pedido-1" });
    vi.mocked(estadoDoPedido).mockResolvedValue(null);
    withUser();
  });

  it("⭐ queues the request as PENDING without creating a company", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("com_aprovacao");
    const { recoverOrganization } = await import("./recoverOrganization");

    // Returns to the same screen, which now shows "Request sent".
    await expect(recoverOrganization("Clínica Boa Vista")).rejects.toThrow(
      "NEXT_REDIRECT:/get-started",
    );
    expect(createRegistrationRequest).toHaveBeenCalledWith(USER.id, "Clínica Boa Vista");
    expect(ensureTenantForUser, "a empresa nasceu sem aprovação").not.toHaveBeenCalled();
  });

  it("⭐ #2846 saves the chosen plan on the ACCOUNT where approval reads it", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("com_aprovacao");
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista", PLANO)).rejects.toThrow("NEXT_REDIRECT:/get-started");
    expect(updateAccount).toHaveBeenCalledWith({ data: { cobranca_plan_id: PLANO } });
    expect(createRegistrationRequest).toHaveBeenCalled();
  });

  it("⭐ rejection is final: resubmitting does not queue another request", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("com_aprovacao");
    vi.mocked(estadoDoPedido).mockResolvedValue("rejected");
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista")).resolves.toEqual({
      ok: false,
      error: "pedido_recusado",
    });
    expect(createRegistrationRequest).not.toHaveBeenCalled();
    expect(ensureTenantForUser).not.toHaveBeenCalled();
  });

  it("an invitation still prevents requesting a company of one's own", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("com_aprovacao");
    withUser({ invite_token: "token-que-nao-decodifica" });
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Empresa Nova")).resolves.toEqual({
      ok: false,
      error: "invite_pending",
    });
    expect(createRegistrationRequest).not.toHaveBeenCalled();
  });

  it("CONTROL — with the setting off, provisions as before without touching the queue", async () => {
    vi.mocked(modoDeCadastro).mockResolvedValue("aberto");
    const { recoverOrganization } = await import("./recoverOrganization");

    await expect(recoverOrganization("Clínica Boa Vista")).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding/welcome",
    );
    expect(ensureTenantForUser).toHaveBeenCalledTimes(1);
    expect(createRegistrationRequest).not.toHaveBeenCalled();
    expect(estadoDoPedido).not.toHaveBeenCalled();
  });
});
