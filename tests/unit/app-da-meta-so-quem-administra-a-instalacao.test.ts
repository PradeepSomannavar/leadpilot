import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-4111-8111-111111111111";
const SECRET = "0123456789abcdef0123456789abcdef";


let rowOfAdmin: Record<string, unknown> | null = null;
const tablesOfSession: string[] = [];
const tablesOfServiceRole: string[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: USER } }, error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2" }, error: null }),
        listFactors: async () => ({ data: { totp: [] }, error: null }),
      },
    },
    from: (table: string) => {
      tablesOfSession.push(table);
      if (table !== "platform_admins") throw new Error(`[dublê] a sessão não lê ${table}`);
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({ data: rowOfAdmin, error: null }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      tablesOfServiceRole.push(table);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { app_secret_encrypted: "cifra(antiga)", verify_token_encrypted: "cifra(token-antigo)" },
              error: null,
            }),
          }),
        }),
        upsert: async () => ({ error: null }),
      };
    },
  }),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (admin: unknown, value: string) => `cifra(${value})`,
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

beforeEach(() => {
  rowOfAdmin = null;
  tablesOfSession.length = 0;
  tablesOfServiceRole.length = 0;
});

async function actions() {
  return import("@/app/actions/settings/updateMetaApp");
}


function destinationOfRedirect(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) return null;
  return digest.split(";")[2] ?? null;
}

async function refusal(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
  } catch (error) {
    return destinationOfRedirect(error);
  }
  return "(a action terminou sem redirecionar)";
}

const ADMIN_OF_INSTALLATION = {
  user_id: USER,
  scope: "full",
  mfa_required: false,
  revoked_at: null,
};

describe("updateMetaApp — the installation gate", () => {
  it("support_readonly HAS the line and still doesn't write it: writing requires scope full", async () => {
    rowOfAdmin = { ...ADMIN_OF_INSTALLATION, scope: "support_readonly" };
    const { updateMetaApp: updateGoalApp } = await actions();

    await expect(updateGoalApp({ app_secret: SECRET })).resolves.toEqual({ ok: false, error: "forbidden_scope" });
    expect(tablesOfServiceRole).toEqual([]);
  });

  it("⭐ session WITHOUT a line in platform_admins is sent to /admin/forbidden before touching the bank", async () => {
    const { updateMetaApp: updateGoalApp } = await actions();

    expect(await refusal(() => updateGoalApp({ app_secret: SECRET }))).toBe("/admin/forbidden");


    expect(tablesOfSession).toEqual(["platform_admins"]);
    expect(tablesOfServiceRole, "a action leu ou gravou o app da Meta para quem não administra a instalação").toEqual([]);
  });

  it("CONTROL: with the line in platform_admins, the same call reaches the installation database", async () => {
    rowOfAdmin = ADMIN_OF_INSTALLATION;
    const { updateMetaApp: updateGoalApp } = await actions();

    expect(await updateGoalApp({ app_secret: SECRET })).toEqual({ ok: true });
    expect(tablesOfServiceRole).toContain("platform_meta_app");
  });
});

describe("rotateVerifyTokenDaMeta — the installation gate", () => {
  it("⭐ session WITHOUT a line in platform_admins is sent to /admin/forbidden before touching the bank", async () => {
    const { rotacionarVerifyTokenDaMeta: rotacionarVerifyTokenOfGoal } = await actions();

    expect(await refusal(() => rotacionarVerifyTokenOfGoal())).toBe("/admin/forbidden");
    expect(tablesOfSession).toEqual(["platform_admins"]);
    expect(tablesOfServiceRole, "a rotação gerou token para quem não administra a instalação").toEqual([]);
  });

  it("CONTROL: with the line in platform_admins, the rotation reaches the installation bank", async () => {
    rowOfAdmin = ADMIN_OF_INSTALLATION;
    const { rotacionarVerifyTokenDaMeta: rotacionarVerifyTokenOfGoal } = await actions();

    const r = await rotacionarVerifyTokenOfGoal();
    expect(r.ok).toBe(true);
    expect(tablesOfServiceRole).toContain("platform_meta_app");
  });
});
