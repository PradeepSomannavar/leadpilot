import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Limites from "@/lib/billing/limits";

import type * as ConexaoPelaInstalacao from "./zernio/connection-through-installation";

const h = vi.hoisted(() => ({
  chave: vi.fn(),
  find: vi.fn(),
  save: vi.fn(),
  segredoAtual: vi.fn(),
  registrar: vi.fn(),
  garantirPerfil: vi.fn(),
  whatsappDoPerfil: vi.fn(),
  urlDaPagina: vi.fn(),
  contaNoPerfil: vi.fn(),
  limite: vi.fn(),
  marca: vi.fn(),
}));

vi.mock("./zernio/credentials", () => ({ installationKey: h.chave }));
vi.mock("./connect", () => ({
  PARTNER_CHANNEL_LABEL: "Parceiro",
  findPartnerSession: h.find,
  savePartnerSession: h.save,
  currentWebhookSecret: h.segredoAtual,
  registerWithInstallationWebhook: h.registrar,
}));
vi.mock("@/lib/branding/exit", () => ({ outputBranding: h.marca }));
vi.mock("./zernio/connection-through-installation", async (original) => ({
  ...(await original<typeof ConexaoPelaInstalacao>()),
  ensureProfile: h.garantirPerfil,
  profileWhatsApp: h.whatsappDoPerfil,
  connectionPageUrl: h.urlDaPagina,
  connectedAccountInProfile: h.contaNoPerfil,
}));
vi.mock("@/lib/billing/limits", async (original) => ({
  ...(await original<typeof Limites>()),
  readPlanLimit: h.limite,
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_db: unknown, v: string) => `cifrado:${v}`,
}));

import {
  OneClickConnectionError,
  completeOneClickConnection,
  startOneClickConnection,
  type ConnectionContext,
} from "./one-click-connection";
import { issueCallbackState, verifyCallbackState } from "./return-state";

const ORG = "11111111-1111-4111-8111-111111111111";
const PROFILE = "a".repeat(24);
const ACCOUNT = "b".repeat(24);
const SECRET = "segredo-interno-de-teste-123";
const NOW = new Date("2026-10-20T20:00:00Z");
const ctx: ConnectionContext = {
  organizationId: ORG,
  organizationNome: "Loja da Ana",
  userId: "22222222-2222-4222-8222-222222222222",
  idioma: "en",
  segredo: SECRET,
  agora: NOW,
  publicBase: "https://crm.exemplo.com",
};
const options = { coexistencia: true, marca: "Marca Exemplo", cor: "#206ce8" };

let inUsage = 0;
let queriesOfSlot = 0;
const admin = {
  from: () => {
    queriesOfSlot++;
    const q = {
      select: () => q,
      eq: () => q,
      is: () => q,
      neq: () => Promise.resolve({ count: inUsage, error: null }),
    };
    return q;
  },
} as never;

const sessionOfInstallation = {
  id: "sessao-1",
  accountId: ACCOUNT,
  phoneNumber: "+5511987650000",
  displayName: "Store",
  status: "WORKING",
  webhookPathToken: "token-que-ja-entrega",
  hasApiKey: false,
  archivedAt: null,
  pelaInstalacao: true,
  profileId: PROFILE,
  webhookId: "w-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  inUsage = 0;
  queriesOfSlot = 0;
  h.chave.mockResolvedValue("chave-da-instalacao");
  h.find.mockResolvedValue(null);
  h.save.mockResolvedValue({ error: null, id: "sessao-nova" });
  h.segredoAtual.mockResolvedValue(null);
  h.registrar.mockResolvedValue("w-novo");
  h.garantirPerfil.mockResolvedValue(PROFILE);
  h.whatsappDoPerfil.mockResolvedValue(null);
  h.urlDaPagina.mockResolvedValue("https://provedor.test/cadastro");
  h.contaNoPerfil.mockResolvedValue({
    accountId: ACCOUNT,
    telefone: "+5511987650000",
    nome: "Loja da Ana",
  });
  h.limite.mockResolvedValue(null);
  h.marca.mockResolvedValue({ nome: "Marca Exemplo", origens: { nome: "banco", cor: "banco" } });
});

async function rejection(p: Promise<unknown>): Promise<OneClickConnectionError> {
  const errorLocal = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(errorLocal).toBeInstanceOf(OneClickConnectionError);
  return errorLocal as OneClickConnectionError;
}

