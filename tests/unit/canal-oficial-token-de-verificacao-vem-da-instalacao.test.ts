import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const SEGREDO_DO_BANCO = "segredo-do-banco-de-teste";
const TOKEN_DO_BANCO = "token-do-banco-que-o-tenant-nao-ve";
const SEGREDO_DO_ENV = "segredo-do-env-de-teste";
const TOKEN_DO_ENV = "token-do-env-de-teste";

let linhaDaMeta: { app_secret_encrypted: string | null; verify_token_encrypted: string | null } | null = null;
let usuario: { id: string; idioma: "pt-BR"; is_platform_admin: boolean; support?: boolean } = {
  id: "u1",
  idioma: "pt-BR",
  is_platform_admin: false,
};

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: usuario, org: { orgId: ORG, role: "admin" } }),
}));

vi.mock("@/lib/supabase/admin", () => {
  const canal = {
    id: "canal-1",
    meta_phone_number_id: "1103328999528818",
    meta_waba_id: "2434045433735175",
    meta_token_encrypted: "\\x_cifra",
    phone_number: "+5511999998888",
    display_name: "Canal oficial",
    webhook_path_token: "tok-do-canal",
    status: "WORKING",
  };
  const cadeiaDoCanal = {
    select: () => cadeiaDoCanal,
    eq: () => cadeiaDoCanal,
    is: () => cadeiaDoCanal,
    maybeSingle: async () => ({ data: canal, error: null }),
  };
  return {
    createAdminClient: () => ({
      from: (tabela: string) =>
        tabela === "platform_meta_app"
          ? {
              select: () => ({
                eq: () => ({
                  abortSignal: () => ({ maybeSingle: async () => ({ data: linhaDaMeta, error: null }) }),
                }),
              }),
            }
          : cadeiaDoCanal,
    }),
  };
});

vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(),
  decryptWebhookSecret: async (_admin: unknown, cifrado: string) =>
    ({ cifra_segredo: SEGREDO_DO_BANCO, cifra_token: TOKEN_DO_BANCO })[cifrado] ?? null,
}));

const ORIGINAL = { ...process.env };

beforeEach(async () => {
  linhaDaMeta = null;
  usuario = { id: "u1", idioma: "pt-BR", is_platform_admin: false };
  delete process.env.META_APP_SECRET;
  delete process.env.META_WEBHOOK_VERIFY_TOKEN;
  // O resolvedor memoriza o par por 30s no `globalThis`; cada caso é uma instalação.
  (await import("@/lib/channels/meta/app")).invalidarAppDaMeta();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});

async function webhookDaTela(): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/v1/channels/official/route");
  const res = await GET(new NextRequest("http://localhost/api/v1/channels/official"));
  const corpo = (await res.json()) as { data: { webhook: Record<string, unknown> } };
  return corpo.data.webhook;
}

describe("GET /api/v1/channels/official — o token de verificação", () => {
  it("⭐ App cadastrado na instalação: não devolve token nenhum, e diz onde ele está", async () => {
    linhaDaMeta = { app_secret_encrypted: "cifra_segredo", verify_token_encrypted: "cifra_token" };
    // O `.env` antigo continua lá — e NÃO é mais o que a Meta precisa receber.
    process.env.META_APP_SECRET = SEGREDO_DO_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_DO_ENV;

    const webhook = await webhookDaTela();

    expect(webhook.verifyToken).toBeNull();
    expect(webhook.verifyTokenOrigem).toBe("instalacao");
    expect(JSON.stringify(webhook)).not.toContain(TOKEN_DO_BANCO);
    expect(webhook.callbackUrl).toContain("/api/v1/webhooks/meta/tok-do-canal");
  });

  it("só o .env: mostra o token do arquivo, como sempre mostrou", async () => {
    process.env.META_APP_SECRET = SEGREDO_DO_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_DO_ENV;

    const webhook = await webhookDaTela();

    expect(webhook.verifyToken).toBe(TOKEN_DO_ENV);
    expect(webhook.verifyTokenOrigem).toBe("ambiente");
  });

  it("meia credencial no banco cai para o .env — e a tela mostra o do .env, que é o que vale", async () => {
    linhaDaMeta = { app_secret_encrypted: "cifra_segredo", verify_token_encrypted: null };
    process.env.META_APP_SECRET = SEGREDO_DO_ENV;
    process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_DO_ENV;

    const webhook = await webhookDaTela();

    expect(webhook.verifyToken).toBe(TOKEN_DO_ENV);
    expect(webhook.verifyTokenOrigem).toBe("ambiente");
  });

  it("nada configurado em lugar nenhum: nem token, nem origem", async () => {
    const webhook = await webhookDaTela();

    expect(webhook.verifyToken).toBeNull();
    expect(webhook.verifyTokenOrigem).toBeNull();
  });
});

describe("GET /api/v1/channels/official — a porta para a tela da instalação", () => {
  it("quem administra a instalação recebe o endereço da tela", async () => {
    usuario = { ...usuario, is_platform_admin: true };

    expect((await webhookDaTela()).configurarEm).toBe("/admin/meta");
  });

  it("o admin de um tenant não recebe um link que daria 404 — nem em modo suporte", async () => {
    expect((await webhookDaTela()).configurarEm).toBeNull();

    usuario = { ...usuario, is_platform_admin: true, support: true };
    expect((await webhookDaTela()).configurarEm).toBeNull();
  });
});
