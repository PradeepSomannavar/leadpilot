import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));

import {
  EVENTOS_DO_WEBHOOK,
  apagarWebhook,
  contaConectadaNoPerfil,
  contaEstaNoPerfil,
  desconectarConta,
  garantirPerfil,
  garantirWebhook,
  motivoDaVolta,
  nomeDoPerfil,
  urlDaPaginaDeConexao,
  whatsappDoPerfil,
} from "./conexao-pela-instalacao";

interface Call {
  metodo: string;
  caminho: string;
  corpo: unknown;
}
let calls: Call[] = [];
let responses: Array<(c: Call) => { status: number; body?: unknown } | undefined> = [];

function call(n: number): Call {
  const c = calls[n];
  if (!c) throw new Error(`a chamada ${n} ao provedor não aconteceu`);
  return c;
}

function reply(fn: (c: Call) => { status: number; body?: unknown } | undefined) {
  responses.push(fn);
}

beforeEach(() => {
  calls = [];
  responses = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const c: Call = {
        metodo: init.method ?? "GET",
        caminho: url.replace("https://zernio.test/v1/", ""),
        corpo: init.body ? JSON.parse(init.body as string) : undefined,
      };
      calls.push(c);
      for (const r of responses) {
        const res = r(c);
        if (res)
          return new Response(res.body === undefined ? null : JSON.stringify(res.body), {
            status: res.status,
          });
      }
      return new Response(JSON.stringify({ erro: "sem dublê" }), { status: 500 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const ORG = { id: "0f1e2d3c-aaaa-bbbb-cccc-000000000001", nome: "Loja da Ana" };
const PROFILE = "a".repeat(24);
const ACCOUNT = "b".repeat(24);

describe("Ensure profile", () => {
  it("Reuses the stored profile without creating another", async () => {
    reply((c) =>
      c.metodo === "GET" && c.caminho === "profiles"
        ? { status: 200, body: { profiles: [{ _id: PROFILE, name: "x" }] } }
        : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, perfilGravado: PROFILE })).toBe(PROFILE);
    expect(calls.filter((c) => c.metodo === "POST")).toHaveLength(0);
  });

  it("Finds a profile created by an earlier attempt through its name", async () => {
    reply((c) =>
      c.metodo === "GET"
        ? { status: 200, body: { profiles: [{ _id: PROFILE, name: nomeDoPerfil(ORG) }] } }
        : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, perfilGravado: null })).toBe(PROFILE);
    expect(calls.filter((c) => c.metodo === "POST")).toHaveLength(0);
  });

  it("A renamed organization or changed brand reuses the profile ID without creating another", async () => {
    reply((c) =>
      c.metodo === "GET"
        ? {
            status: 200,
            body: { profiles: [{ _id: PROFILE, name: `Marca Velha · Nome Antigo · ${ORG.id}` }] },
          }
        : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, marca: "Marca Nova", perfilGravado: null })).toBe(
      PROFILE,
    );
    expect(calls.filter((c) => c.metodo === "POST")).toHaveLength(0);
  });

  it("ANOTHER organization's profile sharing an ID prefix is not reused", async () => {
    const neighboring = `${ORG.id.slice(0, 8)}-ffff-ffff-ffff-000000000009`;
    reply((c) =>
      c.metodo === "GET"
        ? { status: 200, body: { profiles: [{ _id: "c".repeat(24), name: `Loja da Ana · ${neighboring}` }] } }
        : undefined,
    );
    reply((c) =>
      c.metodo === "POST" ? { status: 201, body: { profile: { _id: PROFILE } } } : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, perfilGravado: null })).toBe(PROFILE);
  });

  it("Creates with organization name and full organization ID at the end", async () => {
    reply((c) => (c.metodo === "GET" ? { status: 200, body: { profiles: [] } } : undefined));
    reply((c) =>
      c.metodo === "POST" ? { status: 201, body: { profile: { _id: PROFILE } } } : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, perfilGravado: null })).toBe(PROFILE);
    expect(calls.find((c) => c.metodo === "POST")?.corpo).toEqual({
      name: `Loja da Ana · ${ORG.id}`,
    });
  });

  it("With white-label branding, the INSTALLATION brand leads, distinguishing systems sharing an account", async () => {
    reply((c) => (c.metodo === "GET" ? { status: 200, body: { profiles: [] } } : undefined));
    reply((c) =>
      c.metodo === "POST" ? { status: 201, body: { profile: { _id: PROFILE } } } : undefined,
    );
    await garantirPerfil("k", { ...ORG, marca: "  Marca   Exemplo ", perfilGravado: null });
    expect(calls.find((c) => c.metodo === "POST")?.corpo).toEqual({
      name: `Marca Exemplo · Loja da Ana · ${ORG.id}`,
    });
  });

  it("Long brand and name are truncated; without a brand, uses the prefix-free format", () => {
    const nameLocal = nomeDoPerfil({ id: ORG.id, nome: "N".repeat(80), marca: "M".repeat(80) });
    expect(nameLocal).toBe(`${"M".repeat(30)} · ${"N".repeat(40)} · ${ORG.id}`);
    expect(nomeDoPerfil({ ...ORG, marca: null })).toBe(`Loja da Ana · ${ORG.id}`);
    expect(nomeDoPerfil({ ...ORG, marca: "   " })).toBe(`Loja da Ana · ${ORG.id}`);
  });

  it("Creation 409 converges to the existing profile", async () => {
    let lists = 0;
    reply((c) =>
      c.metodo === "GET"
        ? {
            status: 200,
            body: { profiles: lists++ === 0 ? [] : [{ _id: PROFILE, name: nomeDoPerfil(ORG) }] },
          }
        : undefined,
    );
    reply((c) =>
      c.metodo === "POST" ? { status: 409, body: { error: "duplicado" } } : undefined,
    );
    expect(await garantirPerfil("k", { ...ORG, perfilGravado: null })).toBe(PROFILE);
  });
});

