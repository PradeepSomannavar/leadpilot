import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ valor: vi.fn(), decifra: vi.fn() }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: h.valor }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: h.decifra }));

import { chaveDaInstalacao, zernioCredsForAccountId } from "./credentials";

function db(row: Record<string, unknown> | null) {
  const q = {
    select: () => q,
    eq: () => q,
    is: () => q,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  return { from: () => q } as never;
}

const lookup = { organizationId: "org-1", accountId: "conta-1" };

beforeEach(() => {
  vi.clearAllMocks();
  h.valor.mockResolvedValue({ valor: "  chave-da-instalacao  ", fonte: "banco" });
  h.decifra.mockResolvedValue("chave-propria");
});

describe("Installation key", () => {
  it("Reads through the resolver and trims spaces; empty means `null`", async () => {
    expect(await chaveDaInstalacao()).toBe("chave-da-instalacao");
    expect(h.valor).toHaveBeenCalledWith("ZERNIO_PLATFORM_API_KEY");
    h.valor.mockResolvedValue({ valor: "  ", fonte: "ambiente" });
    expect(await chaveDaInstalacao()).toBeNull();
  });
});

describe("zernioCredsForAccountId", () => {
  it("An installation session uses the installation key without decrypting anything", async () => {
    const creds = await zernioCredsForAccountId(
      db({
        zernio_account_id: "conta-1",
        zernio_token_encrypted: null,
        zernio_credencial_da_instalacao: true,
      }),
      lookup,
    );
    expect(creds).toMatchObject({
      accountId: "conta-1",
      apiKey: "chave-da-instalacao",
      source: "installation",
    });
    expect(h.decifra).not.toHaveBeenCalled();
  });

  it("An installation session without a configured key returns `null` so the caller falls back to .env", async () => {
    h.valor.mockResolvedValue({ valor: null, fonte: "ausente" });
    expect(
      await zernioCredsForAccountId(
        db({
          zernio_account_id: "conta-1",
          zernio_token_encrypted: null,
          zernio_credencial_da_instalacao: true,
        }),
        lookup,
      ),
    ).toBeNull();
  });

  it("An own-key session still reads its encrypted copy", async () => {
    const creds = await zernioCredsForAccountId(
      db({
        zernio_account_id: "conta-1",
        zernio_token_encrypted: "cifrada",
        zernio_credencial_da_instalacao: false,
      }),
      lookup,
    );
    expect(creds).toMatchObject({ apiKey: "chave-propria", source: "session" });
    expect(h.valor).not.toHaveBeenCalled();
  });
});
