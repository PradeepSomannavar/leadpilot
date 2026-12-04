import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ gravar: vi.fn(), voltar: vi.fn(), audit: vi.fn() }));

// The action goes through `requireAdminWriteOrReject` (admin-escrita-exige-scope-full guard, rule D:
// a "use server" file does not call `requirePlatformAdminEscrita` directly).
vi.mock("@/lib/auth/escritaDeAdminOuRecusa", () => ({
  requireAdminWriteOrReject: async () => ({ ok: true, ctx: { user: { id: "dono" } } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/instalacao/config", () => ({
  gravarPelaTela: deps.gravar,
  voltarAoAmbiente: deps.voltar,
  estadoParaTela: async (key: string) => ({
    chave: key, fonte: "banco", configurado: true, last4: null, ehSegredo: false, valorVisivel: null,
  }),
}));

import { CATALOGO_DA_INSTALACAO } from "@/lib/instalacao/catalogo";

import { salvarConfiguracaoDaInstalacao, voltarConfiguracaoAoPadrao } from "./salvarConfiguracaoDaInstalacao";

const BILLING_KEYS = CATALOGO_DA_INSTALACAO.filter((c) => c.telaDona === "cobranca").map((c) => c.chave);

beforeEach(() => {
  vi.clearAllMocks();
  deps.gravar.mockResolvedValue({ ok: true });
  deps.voltar.mockResolvedValue({ ok: true });
});

describe("billing keys can only be written from the Billing screen", () => {
  it("control: the probe sees all six billing keys (Stripe and Asaas)", () => {
    expect(BILLING_KEYS).toHaveLength(6);
  });

  it.each(BILLING_KEYS)("saving %s through the generic action is rejected without writing or auditing", async (key) => {
    const r = await salvarConfiguracaoDaInstalacao(key, "valor-qualquer-1234");
    expect(r).toEqual({ ok: false, erro: "This setting can't be changed here." });
    expect(deps.gravar).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it.each(BILLING_KEYS)("resetting %s through the generic action is rejected without deleting", async (key) => {
    const r = await voltarConfiguracaoAoPadrao(key);
    expect(r).toEqual({ ok: false, erro: "This setting can't be changed here." });
    expect(deps.voltar).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("control: a key from another screen can still be saved", async () => {
    const r = await salvarConfiguracaoDaInstalacao("SUPPORT_EMAIL", "ajuda@exemplo.com");
    expect(r.ok).toBe(true);
    expect(deps.gravar).toHaveBeenCalledWith("SUPPORT_EMAIL", "ajuda@exemplo.com", expect.objectContaining({ ehSegredo: false }));
  });
});