describe("Connection page URL", () => {
  const base = {
    profileId: PROFILE,
    redirectUrl: "https://crm.exemplo.com/auth/partner-return/estado",
    coexistencia: true,
    marca: "Marca Exemplo",
    cor: "#206ce8",
    idioma: "es-PY",
  };

  it("Requests the hosted Spanish page with coexistence screen", async () => {
    reply(() => ({
      status: 200,
      body: { authUrl: "https://zernio.test/connect/whatsapp/embedded-signup?x=1", state: "s" },
    }));
    expect(await urlDaPaginaDeConexao("k", base)).toBe(
      "https://zernio.test/connect/whatsapp/embedded-signup?x=1",
    );
    const q = new URLSearchParams(call(0).caminho.split("?")[1]);
    expect(call(0).caminho.startsWith("connect/whatsapp?")).toBe(true);
    expect(Object.fromEntries(q)).toEqual({
      profileId: PROFILE,
      redirect_url: base.redirectUrl,
      onboarding: "business_app",
      signup: "hosted",
      brandName: "Marca Exemplo",
      language: "es",
      primaryColor: "#206ce8",
    });
  });

  it("A cloud-only number requests `api`; invalid color is omitted", async () => {
    reply(() => ({ status: 200, body: { authUrl: "https://zernio.test/x" } }));
    await urlDaPaginaDeConexao("k", { ...base, coexistencia: false, cor: "azul", idioma: "pt-BR" });
    const q = new URLSearchParams(call(0).caminho.split("?")[1]);
    expect(q.get("onboarding")).toBe("api");
    expect(q.get("language")).toBe("pt-BR");
    expect(q.has("primaryColor")).toBe(false);
  });

  it("Accepts http only on the local machine for visual-proof doubles", async () => {
    reply(() => ({ status: 200, body: { authUrl: "http://127.0.0.1:3996/cadastro" } }));
    expect(await urlDaPaginaDeConexao("k", base)).toBe("http://127.0.0.1:3996/cadastro");
  });

  it("Rejects a non-https address", async () => {
    reply(() => ({ status: 200, body: { authUrl: "http://zernio.test/x" } }));
    await expect(urlDaPaginaDeConexao("k", base)).rejects.toThrow("inseguro");
  });
});

describe("Profile WhatsApp account", () => {
  it("Returns the profile's active WhatsApp account or null if absent", async () => {
    reply(() => ({
      status: 200,
      body: {
        accounts: [
          { _id: "c".repeat(24), platform: "instagram", isActive: true, profileId: PROFILE },
          {
            _id: ACCOUNT,
            platform: "whatsapp",
            username: "+1 310 555 1234",
            isActive: true,
            profileId: { _id: PROFILE },
          },
        ],
      },
    }));
    expect(await whatsappDoPerfil("k", PROFILE)).toEqual({
      accountId: ACCOUNT,
      telefone: "+13105551234",
      nome: null,
    });
    responses = [];
    reply(() => ({ status: 200, body: { accounts: [] } }));
    expect(await whatsappDoPerfil("k", PROFILE)).toBeNull();
  });
});

describe("Connected account in profile", () => {
  const account = {
    _id: ACCOUNT,
    platform: "whatsapp",
    username: "+55 11 98765 0000",
    displayName: "Store",
    isActive: true,
    profileId: PROFILE,
  };

  it("An active WhatsApp account in the profile returns an E.164 phone", async () => {
    reply(() => ({ status: 200, body: { accounts: [account] } }));
    expect(await contaConectadaNoPerfil("k", PROFILE, ACCOUNT)).toEqual({
      accountId: ACCOUNT,
      telefone: "+5511987650000",
      nome: "Store",
    });
    expect(call(0).caminho).toBe(`accounts?profileId=${PROFILE}`);
  });

  it.each([
    ["de outro perfil", { profileId: "c".repeat(24) }],
    ["de outra rede", { platform: "instagram" }],
    ["inativa", { isActive: false }],
    ["com outro id", { _id: "d".repeat(24) }],
  ])("Account %s is invalid", async (_name, change) => {
    reply(() => ({ status: 200, body: { accounts: [{ ...account, ...change }] } }));
    expect(await contaConectadaNoPerfil("k", PROFILE, ACCOUNT)).toBeNull();
  });
});

