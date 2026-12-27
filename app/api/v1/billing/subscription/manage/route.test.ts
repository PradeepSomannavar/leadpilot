import { beforeEach, describe, expect, it, vi } from "vitest";

import { fakeDb, type FakeDb } from "@/tests/helpers/database-billing-false";

const h = vi.hoisted(() => ({
  papel: vi.fn(),
  linha: null as Record<string, unknown> | null,
  gerenciar: vi.fn(),
  taxaOk: true,
  banco: undefined as unknown as FakeDb,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.papel }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: async () => true }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: h.taxaOk }) }));
vi.mock("@/lib/billing/providers", () => ({ adapter: () => ({ urlDeGerenciar: h.gerenciar }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));

import { ProviderError } from "@/lib/billing/providers/contract";

import { POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  h.linha = { provider: "stripe", provider_customer_id: "cus_1" };
  h.taxaOk = true;
  h.banco = fakeDb(() => ({ data: h.linha }));
  h.papel.mockResolvedValue({ ok: true, user: { id: "admin-1" }, org: { orgId: "15151515-0000-4000-8000-000000000001" } });
  h.gerenciar.mockResolvedValue("https://billing.stripe.com/p/session/x");
});

describe("gerenciar o pagamento", () => {
  it("⭐ devolve o portal do provedor, com volta para Plano e cobrança", async () => {
    expect((await (await POST()).json()).data).toEqual({ url: "https://billing.stripe.com/p/session/x" });
    expect(h.gerenciar).toHaveBeenCalledWith({ clienteRef: "cus_1", urlDeVolta: expect.stringMatching(/\/cobranca\/volta\?para=painel$/) });
  });

  it("sem assinatura no provedor, ou provedor sem portal: 409 sem_portal", async () => {
    h.linha = { provider: null, provider_customer_id: null };
    expect((await (await POST()).json()).error.code).toBe("sem_portal");
    h.linha = { provider: "stripe", provider_customer_id: "cus_1" };
    h.gerenciar.mockResolvedValue(null);
    expect((await (await POST()).json()).error.code).toBe("sem_portal");
  });

  it("provedor fora do ar: 503", async () => {
    h.gerenciar.mockRejectedValue(new ProviderError(503, "api_error", true));
    expect((await POST()).status).toBe(503);
  });

  it("acima de 10 por minuto da mesma empresa: 429 sem abrir o portal", async () => {
    h.taxaOk = false;
    expect((await POST()).status).toBe(429);
    expect(h.gerenciar).not.toHaveBeenCalled();
  });
});
