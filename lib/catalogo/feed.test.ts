import { describe, expect, it } from "vitest";

import {
  MINIMO_PARA_O_TETO,
  type ProdutoDoCatalogo,
  planejarFeed,
  resumoDoPlano,
} from "@/lib/catalogo/feed";

const PHOTOS = [
  "https://cdn.revenda.example/fone-1.jpg",
  "https://cdn.revenda.example/fone-2.jpg",
];

const existing = (over: Partial<ProdutoDoCatalogo> = {}): ProdutoDoCatalogo => ({
  id: "p-existente",
  id_externo: "SKU-1",
  nome: "Fone Bluetooth",
  descricao: "Fone de ouvido sem fio",
  preco_cents: 100_000,
  fotos: null,
  quantidade: 0,
  ativo: true,
  ...over,
});

const feedOf = (items: unknown[]): string => JSON.stringify(items);

describe("planejarFeed: round plan", () => {
  it("creates new products, updates changes and disables products removed from the feed", () => {
    const feed = feedOf([

      { id: "SKU-1", nome: "Fone Bluetooth", preco: "1.200,00", descricao: "Fone de ouvido sem fio" },

      { id: "SKU-2", nome: "Carregador turbo", preco: 89.9 },
    ]);

    const result = planejarFeed({
      conteudo: feed,
      formato: "json",
      existentes: [
        existing(),

        existing({ id: "p-sumiu", id_externo: "SKU-9", nome: "Capa antiga" }),
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(resumoDoPlano(result.plano)).toMatchObject({
      criar: 1,
      atualizar: 1,
      desativar: 1,
      inalterados: 0,
      erros: 0,
    });
    expect(result.plano.criar[0]).toMatchObject({ id_externo: "SKU-2", preco_cents: 8_990 });
    expect(result.plano.atualizar[0]).toMatchObject({ id: "p-existente", id_externo: "SKU-1" });
    expect(result.plano.atualizar[0]!.campos.preco_cents).toBe(120_000);

    expect(result.plano.desativar[0]).toMatchObject({ id: "p-sumiu", id_externo: "SKU-9" });
  });

  it("rerunning the SAME feed creates, updates and disables nothing", () => {
    const feed = feedOf([
      { id: "SKU-1", nome: "Fone Bluetooth", preco: "1.200,00", descricao: "Fone de ouvido sem fio" },
      { id: "SKU-2", nome: "Carregador turbo", preco: 89.9 },
    ]);



    const result = planejarFeed({
      conteudo: feed,
      formato: "json",
      existentes: [
        existing({ preco_cents: 120_000 }),
        existing({ id: "p-novo", id_externo: "SKU-2", nome: "Carregador turbo", preco_cents: 8_990 }),
        existing({ id: "p-sumiu", id_externo: "SKU-9", nome: "Capa antiga", ativo: false }),
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(resumoDoPlano(result.plano)).toMatchObject({
      criar: 0,
      atualizar: 0,
      desativar: 0,
      erros: 0,
    });
  });

  it("repeated external ID in the feed: one enters, the other errors without duplication", () => {
    const result = planejarFeed({
      conteudo: feedOf([
        { id: "SKU-7", nome: "Película", preco: 19.9 },
        { id: "sku-7 ", nome: "Película (repetida)", preco: 29.9 },
      ]),
      formato: "json",
      existentes: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plano.criar).toHaveLength(1);
    expect(result.plano.criar[0]).toMatchObject({ id_externo: "SKU-7", preco_cents: 1_990 });
    expect(result.plano.errosPorItem).toHaveLength(1);
    expect(result.plano.errosPorItem[0]!.motivo).toContain("external id repeated in the feed (\"sku-7\") — only the first one counts");
  });

  it("missing external ID errors per item without aborting the round", () => {
    const result = planejarFeed({
      conteudo: feedOf([
        { nome: "Item sem código", preco: 10 },
        { id: "SKU-3", nome: "Cabo USB-C", preco: 25 },
      ]),
      formato: "json",
      existentes: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plano.criar).toHaveLength(1);
    expect(result.plano.criar[0]!.id_externo).toBe("SKU-3");
    expect(result.plano.errosPorItem).toHaveLength(1);
    expect(result.plano.errosPorItem[0]!.motivo).toContain("item without an external id — the feed needs an identifier column");
  });

  it("products with feed errors are NOT disabled because they remain in the feed", () => {
    const result = planejarFeed({
      conteudo: feedOf([{ id: "SKU-1", nome: "Fone Bluetooth", preco: "incompreensível" }]),
      formato: "json",
      existentes: [existing()],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plano.errosPorItem).toHaveLength(1);
    expect(result.plano.desativar).toHaveLength(0);
  });

  it("compares photos IN ORDER and prices in cents", () => {
    const feed = feedOf([{ id: "SKU-1", nome: "Fone Bluetooth", preco: "1.000,00", fotos: PHOTOS }]);

    const equal = planejarFeed({
      conteudo: feed,
      formato: "json",
      existentes: [existing({ fotos: PHOTOS })],
    });
    expect(equal.ok && equal.plano.atualizar).toHaveLength(0);

    const inverted = planejarFeed({
      conteudo: feed,
      formato: "json",
      existentes: [existing({ fotos: [...PHOTOS].reverse() })],
    });
    expect(inverted.ok && inverted.plano.atualizar).toHaveLength(1);
    expect(inverted.ok && inverted.plano.atualizar[0]!.mudou).toContain("fotos");
  });

  it("feeds without a photo column preserve screen-uploaded photos", () => {
    const result = planejarFeed({
      conteudo: feedOf([{ id: "SKU-1", nome: "Fone Bluetooth", preco: "1.000,00" }]),
      formato: "json",
      existentes: [existing({ fotos: PHOTOS })],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.atualizar).toHaveLength(0);
    expect(result.plano.inalterados).toBe(1);
  });

  it("reads CSV with column mapping", () => {
    const csv = [
      "codigo;nome;preco;fotos",
      "SKU-2;Carregador turbo;89,90;",
      "SKU-1;Fone Bluetooth;1.000,00;",
    ].join("\n");

    const result = planejarFeed({ conteudo: csv, formato: "csv", existentes: [existing()] });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(resumoDoPlano(result.plano)).toMatchObject({ criar: 1, atualizar: 0, inalterados: 1 });
  });

  it("unreadable feeds are rejected entirely, not treated as empty catalogs", () => {
    const result = planejarFeed({ conteudo: "{isto não é json", formato: "json", existentes: [] });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.motivo).toContain("JSON");
  });

  it("differently formatted equal prices remain the SAME price", () => {
    const result = planejarFeed({
      conteudo: feedOf([{ id: "SKU-1", nome: "Fone Bluetooth", preco: "R$ 1.000,00" }]),
      formato: "json",
      existentes: [existing()],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.atualizar).toHaveLength(0);
  });

  it("valid EMPTY feeds disable nothing", () => {
    const result = planejarFeed({
      conteudo: "[]",
      formato: "json",
      existentes: [existing(), existing({ id: "p-2", id_externo: "SKU-2", nome: "Cabo" })],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.desativar).toHaveLength(0);
    expect(result.plano.recusa).toContain("the feed didn't bring any recognizable item — no product was deactivated");
  });

  it("feeds with NO recognizable rows after ID-column renaming also disable nothing", () => {
    const result = planejarFeed({
      conteudo: feedOf([{ codigo_novo: "SKU-1", nome: "Fone", preco: 10 }]),
      formato: "json",
      existentes: [existing()],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.desativar).toHaveLength(0);
  });

  it("control: with ONE recognizable item, missing products are still disabled", () => {
    const result = planejarFeed({
      conteudo: feedOf([{ id: "SKU-1", nome: "Fone Bluetooth", preco: "1.000,00" }]),
      formato: "json",
      existentes: [existing(), existing({ id: "p-sumiu", id_externo: "SKU-9", nome: "Capa antiga" })],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.desativar.map((p) => p.id)).toEqual(["p-sumiu"]);
  });


  const catalog = (n: number) =>
    Array.from({ length: n }, (_, i) => existing({ id: `p-${i}`, id_externo: `SKU-${i}`, nome: `Item ${i}` }));
  const feedWith = (n: number) => feedOf(Array.from({ length: n }, (_, i) => ({ id: `SKU-${i}`, nome: `Item ${i}`, preco: "1.000,00" })));

  it("feeds disabling MORE than half (6 of 10) are rejected entirely", () => {
    expect(MINIMO_PARA_O_TETO).toBe(10);
    const result = planejarFeed({ conteudo: feedWith(4), formato: "json", existentes: catalog(10) });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plano.desativar).toHaveLength(0);
    expect(result.plano.recusa).toContain("6 of 10");
  });

  it("control: EXACTLY half (5 of 10) still disables", () => {
    const result = planejarFeed({ conteudo: feedWith(5), formato: "json", existentes: catalog(10) });

    expect(result.ok && result.plano.recusa).toBe(null);
    expect(result.ok && result.plano.desativar).toHaveLength(5);
  });

  it("below the minimum (3 of 4 active products), the rule does not apply: disables", () => {
    const result = planejarFeed({ conteudo: feedWith(1), formato: "json", existentes: catalog(4) });

    expect(result.ok && result.plano.recusa).toBe(null);
    expect(result.ok && result.plano.desativar).toHaveLength(3);
  });
});
