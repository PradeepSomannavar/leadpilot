// lib/propostas/modelos/catalogo-da-organizacao.test.ts
import { describe, expect, it } from "vitest";

import { listarModelosAtivos, listarModelosDaOrganizacao } from "./catalogo-da-organizacao";

function db(rows: Array<Record<string, unknown>>, settings: unknown = {}) {
  const chain: Record<string, unknown> = {};
  let table = "";
  chain.from = (name: string) => {
    table = name;
    return chain;
  };
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = async () =>
    table === "organizations" ? { data: { settings }, error: null } : { data: null, error: null };
  chain.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve({ data: table === "organizations" ? [] : rows, error: null }).then(resolve);
  return { from: chain.from } as never;
}

describe("listarModelosDaOrganizacao", () => {
  it("without cópia none: the 8 of the plataforma, with the rótulo of the código", async () => {
    const list = await listarModelosDaOrganizacao(db([]), "org-1");
    expect(list).toHaveLength(8);
    expect(list[0]).toMatchObject({ slug: "site_institucional", nome: "Site institucional", origem: "plataforma", oculto: false });
  });

  it("cópia of model of the plataforma aparece how personalizado, in the lugar dele", async () => {
    const list = await listarModelosDaOrganizacao(
      db([{ slug: "catalogo_imobiliario", nome: null, version: 3, sections: [{}, {}] }]),
      "org-1",
    );
    expect(list).toHaveLength(8);
    expect(list.find((m) => m.slug === "catalogo_imobiliario")).toMatchObject({
      origem: "personalizado",
      nome: "Real estate catalog",
      version: 3,
      secoes: 2,
      oculto: false,
    });
  });

  it("model of the company enters after of the of the plataforma, with the name dela", async () => {
    const list = await listarModelosDaOrganizacao(
      db([{ slug: "empresa_locacao", nome: "Locação por temporada", version: 1, sections: [{}] }]),
      "org-1",
    );
    expect(list).toHaveLength(9);
    expect(list[8]).toEqual({ slug: "empresa_locacao", nome: "Locação por temporada", origem: "empresa", secoes: 1, version: 1, oculto: false });
  });

  it("slug in modelos_ocultos marca oculto in the model of the plataforma", async () => {
    const list = await listarModelosDaOrganizacao(
      db([], { proposals: { modelos_ocultos: ["site_institucional"] } }),
      "org-1",
    );
    expect(list.find((m) => m.slug === "site_institucional")).toMatchObject({ oculto: true });
    expect(list.find((m) => m.slug === "ecommerce")).toMatchObject({ oculto: false });
  });

  it("model personalizado também pode ser oculto; the of the company, NEVER", async () => {
    const list = await listarModelosDaOrganizacao(
      db(
        [
          { slug: "ecommerce", nome: null, version: 2, sections: [] },
          { slug: "empresa_locacao", nome: "Locação", version: 1, sections: [] },
        ],
        { proposals: { modelos_ocultos: ["ecommerce", "empresa_locacao"] } },
      ),
      "org-1",
    );
    expect(list.find((m) => m.slug === "ecommerce")).toMatchObject({ origem: "personalizado", oculto: true });
    expect(list.find((m) => m.slug === "empresa_locacao")).toMatchObject({ origem: "empresa", oculto: false });
  });

  it("settings ausente or malformado nãthe lançthe and nãthe oculta ninguém", async () => {
    for (const settings of [undefined, null, "texto", [], { proposals: null }, { proposals: { modelos_ocultos: "não é lista" } }, { proposals: { modelos_ocultos: [42, null] } }]) {
      const list = await listarModelosDaOrganizacao(db([], settings), "org-1");
      expect(list).toHaveLength(8);
      expect(list.every((m) => m.oculto === false)).toBe(true);
    }
  });
});

describe("listarModelosAtivos", () => {
  it("returns the lista without the ocultos", async () => {
    const list = await listarModelosAtivos(
      db([], { proposals: { modelos_ocultos: ["site_institucional", "automacao"] } }),
      "org-1",
    );
    expect(list).toHaveLength(6);
    expect(list.map((m) => m.slug)).not.toContain("site_institucional");
    expect(list.map((m) => m.slug)).toContain("ecommerce");
  });
});