describe("Start", () => {
  it("Without the installation key, one-click connection is unavailable", async () => {
    h.chave.mockResolvedValue(null);
    expect((await rejection(startOneClickConnection(admin, ctx, options))).status).toBe(404);
    expect(h.garantirPerfil).not.toHaveBeenCalled();
  });

  it("An active own-key connection is not overwritten", async () => {
    h.find.mockResolvedValue({ ...sessionOfInstallation, pelaInstalacao: false, hasApiKey: true });
    expect((await rejection(startOneClickConnection(admin, ctx, options))).code).toBe("state_conflict");
    expect(h.garantirPerfil).not.toHaveBeenCalled();
  });

  it("A plan without capacity rejects BEFORE any provider call", async () => {
    h.limite.mockResolvedValue(1);
    inUsage = 1;
    const errorLocal2 = await rejection(startOneClickConnection(admin, ctx, options));
    expect(errorLocal2.code).toBe("plan_limit_reached");
    expect(errorLocal2.message).toMatch(/1 connected number/);
    expect(h.garantirPerfil).not.toHaveBeenCalled();
    expect(h.urlDaPagina).not.toHaveBeenCalled();
  });

  it("Reconnection consumes no slot and reuses the saved profile", async () => {
    h.limite.mockResolvedValue(1);
    inUsage = 1;
    h.find.mockResolvedValue(sessionOfInstallation);
    await startOneClickConnection(admin, ctx, options);
    expect(queriesOfSlot).toBe(0);
    expect(h.garantirPerfil).toHaveBeenCalledWith("chave-da-instalacao", {
      id: ORG,
      nome: "Loja da Ana",
      marca: "Marca Exemplo",
      perfilGravado: PROFILE,
    });
    expect(h.marca).toHaveBeenCalledWith(null);
  });

  it("Without white-label branding, the profile has no prefix", async () => {
    h.marca.mockResolvedValue({ nome: "Produto", origens: { nome: "padrao", cor: "padrao" } });
    await startOneClickConnection(admin, ctx, options);
    expect(h.garantirPerfil.mock.calls[0]?.[1]).toMatchObject({ marca: null });
  });

  it("A profile without a number returns the page with a signed return for THIS organization and profile", async () => {
    const start = await startOneClickConnection(admin, ctx, options);
    expect(start).toEqual({ tipo: "pagina", url: "https://provedor.test/cadastro" });
    const request = h.urlDaPagina.mock.calls[0]?.[1] as {
      redirectUrl: string;
      coexistencia: boolean;
      idioma: string;
    };
    expect(request.coexistencia).toBe(true);
    expect(request.idioma).toBe("en");
    const prefix = "https://crm.exemplo.com/auth/partner-return/";
    expect(request.redirectUrl.startsWith(prefix)).toBe(true);
    const state = verifyCallbackState(request.redirectUrl.slice(prefix.length), {
      segredo: SECRET,
      agora: NOW,
    });
    expect(state).toMatchObject({ organizationId: ORG, profileId: PROFILE });
    expect(h.save).not.toHaveBeenCalled();
  });

  it("A profile already holding the number completes without Meta", async () => {
    h.whatsappDoPerfil.mockResolvedValue({
      accountId: ACCOUNT,
      telefone: "+5511987650000",
      nome: "Loja da Ana",
    });
    const startLocal = await startOneClickConnection(admin, ctx, options);
    expect(startLocal).toMatchObject({
      tipo: "concluida",
      channelSessionId: "sessao-nova",
      webhookRegistrado: true,
    });
    expect(h.urlDaPagina).not.toHaveBeenCalled();
    expect(h.save.mock.calls[0]?.[1]).toMatchObject({
      organizationId: ORG,
      existingId: null,
      accountId: ACCOUNT,
      credencial: { tipo: "instalacao", profileId: PROFILE },
      phoneNumber: "+5511987650000",
      displayName: "Loja da Ana",
    });
  });
});

