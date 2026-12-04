import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

const { sendMock, listMock, getMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  listMock: vi.fn(),
  getMock: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: vi.fn(function () {
    return { emails: { send: sendMock }, domains: { list: listMock, get: getMock } };
  }),
}));

import { encryptKey, bufToBytea } from "@/lib/crypto/aes_gcm";
import {
  carregarContaResend,
  contaResendDaLinha,
  enviarPelaContaDaOrganizacao,
  estadoDaContaResend,
  verificarDominioNaResend,
  dominioOficialDaContaResend,
} from "@/lib/email/resend-da-organizacao";

const KEY_FIXTURE = "re_test_key_1234567890";

function rowEncrypted(fromEmail = "contato@lojadaana.com") {
  const env = encryptKey(KEY_FIXTURE);
  return {
    organization_id: "org-1",
    api_key_ciphertext: bufToBytea(env.ciphertext),
    api_key_iv: bufToBytea(env.iv),
    api_key_tag: bufToBytea(env.tag),
    api_key_last4: env.last4,
    from_email: fromEmail,
  };
}

function adminWith(row: unknown, errorLocal: { code?: string; message: string } | null = null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            errorLocal ? { data: null, error: errorLocal } : { data: row, error: null },
        }),
      }),
    }),
  } as never;
}

beforeEach(() => {
  sendMock.mockReset();
  listMock.mockReset();
  getMock.mockReset();
});

