import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  existente: null as Record<string, unknown> | null,
  segredoAtual: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "33333333-3333-4333-8333-333333333333", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(async (db: unknown, v: string) => `cifrado:${v}`),
}));
vi.mock("@/lib/webhooks/url-publica", () => ({ basePublicaDaInstalacao: () => "https://crm.test" }));
vi.mock("@/lib/channels/conexao-um-clique", () => ({ umCliqueDisponivel: async () => false }));
vi.mock("@/lib/channels/connect", () => ({
  PARTNER_CHANNEL_LABEL: "Parceiro",
  partnerEndpoint: () => "https://p.test",
  validatePartnerCredentials: vi.fn(async () => ({
    ok: true,
    phoneNumber: "5511999990000",
    displayName: "Store",
    qualityRating: null,
  })),
  findPartnerSession: vi.fn(async () => h.existente),
  savePartnerSession: vi.fn(async () => ({ error: null, id: "sessao-1" })),
  segredoAtualDoWebhook: h.segredoAtual,

  registrarWebhookDoNumero: vi.fn(async () => null),
}));

import { POST } from "@/app/api/v1/channels/partner/route";

const ACCOUNT = "a".repeat(24);
const OTHER = "b".repeat(24);
const SECRET_OLD = "segredo-que-ja-esta-colado-no-provedor";

function sessionOwn(about: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sessao-1",
    accountId: ACCOUNT,
    displayName: "Store",
    webhookPathToken: "tok-atual",
    archivedAt: null,
    pelaInstalacao: false,
    webhookId: null,
    ...about,
  };
}

async function connect(account: string): Promise<string> {
  const r = await POST(
    new NextRequest("https://crm.test/api/v1/channels/partner", {
      method: "POST",
      body: JSON.stringify({ account_id: account, api_key: "chave-propria-123" }),
    }),
  );
  expect(r.status).toBe(200);
  const body = (await r.json()) as { data: { webhook_secret: string | null } };
  expect(body.data.webhook_secret).toBeTruthy();
  return body.data.webhook_secret as string;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.segredoAtual.mockResolvedValue(SECRET_OLD);
});

describe("webhook secret when reconnecting via own key", () => {
  it("the SAME active number reuses the secret: the subscription already delivered is still valid", async () => {
    h.existente = sessionOwn();
    expect(await connect(ACCOUNT)).toBe(SECRET_OLD);
  });

  it("changed account generates NEW secret: those who had the old one no longer subscribe to valid events", async () => {
    h.existente = sessionOwn();
    const secret = await connect(OTHER);
    expect(secret).not.toBe(SECRET_OLD);
    expect(h.segredoAtual).not.toHaveBeenCalled();
  });

  it("connection deleted and connected again generates NEW secret, as the screen promises", async () => {
    h.existente = sessionOwn({ archivedAt: "2026-11-01T00:00:00.000Z" });
    const secret = await connect(ACCOUNT);
    expect(secret).not.toBe(SECRET_OLD);
    expect(h.segredoAtual).not.toHaveBeenCalled();
  });
});
