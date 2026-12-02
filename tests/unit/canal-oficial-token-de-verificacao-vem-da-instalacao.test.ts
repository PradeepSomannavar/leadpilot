import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const SECRET_OF_DATABASE = "segredo-do-banco-de-teste";
const TOKEN_OF_DATABASE = "token-do-banco-que-o-tenant-nao-ve";
const SECRET_OF_ENV = "segredo-do-env-de-teste";
const TOKEN_OF_ENV = "token-do-env-de-teste";

let rowOfGoal: { app_secret_encrypted: string | null; verify_token_encrypted: string | null } | null = null;
let user: { id: string; idioma: "pt-BR"; is_platform_admin: boolean; support?: boolean } = {
  id: "u1",
  idioma: "pt-BR",
  is_platform_admin: false,
};

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: user, org: { orgId: ORG, role: "admin" } }),
}));

vi.mock("@/lib/supabase/admin", () => {
  const channel = {
    id: "canal-1",
    meta_phone_number_id: "1103328999528818",
    meta_waba_id: "2434045433735175",
    meta_token_encrypted: "\\x_cifra",
    phone_number: "+5511999998888",
    display_name: "Canal oficial",
    webhook_path_token: "tok-do-canal",
    status: "WORKING",
  };
  const chainOfChannel = {
    select: () => chainOfChannel,
    eq: () => chainOfChannel,
    is: () => chainOfChannel,
    maybeSingle: async () => ({ data: channel, error: null }),
  };
  return {
    createAdminClient: () => ({
      from: (table: string) =>
        table === "platform_meta_app"
          ? {
              select: () => ({
                eq: () => ({
                  abortSignal: () => ({ maybeSingle: async () => ({ data: rowOfGoal, error: null }) }),
                }),
              }),
            }
          : chainOfChannel,
    }),
  };
});

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(),
  decryptWebhookSecret: async (admin: unknown, encrypted: string) =>
    ({ cifra_segredo: SECRET_OF_DATABASE, cifra_token: TOKEN_OF_DATABASE })[encrypted] ?? null,
}));

const ORIGINAL = { ...process.env };

beforeEach(async () => {
  rowOfGoal = null;
  user = { id: "u1", idioma: "pt-BR", is_platform_admin: false };
  delete process.env.META_APP_SECRET;
  delete process.env.META_WEBHOOK_VERIFY_TOKEN;

  (await import("@/lib/channels/meta/app")).invalidarAppDaMeta();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});

async function webhookOfScreen(): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/v1/channels/official/route");
  const res = await GET(new NextRequest("http://localhost/api/v1/channels/official"));
  const body = (await res.json()) as { data: { webhook: Record<string, unknown> } };
  return body.data.webhook;
}

describe("GET /api/v1/channels/official — the verification token", () => {
  it("⭐ App registered upon installation: does not return any tokens, and tells you where it is", async () => {
    rowOfGoal = { app_secret_encrypted: "cifra_segredo", verify_token_encrypted: "cifra_token" };

    process.env.META_APP_SECRET = SECRET_OF_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_OF_ENV;

    const webhook = await webhookOfScreen();

    expect(webhook.verifyToken).toBeNull();
    expect(webhook.verifyTokenOrigem).toBe("instalacao");
    expect(JSON.stringify(webhook)).not.toContain(TOKEN_OF_DATABASE);
    expect(webhook.callbackUrl).toContain("/api/v1/webhooks/meta/tok-do-canal");
  });

  it("just the .env: shows the file token, as it always did", async () => {
    process.env.META_APP_SECRET = SECRET_OF_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_OF_ENV;

    const webhook = await webhookOfScreen();

    expect(webhook.verifyToken).toBe(TOKEN_OF_ENV);
    expect(webhook.verifyTokenOrigem).toBe("ambiente");
  });

  it("half a credential in the bank falls to the .env — and the screen shows the .env, which is what it's worth", async () => {
    rowOfGoal = { app_secret_encrypted: "cifra_segredo", verify_token_encrypted: null };
    process.env.META_APP_SECRET = SECRET_OF_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_OF_ENV;

    const webhook = await webhookOfScreen();

    expect(webhook.verifyToken).toBe(TOKEN_OF_ENV);
    expect(webhook.verifyTokenOrigem).toBe("ambiente");
  });

  it("nothing configured anywhere: neither token, nor origin", async () => {
    const webhook = await webhookOfScreen();

    expect(webhook.verifyToken).toBeNull();
    expect(webhook.verifyTokenOrigem).toBeNull();
  });
});

describe("GET /api/v1/channels/official — the port to the installation screen", () => {
  it("whoever administers the installation receives the screen address", async () => {
    user = { ...user, is_platform_admin: true };

    expect((await webhookOfScreen()).configurarEm).toBe("/admin/meta");
  });

  it("a tenant admin does not receive a link that would give 404 — not even in support mode", async () => {
    expect((await webhookOfScreen()).configurarEm).toBeNull();

    user = { ...user, is_platform_admin: true, support: true };
    expect((await webhookOfScreen()).configurarEm).toBeNull();
  });
});