describe("Account belongs to profile", () => {
  it("Only accounts listed by the provider in THIS profile are valid, active or not", async () => {
    reply(() => ({
      status: 200,
      body: {
        accounts: [
          { _id: ACCOUNT, platform: "whatsapp", isActive: false, profileId: PROFILE },
          { _id: "d".repeat(24), platform: "whatsapp", isActive: true, profileId: "e".repeat(24) },
        ],
      },
    }));
    expect(await contaEstaNoPerfil("k", PROFILE, ACCOUNT)).toBe(true);
    expect(call(0).caminho).toBe(`accounts?profileId=${PROFILE}`);
    expect(await contaEstaNoPerfil("k", PROFILE, "d".repeat(24))).toBe(false);
  });
});

describe("Ensure webhook", () => {
  const w = {
    url: "https://crm.exemplo.com/api/v1/webhooks/channel/tok",
    segredo: "s3gr3d0",
    segredoNovo: false,
    accountId: ACCOUNT,
    nome: "CRM WhatsApp",
  };

  it("Creates an account-filtered subscription with a secret and number events", async () => {
    reply((c) =>
      c.metodo === "GET"
        ? {
            status: 200,
            body: { webhooks: [{ _id: "w-outro", url: "https://outro/x", isActive: true }] },
          }
        : undefined,
    );
    reply((c) =>
      c.metodo === "POST" ? { status: 200, body: { webhook: { _id: "w-novo" } } } : undefined,
    );
    expect(await garantirWebhook("k", w)).toBe("w-novo");
    expect(calls.find((c) => c.metodo === "POST")?.corpo).toEqual({
      name: "CRM WhatsApp",
      url: w.url,
      secret: "s3gr3d0",
      events: [...EVENTOS_DO_WEBHOOK],
      accountIds: [ACCOUNT],
      isActive: true,
    });
  });

  it("A URL match with a NEW secret removes the old subscription and creates a new one", async () => {
    reply((c) =>
      c.metodo === "GET"
        ? { status: 200, body: { webhooks: [{ _id: "w-velho", url: w.url, isActive: true }] } }
        : undefined,
    );
    reply((c) => (c.metodo === "DELETE" ? { status: 200, body: {} } : undefined));
    reply((c) =>
      c.metodo === "POST" ? { status: 200, body: { webhook: { _id: "w-novo" } } } : undefined,
    );
    expect(await garantirWebhook("k", { ...w, segredoNovo: true })).toBe("w-novo");
    expect(calls.map((c) => c.metodo)).toEqual(["GET", "DELETE", "POST"]);
    expect(call(1).caminho).toBe("webhooks/settings?webhookId=w-velho");
    expect((call(2).corpo as { secret: string }).secret).toBe("s3gr3d0");
  });

  it("A URL match with the same secret updates the filter and reenables without creating another", async () => {
    reply((c) =>
      c.metodo === "GET"
        ? { status: 200, body: { webhooks: [{ _id: "w-velho", url: w.url, isActive: false }] } }
        : undefined,
    );
    reply((c) => (c.metodo === "PUT" ? { status: 200, body: {} } : undefined));
    expect(await garantirWebhook("k", w)).toBe("w-velho");
    expect(calls.filter((c) => c.metodo === "POST")).toHaveLength(0);
    expect(calls.find((c) => c.metodo === "PUT")?.corpo).toEqual({
      webhookId: "w-velho",
      accountIds: [ACCOUNT],
      isActive: true,
    });
  });
});

describe("Delete at the provider", () => {
  it("404 converges", async () => {
    reply(() => ({ status: 404, body: { error: "not found" } }));
    await expect(apagarWebhook("k", "w1")).resolves.toBeUndefined();
    await expect(desconectarConta("k", ACCOUNT)).resolves.toBeUndefined();
    expect(calls.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
      "DELETE webhooks/settings?webhookId=w1",
      `DELETE accounts/${ACCOUNT}`,
    ]);
  });

  it("Other failures throw so removal can be retried", async () => {
    reply(() => ({ status: 500, body: {} }));
    await expect(desconectarConta("k", ACCOUNT)).rejects.toThrow();
  });
});

describe("Return reason", () => {
  it("Translates return codes and uses generic wording for unknown values", () => {
    expect(motivoDaVolta("connection_cancelled")).toContain("canceled");
    expect(motivoDaVolta("payment_required")).toContain("This installation's provider account needs a payment method.");
    expect(motivoDaVolta("one_whatsapp_per_profile")).toContain("já tem um número");
    expect(motivoDaVolta("xyz")).toBe(motivoDaVolta(null));
  });
});