describe("dominioOficialDaContaResend — connected-account records", () => {
  const domain = {
    name: "lojadaana.com",
    status: "verified",
    capabilities: { sending: "enabled", receiving: "disabled" },
    records: [
      {
        record: "SPF",
        type: "CNAME",
        name: "outbound",
        value: "envio.provedor.example",
        status: "verified",
        ttl: "Auto",
      },
    ],
  };

  it("Fetches by the account's own ID and projects only public diagnosis", async () => {
    listMock.mockResolvedValue({ data: { data: [{ ...domain, id: "dominio-a" }] }, error: null });
    getMock.mockResolvedValue({ data: { ...domain, id: "dominio-a" }, error: null });
    const result = await dominioOficialDaContaResend({
      apiKey: KEY_FIXTURE,
      fromEmail: "contato@lojadaana.com",
    });
    expect(getMock).toHaveBeenCalledWith("dominio-a");
    expect(result).toEqual({ ok: true, dominio: domain });
    expect(JSON.stringify(result)).not.toContain(KEY_FIXTURE);
    expect(result).not.toHaveProperty("client");
  });

  it("Does not use records attributed to another domain by the response", async () => {
    listMock.mockResolvedValue({ data: { data: [{ ...domain, id: "dominio-a" }] }, error: null });
    getMock.mockResolvedValue({ data: { ...domain, name: "outra-empresa.example" }, error: null });
    await expect(
      dominioOficialDaContaResend({ apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" }),
    ).resolves.toEqual({ ok: false, motivo: "consulta_indisponivel" });
  });
});

describe("contaResendDaLinha — reader", () => {
  it("Decrypts the row and returns plaintext key plus sender", () => {
    const account = contaResendDaLinha(rowEncrypted());
    expect(account).toEqual({ apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" });
  });

  it("NEVER returns ciphertext or encryption columns", () => {
    const accountLocal = contaResendDaLinha(rowEncrypted());
    expect(accountLocal).not.toHaveProperty("api_key_ciphertext");
    expect(accountLocal).not.toHaveProperty("api_key_iv");
    expect(accountLocal).not.toHaveProperty("api_key_tag");
    expect(JSON.stringify(accountLocal)).not.toContain(bufToBytea(encryptKey(KEY_FIXTURE).ciphertext));
  });

  it("The parser returns null for unreadable rows; the loader distinguishes absence", () => {
    const invalid = [
      null,
      undefined,
      "texto",
      42,
      {},
      { from_email: "a@b.com" },
      { ...rowEncrypted(""), from_email: "" },
      { ...rowEncrypted(), from_email: 7 },
      { ...rowEncrypted(), api_key_iv: bufToBytea(Buffer.alloc(12, 9)) },
      { ...rowEncrypted(), api_key_tag: "nao-e-hex" },
    ];
    for (const entry of invalid) {
      expect(
        () => contaResendDaLinha(entry),
        JSON.stringify(entry) ?? "undefined",
      ).not.toThrow();
      expect(contaResendDaLinha(entry), JSON.stringify(entry) ?? "undefined").toBeNull();
    }
  });

  it("A very short key is not a usable account", () => {
    const env = encryptKey("re_curta");
    expect(
      contaResendDaLinha({
        api_key_ciphertext: bufToBytea(env.ciphertext),
        api_key_iv: bufToBytea(env.iv),
        api_key_tag: bufToBytea(env.tag),
        from_email: "a@b.com",
      }),
    ).toBeNull();
  });
});

describe("carregarContaResend — database reading", () => {
  it("A saved account with invalid encryption rejects instead of becoming absent", async () => {
    await expect(
      carregarContaResend(adminWith({ ...rowEncrypted(), api_key_tag: "invalida" }), "org-1"),
    ).rejects.toThrow("conta_resend_indisponivel");
  });

  it.each(["42P01", "42501", "XX000"])("Error %s authorizes no alternative sender", async (code) => {
    await expect(
      carregarContaResend(adminWith(null, { code, message: "falha sintética" }), "org-1"),
    ).rejects.toThrow("conta_resend_indisponivel");
  });

  it("Reads and decrypts the ORGANIZATION row", async () => {
    const accountLocal2 = await carregarContaResend(adminWith(rowEncrypted()), "org-1");
    expect(accountLocal2).toEqual({ apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" });
  });

  it("Read errors reject instead of returning absence", async () => {
    await expect(
      carregarContaResend(
        adminWith(null, { code: "42P01", message: "relation does not exist" }),
        "org-1",
      ),
    ).rejects.toThrow("conta_resend_indisponivel");
  });

  it("A missing row is null, preserving the no-account unchanged-behavior invariant", async () => {
    expect(await carregarContaResend(adminWith(null), "org-1")).toBeNull();
  });
});

describe("estadoDaContaResend — what the screen may see", () => {
  it("Read failure does not tell the screen that the account is absent", async () => {
    await expect(
      estadoDaContaResend(adminWith(null, { code: "42501", message: "falha" }), "org-1"),
    ).rejects.toThrow("conta_resend_indisponivel");
  });
  it("Returns only address and last 4 characters, never the key", async () => {
    const state = await estadoDaContaResend(adminWith(rowEncrypted()), "org-1");
    expect(state).toEqual({ from_email: "contato@lojadaana.com", api_key_last4: "7890" });
    expect(JSON.stringify(state)).not.toContain(KEY_FIXTURE);
    expect(state).not.toHaveProperty("api_key_ciphertext");
  });

  it("A missing row is null", async () => {
    expect(await estadoDaContaResend(adminWith(null), "org-1")).toBeNull();
  });
});

describe("verificarDominioNaResend — criterion E", () => {
  it("A receive-only verified domain does not claim a sending connection", async () => {
    listMock.mockResolvedValue({
      data: {
        data: [
          {
            name: "lojadaana.com",
            status: "verified",
            capabilities: { sending: "disabled", receiving: "enabled" },
          },
        ],
      },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      { ok: false, motivo: "envio_desabilitado" },
    );
  });

  it.each([
    ["restricted_api_key", 401, "permissao_insuficiente"],
    ["invalid_permission", 403, "permissao_insuficiente"],
    ["restricted_api_key", 403, "chave_recusada"],
    ["service_unavailable", 503, "consulta_indisponivel"],
    ["rate_limit_exceeded", 429, "consulta_indisponivel"],
  ])("Classifies %s/%i without exposing the raw message", async (name, statusCode, reason) => {
    listMock.mockResolvedValue({ data: null, error: { name, statusCode, message: KEY_FIXTURE } });
    const r = await verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com");
    expect(r).toEqual({ ok: false, motivo: reason });
    expect(JSON.stringify(r)).not.toContain(KEY_FIXTURE);
  });

  it.each([
    "bad<sender@lojadaana.com",
    'bad"sender@lojadaana.com',
    "bad,sender@lojadaana.com",
    "bad;sender@lojadaana.com",
  ])("Rejects %s under the same From rules before network access", async (fromEmail) => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "lojadaana.com", status: "verified" }] },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, fromEmail)).resolves.toEqual({
      ok: false,
      motivo: "sem_endereco",
    });
    expect(listMock).not.toHaveBeenCalled();
  });

  it("A VERIFIED account domain returns ok", async () => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "lojadaana.com", status: "verified" }] },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      {
        ok: true,
      },
    );
  });

  it("A PENDING account domain returns dominio_nao_verificado WITH the domain and dedicated wording", async () => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "lojadaana.com", status: "pending" }] },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      {
        ok: false,
        motivo: "dominio_nao_verificado",
        dominio: "lojadaana.com",
      },
    );
  });

  it("A PARTIALLY verified domain does NOT count as verified", async () => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "lojadaana.com", status: "partially_verified" }] },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      {
        ok: false,
        motivo: "dominio_nao_verificado",
        dominio: "lojadaana.com",
      },
    );
  });

  it("A domain absent from the account returns dominio_nao_verificado", async () => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "outra.com", status: "verified" }] },
      error: null,
    });
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      {
        ok: false,
        motivo: "dominio_nao_verificado",
        dominio: "lojadaana.com",
      },
    );
  });

  it("A Resend-rejected key returns chave_recusada separately from domain errors", async () => {
    listMock.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "bad key" },
    });
    await expect(
      verificarDominioNaResend("re_invalida_0000", "contato@lojadaana.com"),
    ).resolves.toEqual({
      ok: false,
      motivo: "chave_recusada",
    });
  });

  it("Network failure does not accuse an invalid key or throw", async () => {
    listMock.mockRejectedValue(new Error("fetch failed"));
    await expect(verificarDominioNaResend(KEY_FIXTURE, "contato@lojadaana.com")).resolves.toEqual(
      {
        ok: false,
        motivo: "consulta_indisponivel",
      },
    );
  });

  it("A nonaddress-shaped value rejects BEFORE calling Resend", async () => {
    await expect(verificarDominioNaResend(KEY_FIXTURE, "nao-e-endereco")).resolves.toEqual({
      ok: false,
      motivo: "sem_endereco",
    });
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe("enviarPelaContaDaOrganizacao — sending", () => {
  it("Sends with the ORGANIZATION `from` domain and display name", async () => {
    sendMock.mockResolvedValue({ data: { id: "e-mail-org" }, error: null });
    const r = await enviarPelaContaDaOrganizacao(
      { apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" },
      { to: "cliente@exemplo.com", subject: "Oi", html: "<p>Oi</p>", fromName: "Loja da Ana" },
    );
    expect(r).toEqual({ ok: true, id: "e-mail-org" });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]![0].from).toBe("Loja da Ana <contato@lojadaana.com>");
  });

  it("Without a display name, sends with the plain address", async () => {
    sendMock.mockResolvedValue({ data: { id: "e-mail-org" }, error: null });
    await enviarPelaContaDaOrganizacao(
      { apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" },
      { to: "cliente@exemplo.com", subject: "Oi", html: "<p>Oi</p>" },
    );
    expect(sendMock.mock.calls[0]![0].from).toBe("contato@lojadaana.com");
  });

  it("Sending with an unverified domain maps to `dominio_nao_verificado`, not generic failure", async () => {
    sendMock.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "The domain is not verified" },
    });
    const r = await enviarPelaContaDaOrganizacao(
      { apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" },
      { to: "cliente@exemplo.com", subject: "Oi", html: "<p>Oi</p>" },
    );
    expect(r.ok).toBe(false);
    expect(r.error).toBe("dominio_nao_verificado");
  });

  it("Rate limiting maps to `rate_limited`", async () => {
    sendMock.mockResolvedValue({
      data: null,
      error: { name: "rate_limit_exceeded", message: "too many" },
    });
    const r = await enviarPelaContaDaOrganizacao(
      { apiKey: KEY_FIXTURE, fromEmail: "contato@lojadaana.com" },
      { to: "cliente@exemplo.com", subject: "Oi", html: "<p>Oi</p>" },
    );
    expect(r.error).toBe("rate_limited");
  });

  it("An injectable sender rejects without calling Resend", async () => {
    const r = await enviarPelaContaDaOrganizacao(
      { apiKey: KEY_FIXTURE, fromEmail: "quebra\r\nBcc: terceiro@x.com" },
      { to: "cliente@exemplo.com", subject: "Oi", html: "<p>Oi</p>" },
    );
    expect(r).toEqual({ ok: false, error: "not_configured" });
    expect(sendMock).not.toHaveBeenCalled();
  });
});
