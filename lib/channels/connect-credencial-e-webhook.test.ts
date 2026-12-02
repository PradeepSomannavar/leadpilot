import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  garantirWebhook: vi.fn(),
  apagarWebhook: vi.fn(),
  desconectarConta: vi.fn(),
  contaEstaNoPerfil: vi.fn(),
  chave: vi.fn(),
  sincronizar: vi.fn(),
  idCompartilhado: vi.fn(),
}));
vi.mock("./zernio/webhook-da-instalacao", () => ({
  CAMINHO_DA_ENTRADA_DA_INSTALACAO: "/api/v1/webhooks/canal-da-instalacao",
  sincronizarWebhookDaInstalacao: h.sincronizar,
  idDoWebhookDaInstalacao: h.idCompartilhado,
}));
vi.mock("./zernio/conexao-pela-instalacao", () => ({
  garantirWebhook: h.garantirWebhook,
  apagarWebhook: h.apagarWebhook,
  desconectarConta: h.desconectarConta,
  contaEstaNoPerfil: h.contaEstaNoPerfil,
}));
vi.mock("./zernio/credentials", () => ({
  chaveDaInstalacao: h.chave,
  zernioBaseUrl: () => "https://p.test",
}));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: async () => "chave-propria" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import {
  desfazerNoProvedor,
  registrarNoWebhookDaInstalacao,
  registrarWebhookDoNumero,
  savePartnerSession,
} from "./connect";

const ORG = "org-1";

interface Writing {
  tabela: string;
  op: string;
  valor?: Record<string, unknown>;
  filtros: Record<string, unknown>;
}

function dbFake(row: Record<string, unknown> | null = null, errorInUpdate: string | null = null) {
  const writes: Writing[] = [];
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let op = "select";
      let value: Record<string, unknown> | undefined;
      const q = {
        select: () => q,
        update: (v: Record<string, unknown>) => ((op = "update"), (value = v), q),
        delete: () => ((op = "delete"), q),
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        neq: (k: string, v: unknown) => ((filters[`!${k}`] = v), q),
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (r: unknown) => void) => {
          writes.push({ tabela: table, op, valor: value, filtros: { ...filters } });
          resolve({
            data: null,
            error: op === "update" && errorInUpdate ? { message: errorInUpdate } : null,
          });
        },
      };
      return q;
    },
  };
  return { db: db as never, escritas: writes };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.apagarWebhook.mockResolvedValue(undefined);
  h.idCompartilhado.mockResolvedValue("w-instalacao");
  h.sincronizar.mockResolvedValue("w-instalacao");
  h.contaEstaNoPerfil.mockResolvedValue(true);
});

describe("savePartnerSession through the installation", () => {
  it("Null own key, enabled pointer, saved profile and organization-filtered update", async () => {
    const { db, escritas: writesLocal } = dbFake();
    const r = await savePartnerSession(db, {
      organizationId: ORG,
      existingId: "sessao-1",
      accountId: "conta-1",
      credencial: { tipo: "instalacao", profileId: "perfil-1" },
      webhookPathToken: "tok",
      webhookSecretEncrypted: "seg",
      phoneNumber: "+5511987650000",
      displayName: "Store",
    });
    expect(r).toEqual({ error: null, id: "sessao-1" });
    const update = writesLocal.find((e) => e.tabela === "channel_sessions" && e.op === "update");
    expect(update?.valor).toMatchObject({
      zernio_token_encrypted: null,
      zernio_credencial_da_instalacao: true,
      zernio_profile_id: "perfil-1",
      zernio_webhook_id: null,
      archived_at: null,
    });
    expect(update?.filtros).toEqual({ id: "sessao-1", organization_id: ORG });
  });

  it("Own key: saves the key and disables the pointer", async () => {
    const { db, escritas: writesLocal2 } = dbFake();
    await savePartnerSession(db, {
      organizationId: ORG,
      existingId: "sessao-1",
      accountId: "conta-1",
      credencial: { tipo: "propria", apiKeyEncrypted: "chave-cifrada" },
      webhookPathToken: "tok",
      webhookSecretEncrypted: "seg",
      phoneNumber: null,
      displayName: "Store",
    });
    expect(writesLocal2.find((e) => e.op === "update")?.valor).toMatchObject({
      zernio_token_encrypted: "chave-cifrada",
      zernio_credencial_da_instalacao: false,
      zernio_profile_id: null,
    });
  });
});

