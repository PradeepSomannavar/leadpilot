import { describe, expect, it, vi } from "vitest";

import { organizationCapabilities, enabledCapabilities } from "./capabilities";

describe("capacidadesLigadas — só the booleano true liga", () => {
  it("proposals.enabled === true liga propostas, with the módulo of the instalaçãthe enabled", () => {
    expect(enabledCapabilities({ proposals: { enabled: true } }, ["propostas"])).toEqual(["propostas"]);
  });
  it("false, ausente, string and lixo: disabled, without lançar", () => {
    for (const s of [
      { proposals: { enabled: false } },
      { proposals: {} },
      {},
      null,
      undefined,
      "x",
      [],
      { proposals: { enabled: "true" } },
      { proposals: "ligado" },
    ]) {
      expect(enabledCapabilities(s, ["propostas"]), JSON.stringify(s)).toEqual([]);
    }
  });
  it("the capacidade of the produto liga só with settings.catalogo.capacidade === true, without módulo", () => {
    expect(enabledCapabilities({ catalogo: { capacidade: true } }, [])).toEqual(["capacidade_do_produto"]);
    for (const s of [{ catalogo: { capacidade: false } }, { catalogo: { capacidade: "true" } }, { catalogo: true }, {}, null]) {
      expect(enabledCapabilities(s, []), JSON.stringify(s)).toEqual([]);
    }
  });

  it("módulo of the instalaçãthe disabled: the company ligada nãthe conta", () => {
    expect(enabledCapabilities({ proposals: { enabled: true } }, [])).toEqual([]);
    expect(enabledCapabilities({ proposals: { enabled: true } }, ["banco_externo"])).toEqual([]);
  });
});

describe("capacidadesLigadas — apresentaçãthe of the catálogo", () => {
  it("settings.catalogo.apresentacao === true liga, without depender of módulo of the instalaçãthe", () => {
    expect(enabledCapabilities({ catalogo: { apresentacao: true } }, [])).toEqual(["apresentacao_do_catalogo"]);
  });
  it("nasce desligada: ausente, false, string and lixo nãthe ligam", () => {
    for (const s of [
      {},
      null,
      { catalogo: {} },
      { catalogo: { apresentacao: false } },
      { catalogo: { apresentacao: "true" } },
      { catalogo: "ligado" },
    ]) {
      expect(enabledCapabilities(s, []), JSON.stringify(s)).toEqual([]);
    }
  });
});

function dbThatReturns(
  result: { data: unknown; error: unknown } | Error,
  keys: Array<{ chave: string; valor: string }> = [{ chave: "MODULO_PROPOSTAS", valor: "ligado" }],
  /** `true` = esta organização salvou o tronco SIP (telefonia em uso). */
  root = false,
) {
  const maybeSingle = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const eq = vi.fn(() => ({ maybeSingle }));
  const inFn = vi.fn(async () => ({ data: keys, error: null }));
  const select = vi.fn(() => ({ eq, in: inFn }));
  const from = vi.fn((table: string) => {
    if (table === "voip_trunk_settings") {
      // O sinal lê `.eq(...).limit(1)` e espera uma LISTA (lib/telephony/in-usage.ts).
      const eqOfRoot = vi.fn(() => ({
        limit: vi.fn(async () => ({ data: root ? [{ organization_id: "org-1" }] : [], error: null })),
      }));
      return { select: vi.fn(() => ({ eq: eqOfRoot })) };
    }
    return { select };
  });
  return { db: { from } as never, from, select, eq };
}

describe("capacidadesDaOrganizacao — failure fechada", () => {
  it("lê the row of the própria organizaçãthe", async () => {
    const { db, from, eq } = dbThatReturns({ data: { settings: { proposals: { enabled: true } } }, error: null });
    expect(await organizationCapabilities(db, "org-1")).toEqual(["propostas"]);
    expect(from).toHaveBeenCalledWith("organizations");
    expect(from).toHaveBeenCalledWith("platform_config");
    expect(eq).toHaveBeenCalledWith("id", "org-1");
  });
  it("⭐ company ligada, instalaçãthe without the row MODULO_PROPOSTAS: none", async () => {
    const { db } = dbThatReturns({ data: { settings: { proposals: { enabled: true } } }, error: null }, []);
    expect(await organizationCapabilities(db, "org-1")).toEqual([]);
  });
  it("company ligada, instalaçãthe with MODULO_PROPOSTAS = disabled: none", async () => {
    const { db } = dbThatReturns({ data: { settings: { proposals: { enabled: true } } }, error: null }, [
      { chave: "MODULO_PROPOSTAS", valor: "desligado" },
    ]);
    expect(await organizationCapabilities(db, "org-1")).toEqual([]);
  });
  it("error of the database = none capacidade", async () => {
    const { db } = dbThatReturns({ data: null, error: { message: "boom" } });
    expect(await organizationCapabilities(db, "org-1")).toEqual([]);
  });
  it("exceçãthe = none capacidade, without relançar", async () => {
    const { db } = dbThatReturns(new Error("rede"));
    await expect(organizationCapabilities(db, "org-1")).resolves.toEqual([]);
  });
  it("organizaçãthe inexistente = none", async () => {
    const { db } = dbThatReturns({ data: null, error: null });
    expect(await organizationCapabilities(db, "org-1")).toEqual([]);
  });
});

describe("capacidadesLigadas — telefonia by the sinal of the organizaçãthe (#1290)", () => {
  it("without tronco salvo: the capacidade nãthe existe, same with the propostas ligadas", () => {
    expect(enabledCapabilities({ proposals: { enabled: true } }, ["propostas"])).toEqual([
      "propostas",
    ]);
  });

  it("with tronco salvo: enters in the MESMA lista that the menu lê, without consultar módulo", () => {
    expect(enabledCapabilities({}, [], true)).toEqual(["telefonia"]);
    expect(enabledCapabilities({ proposals: { enabled: true } }, ["propostas"], true)).toEqual([
      "propostas",
      "telefonia",
    ]);
  });

  it("tronco nãthe depende of the módulo of propostas estar enabled", () => {
    expect(enabledCapabilities({ proposals: { enabled: true } }, [], true)).toEqual(["telefonia"]);
  });
});

describe("capacidadesDaOrganizacao — the tronco enters by the mesma reading (#1290)", () => {
  it("organizaçãthe with tronco salvo: telefonia aparece", async () => {
    const { db, from } = dbThatReturns({ data: { settings: {} }, error: null }, [], true);
    expect(await organizationCapabilities(db, "org-1")).toEqual(["telefonia"]);
    expect(from).toHaveBeenCalledWith("voip_trunk_settings");
  });

  it("without tronco: none capacidade (the case that abriu the issue)", async () => {
    const { db } = dbThatReturns({ data: { settings: {} }, error: null }, [], false);
    expect(await organizationCapabilities(db, "org-1")).toEqual([]);
  });

  it("error of the database in the row of the organizaçãthe: none, and the reading of the tronco nãthe relançthe", async () => {
    const { db } = dbThatReturns({ data: null, error: { message: "boom" } }, [], true);
    await expect(organizationCapabilities(db, "org-1")).resolves.toEqual([]);
  });
});
