import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  config: new Map<string, string>(),
  gravarSeAusente: vi.fn(),
  gravarPelaTela: vi.fn(),
}));

vi.mock("./credentials", () => ({ zernioBaseUrl: () => "https://zernio.test" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: async (key: string) => ({
    valor: h.config.get(key) ?? null,
    fonte: h.config.has(key) ? "banco" : "ausente",
  }),
  gravarSeAusente: h.gravarSeAusente,
  gravarPelaTela: h.gravarPelaTela,
}));

import {
  CHAVE_DO_ID,
  CHAVE_DO_SEGREDO,
  MAXIMO_DE_PERFIS_NO_FILTRO,
  perfisDaInstalacao,
  sincronizarWebhookDaInstalacao,
} from "./webhook-da-instalacao";

interface Call {
  metodo: string;
  caminho: string;
  corpo: Record<string, unknown> | undefined;
}
let calls: Call[] = [];
let subscriptions: { _id: string; url: string; isActive: boolean }[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  subscriptions = [];
  h.config.clear();
  h.gravarSeAusente.mockImplementation(async (keyLocal: string, value: string) => {
    if (!h.config.has(keyLocal)) h.config.set(keyLocal, value);
    return h.config.get(keyLocal);
  });
  h.gravarPelaTela.mockImplementation(async (keyLocal2: string, valueLocal: string) => {
    h.config.set(keyLocal2, valueLocal);
    return { ok: true };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const c: Call = {
        metodo: init.method ?? "GET",
        caminho: url.replace("https://zernio.test/v1/", ""),
        corpo: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : undefined,
      };
      calls.push(c);
      if (c.metodo === "GET") return Response.json({ webhooks: subscriptions });
      if (c.metodo === "POST") {
        const newLocal = {
          _id: `w-${subscriptions.length + 1}`,
          url: String(c.corpo?.url),
          isActive: true,
        };
        subscriptions.push(newLocal);
        return Response.json({ success: true, webhook: { _id: newLocal._id } });
      }
      if (c.metodo === "PUT") return Response.json({ success: true });
      if (c.metodo === "DELETE") {
        subscriptions = subscriptions.filter((w) => !c.caminho.includes(w._id));
        return new Response(null, { status: 200 });
      }
      return new Response("{}", { status: 500 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function database(...readings: string[][]) {
  const filters: Array<Record<string, unknown>> = [];
  let i = 0;
  const admin = {
    from: () => {
      const f: Record<string, unknown> = {};
      filters.push(f);
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((f[k] = v), q),
        is: (k: string, v: unknown) => ((f[`is:${k}`] = v), q),
        not: (k: string, op: string, v: unknown) => ((f[`not:${k}`] = `${op} ${String(v)}`), q),
        neq: (k: string, v: unknown) => ((f[`!${k}`] = v), q),
        then: (resolve: (r: unknown) => void) => {
          const profiles = readings[Math.min(i++, readings.length - 1)] ?? [];
          resolve({
            data: profiles.map((p, n) => ({ id: `s-${n}`, zernio_profile_id: p })),
            error: null,
          });
        },
      };
      return q;
    },
  };
  return { admin: admin as never, filtros: filters };
}

const URL_OF_ENTRY = "https://crm.exemplo.com/api/v1/webhooks/canal-da-instalacao";
const target = { url: URL_OF_ENTRY, nome: "Marca Exemplo · um clique" };
const writes = () => calls.filter((c) => c.metodo !== "GET");

describe("Installation profiles", () => {
  it("Reads only active one-click sessions with profiles, deduplicating and excluding the departing profile", async () => {
    const { admin, filtros: filtersLocal } = database(["p2", "p1", "p2"]);
    expect(await perfisDaInstalacao(admin, "sessao-saindo")).toEqual(["p1", "p2"]);
    expect(filtersLocal[0]).toMatchObject({
      provider: "zernio",
      zernio_credencial_da_instalacao: true,
      "is:archived_at": null,
      "not:zernio_profile_id": "is null",
      "!id": "sessao-saindo",
    });
  });
});

describe("Synchronize installation webhook", () => {
  it("First connection: ONE profile-filtered subscription with a secret generated once", async () => {
    const { admin } = database(["p1"]);
    expect(await sincronizarWebhookDaInstalacao(admin, "k", target)).toBe("w-1");
    const [creation, ...rest] = writes();
    expect(rest).toEqual([]);
    expect(creation).toMatchObject({ metodo: "POST", caminho: "webhooks/settings" });
    expect(creation?.corpo).toMatchObject({
      name: "Marca Exemplo · um clique",
      url: URL_OF_ENTRY,
      profileIds: ["p1"],
      isActive: true,
    });
    expect(creation?.corpo).not.toHaveProperty("accountIds");
    const secretLocal = h.config.get(CHAVE_DO_SEGREDO);
    expect(secretLocal).toMatch(/^[0-9a-f]{64}$/);
    expect(creation?.corpo?.secret).toBe(secretLocal);
    expect(h.config.get(CHAVE_DO_ID)).toBe("w-1");
  });

  it("Next connection: only the SAME subscription filter changes without a new subscription or secret", async () => {
    h.config.set(CHAVE_DO_SEGREDO, "s".repeat(64));
    h.config.set(CHAVE_DO_ID, "w-9");
    subscriptions = [{ _id: "w-9", url: URL_OF_ENTRY, isActive: true }];
    const { admin } = database(["p1", "p2"]);
    expect(await sincronizarWebhookDaInstalacao(admin, "k", target)).toBe("w-9");
    expect(writes()).toEqual([
      {
        metodo: "PUT",
        caminho: "webhooks/settings",
        corpo: { webhookId: "w-9", profileIds: ["p1", "p2"], isActive: true, url: URL_OF_ENTRY },
      },
    ]);
    expect(h.gravarSeAusente).not.toHaveBeenCalled();
  });

  it("Without an active connection, DISABLES the subscription and never sends an empty list meaning ALL profiles", async () => {
    h.config.set(CHAVE_DO_SEGREDO, "s".repeat(64));
    h.config.set(CHAVE_DO_ID, "w-9");
    subscriptions = [{ _id: "w-9", url: URL_OF_ENTRY, isActive: true }];
    const { admin } = database([]);
    expect(
      await sincronizarWebhookDaInstalacao(admin, "k", { nome: "", excluirSessao: "sessao-1" }),
    ).toBeNull();
    expect(writes()).toEqual([
      { metodo: "PUT", caminho: "webhooks/settings", corpo: { webhookId: "w-9", isActive: false } },
    ]);
    expect(
      calls.some((c) => Array.isArray(c.corpo?.profileIds) && c.corpo.profileIds.length === 0),
    ).toBe(false);
  });

  it("Removal without a URL does not create a missing subscription", async () => {
    h.config.set(CHAVE_DO_SEGREDO, "s".repeat(64));
    const { admin } = database(["p1"]);
    expect(
      await sincronizarWebhookDaInstalacao(admin, "k", { nome: "", excluirSessao: "s-0" }),
    ).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("A newly generated secret and old subscription at the same URL replace the old subscription", async () => {
    subscriptions = [{ _id: "w-velha", url: URL_OF_ENTRY, isActive: true }];
    const { admin } = database(["p1"]);
    const id = await sincronizarWebhookDaInstalacao(admin, "k", target);
    expect(writes().map((c) => c.metodo)).toEqual(["DELETE", "POST"]);
    expect(writes()[0]?.caminho).toContain("webhookId=w-velha");
    expect(id).not.toBe("w-velha");
  });

  it("A connection arriving midway repeats the pass with the new database set", async () => {
    h.config.set(CHAVE_DO_SEGREDO, "s".repeat(64));
    h.config.set(CHAVE_DO_ID, "w-9");
    subscriptions = [{ _id: "w-9", url: URL_OF_ENTRY, isActive: true }];
    const { admin } = database(["p1"], ["p1", "p2"], ["p1", "p2"]);
    await sincronizarWebhookDaInstalacao(admin, "k", target);
    expect(writes().map((c) => c.corpo?.profileIds)).toEqual([["p1"], ["p1", "p2"]]);
  });

  it("Above the filter limit, the subscription has NO filter; exactly at the limit, it still filters", async () => {
    h.config.set(CHAVE_DO_SEGREDO, "s".repeat(64));
    h.config.set(CHAVE_DO_ID, "w-9");
    subscriptions = [{ _id: "w-9", url: URL_OF_ENTRY, isActive: true }];
    const profilesLocal = (n: number) =>
      Array.from({ length: n }, (_, i) => `p${String(i).padStart(3, "0")}`);
    expect(MAXIMO_DE_PERFIS_NO_FILTRO).toBe(50);

    await sincronizarWebhookDaInstalacao(database(profilesLocal(50)).admin, "k", target);
    expect(writes()[0]?.corpo?.profileIds).toEqual(profilesLocal(50));

    calls = [];
    expect(await sincronizarWebhookDaInstalacao(database(profilesLocal(51)).admin, "k", target)).toBe("w-9");
    expect(writes()).toEqual([
      {
        metodo: "PUT",
        caminho: "webhooks/settings",
        corpo: { webhookId: "w-9", profileIds: [], isActive: true, url: URL_OF_ENTRY },
      },
    ]);
  });

  it("Without encryption for storing the secret, registers nothing", async () => {
    h.gravarSeAusente.mockResolvedValue(null);
    const { admin } = database(["p1"]);
    await expect(sincronizarWebhookDaInstalacao(admin, "k", target)).rejects.toThrow(/segredo/);
    expect(writes()).toEqual([]);
  });
});