describe("Register number webhook", () => {
  const entry = {
    organizationId: ORG,
    sessionId: "sessao-1",
    apiKey: "k",
    accountId: "b".repeat(24),
    url: "https://crm/api/v1/webhooks/channel/tok",
    segredo: "s",
    segredoNovo: false,
  };

  it("Saves the subscription ID in this organization's session", async () => {
    h.garantirWebhook.mockResolvedValue("w-1");
    const { db, escritas: writesLocal3 } = dbFake();
    expect(await registrarWebhookDoNumero(db, entry)).toBe("w-1");
    expect(h.garantirWebhook).toHaveBeenCalledWith("k", {
      url: entry.url,
      segredo: "s",
      segredoNovo: false,
      accountId: entry.accountId,
      nome: `CRM WhatsApp ${"b".repeat(8)}`,
    });
    expect(writesLocal3).toEqual([
      {
        tabela: "channel_sessions",
        op: "update",
        valor: { zernio_webhook_id: "w-1" },
        filtros: { organization_id: ORG, id: "sessao-1" },
      },
    ]);
  });

  it("Provider rejection returns null without throwing — the connection is already saved", async () => {
    h.garantirWebhook.mockRejectedValue(new Error("403"));
    const { db, escritas: writesLocal4 } = dbFake();
    expect(await registrarWebhookDoNumero(db, entry)).toBeNull();
    expect(writesLocal4).toHaveLength(0);
  });
});