describe("Complete", () => {
  const stateValid = () =>
    issueCallbackState(
      { organizationId: ORG, userId: ctx.userId, profileId: PROFILE },
      { segredo: SECRET, agora: NOW },
    );

  it.each([
    [
      "de outra organização",
      () =>
        issueCallbackState(
          {
            organizationId: "33333333-3333-4333-8333-333333333333",
            userId: ctx.userId,
            profileId: PROFILE,
          },
          { segredo: SECRET, agora: NOW },
        ),
    ],
    [
      "vencido",
      () =>
        issueCallbackState(
          { organizationId: ORG, userId: ctx.userId, profileId: PROFILE },
          { segredo: SECRET, agora: new Date(NOW.getTime() - 31 * 60 * 1000) },
        ),
    ],
    ["forjado", () => "x".repeat(30) + "." + "0".repeat(64)],
  ])("State %s completes nothing", async (_name, generate) => {
    const errorLocal3 = await rejection(
      completeOneClickConnection(admin, ctx, { estado: generate(), accountId: ACCOUNT, profileId: PROFILE }),
    );
    expect(errorLocal3.status).toBe(400);
    expect(h.contaNoPerfil).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });

  it("A URL profile differing from the signed profile does not complete", async () => {
    const errorLocal4 = await rejection(
      completeOneClickConnection(admin, ctx, {
        estado: stateValid(),
        accountId: ACCOUNT,
        profileId: "c".repeat(24),
      }),
    );
    expect(errorLocal4.status).toBe(400);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("Meta rejection becomes the reason without saving", async () => {
    const errorLocal5 = await rejection(
      completeOneClickConnection(admin, ctx, { estado: stateValid(), erro: "payment_required" }),
    );
    expect(errorLocal5.message).toMatch(/This installation's provider account needs a payment method\./);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("An account not confirmed by the provider in the profile is not saved", async () => {
    h.contaNoPerfil.mockResolvedValue(null);
    await rejection(
      completeOneClickConnection(admin, ctx, {
        estado: stateValid(),
        accountId: ACCOUNT,
        profileId: PROFILE,
      }),
    );
    expect(h.contaNoPerfil).toHaveBeenCalledWith("chave-da-instalacao", PROFILE, ACCOUNT);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("A new connection joins the SINGLE installation webhook without its own subscription", async () => {
    const c = await completeOneClickConnection(admin, ctx, {
      estado: stateValid(),
      accountId: ACCOUNT,
      profileId: PROFILE,
    });
    expect(c).toEqual({
      channelSessionId: "sessao-nova",
      phoneNumber: "+5511987650000",
      displayName: "Loja da Ana",
      webhookRegistrado: true,
    });
    expect(h.registrar.mock.calls[0]?.[1]).toEqual({
      organizationId: ORG,
      sessionId: "sessao-nova",
      apiKey: "chave-da-instalacao",
      publicBase: "https://crm.exemplo.com",
      nome: "Marca Exemplo · one click",
      legado: null,
    });
  });

  it("Reconnection reuses token and secret and removes a nonshared subscription", async () => {
    h.find.mockResolvedValue(sessionOfInstallation);
    h.segredoAtual.mockResolvedValue("segredo-que-ja-assina");
    h.save.mockResolvedValue({ error: null, id: "sessao-1" });
    await completeOneClickConnection(admin, ctx, {
      estado: stateValid(),
      accountId: ACCOUNT,
      profileId: PROFILE,
    });
    expect(h.save.mock.calls[0]?.[1]).toMatchObject({
      existingId: "sessao-1",
      webhookPathToken: "token-que-ja-entrega",
      webhookSecretEncrypted: "cifrado:segredo-que-ja-assina",
      displayName: "Store",
    });
    expect(h.registrar.mock.calls[0]?.[1]).toMatchObject({ sessionId: "sessao-1", legado: "w-1" });
  });

  it("Provider webhook rejection leaves the connection saved but reports that it cannot receive", async () => {
    h.registrar.mockResolvedValue(null);
    const c = await completeOneClickConnection(admin, ctx, {
      estado: stateValid(),
      accountId: ACCOUNT,
      profileId: PROFILE,
    });
    expect(c.webhookRegistrado).toBe(false);
  });

  it("A database-rejected plan limit propagates unchanged for route translation", async () => {
    h.save.mockResolvedValue({ error: "limite_do_plano:canais:1", id: null });
    await expect(
      completeOneClickConnection(admin, ctx, {
        estado: stateValid(),
        accountId: ACCOUNT,
        profileId: PROFILE,
      }),
    ).rejects.toThrow("limite_do_plano:canais:1");
    expect(h.registrar).not.toHaveBeenCalled();
  });
});