describe("Undo at the provider", () => {
  const base = {
    zernio_account_id: "conta-1",
    zernio_token_encrypted: null,
    zernio_credencial_da_instalacao: false,
    zernio_webhook_id: null,
    zernio_profile_id: null,
  };

  it("One click removes the profile from the installation webhook WITHOUT deleting it, then disconnects the number", async () => {
    h.chave.mockResolvedValue("chave-da-instalacao");
    const { db } = dbFake({
      ...base,
      zernio_credencial_da_instalacao: true,
      zernio_webhook_id: "w-instalacao",
      zernio_profile_id: "perfil-1",
    });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("desfeito");
    expect(h.contaEstaNoPerfil).toHaveBeenCalledWith("chave-da-instalacao", "perfil-1", "conta-1");
    expect(h.apagarWebhook).not.toHaveBeenCalled();
    expect(h.desconectarConta).toHaveBeenCalledWith("chave-da-instalacao", "conta-1");
    expect(h.sincronizar).toHaveBeenCalledWith(db, "chave-da-instalacao", {
      nome: "",
      excluirSessao: "sessao-1",
    });
  });

  it("One click with a nonshared subscription removes it and recalculates the filter", async () => {
    h.chave.mockResolvedValue("chave-da-instalacao");
    const { db } = dbFake({
      ...base,
      zernio_credencial_da_instalacao: true,
      zernio_webhook_id: "w-do-numero",
      zernio_profile_id: "perfil-1",
    });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("desfeito");
    expect(h.apagarWebhook).toHaveBeenCalledWith("chave-da-instalacao", "w-do-numero");
    expect(h.apagarWebhook).not.toHaveBeenCalledWith("chave-da-instalacao", "w-instalacao");
    expect(h.sincronizar).toHaveBeenCalledTimes(1);
  });

  it("One click with an account NOT listed in the organization profile disconnects or deletes nothing", async () => {
    h.chave.mockResolvedValue("chave-da-instalacao");
    h.contaEstaNoPerfil.mockResolvedValue(false);
    const { db } = dbFake({
      ...base,
      zernio_account_id: "conta-de-outro",
      zernio_credencial_da_instalacao: true,
      zernio_webhook_id: "w-de-outro",
      zernio_profile_id: "perfil-1",
    });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("desfeito");
    expect(h.contaEstaNoPerfil).toHaveBeenCalledWith("chave-da-instalacao", "perfil-1", "conta-de-outro");
    expect(h.desconectarConta).not.toHaveBeenCalled();
    expect(h.apagarWebhook).not.toHaveBeenCalled();
    expect(h.sincronizar).toHaveBeenCalledTimes(1);
  });

  it("One click without a stored profile cannot prove account ownership and disconnects nothing", async () => {
    h.chave.mockResolvedValue("chave-da-instalacao");
    const { db } = dbFake({ ...base, zernio_credencial_da_instalacao: true });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("desfeito");
    expect(h.contaEstaNoPerfil).not.toHaveBeenCalled();
    expect(h.desconectarConta).not.toHaveBeenCalled();
  });

  it("Own key with a route webhook deletes only the webhook, retaining the number in the organization account", async () => {
    const { db } = dbFake({
      ...base,
      zernio_token_encrypted: "cifrada",
      zernio_webhook_id: "w-2",
    });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("desfeito");
    expect(h.apagarWebhook).toHaveBeenCalledWith("chave-propria", "w-2");
    expect(h.desconectarConta).not.toHaveBeenCalled();
    expect(h.sincronizar).not.toHaveBeenCalled();
  });

  it("Manually pasted webhook requires no rollback or provider call", async () => {
    const { db } = dbFake({ ...base, zernio_token_encrypted: "cifrada" });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("nada_a_desfazer");
    expect(h.apagarWebhook).not.toHaveBeenCalled();
    expect(h.desconectarConta).not.toHaveBeenCalled();
  });

  it("One click without the installation key reports inability without throwing", async () => {
    h.chave.mockResolvedValue(null);
    const { db } = dbFake({
      ...base,
      zernio_credencial_da_instalacao: true,
      zernio_webhook_id: "w-1",
    });
    expect(await desfazerNoProvedor(db, ORG, "sessao-1")).toBe("sem_credencial");
    expect(h.apagarWebhook).not.toHaveBeenCalled();
  });
});

describe("Register with the installation webhook", () => {
  const entryLocal = {
    organizationId: ORG,
    sessionId: "sessao-1",
    apiKey: "chave-da-instalacao",
    publicBase: "https://crm.exemplo.com",
    nome: "Marca Exemplo · um clique",
    legado: null,
  };

  it("Joins the installation webhook through its SINGLE route and saves the shared ID in the organization session", async () => {
    const { db, escritas: writesLocal5 } = dbFake();
    expect(await registrarNoWebhookDaInstalacao(db, entryLocal)).toBe("w-instalacao");
    expect(h.sincronizar).toHaveBeenCalledWith(db, "chave-da-instalacao", {
      url: "https://crm.exemplo.com/api/v1/webhooks/canal-da-instalacao",
      nome: "Marca Exemplo · um clique",
    });
    expect(h.garantirWebhook).not.toHaveBeenCalled();
    expect(writesLocal5).toEqual([
      {
        tabela: "channel_sessions",
        op: "update",
        valor: { zernio_webhook_id: "w-instalacao" },
        filtros: { organization_id: ORG, id: "sessao-1" },
      },
    ]);
  });

  it("A session holding another subscription deletes that subscription", async () => {
    const { db } = dbFake();
    await registrarNoWebhookDaInstalacao(db, { ...entryLocal, legado: "w-do-numero" });
    expect(h.apagarWebhook).toHaveBeenCalledWith("chave-da-instalacao", "w-do-numero");
  });

  it("Provider rejection returns null without throwing — the connection is already saved", async () => {
    h.sincronizar.mockRejectedValue(new Error("502"));
    const { db, escritas: writesLocal6 } = dbFake();
    expect(await registrarNoWebhookDaInstalacao(db, entryLocal)).toBeNull();
    expect(writesLocal6).toHaveLength(0);
  });
});
