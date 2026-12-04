import { describe, expect, it } from "vitest";

import { corpoDaEdicao, rascunhoDaEdicao } from "@/lib/catalogo/edicao-do-produto";
import { lerPlanilha } from "@/lib/catalogo/planilha";
import { crmSearchProducts } from "@/lib/mcp/tools/comercio";
import type { McpContext } from "@/lib/mcp/types";
import { produtoCreateSchema, produtoPatchSchema, type Produto } from "@/lib/schemas/produtos";

const BASE = { codigo: "PRD-00001", nome: "iPhone 17 Pro Max", preco_cents: 999900 };

const PRODUCT: Produto = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "PRD-00001",
  nome: "iPhone 17 Pro Max",
  descricao: null,
  marca: "Apple",
  categoria: null,
  capacidade: "256GB",
  preco_cents: 999900,
  moeda: "BRL",
  custo_cents: null,
  controla_estoque: false,
  quantidade: 0,
  ativo: true,
  origem: "manual",
  imagem_url: null,
  fotos: [],
  updated_at: "2026-10-26T12:00:00Z",
};

function ctxWith(products: Array<Record<string, unknown>>, capacityEnabled = true): McpContext {
  const query = {
    select: () => query,
    eq: () => query,
    in: async () => ({ data: [], error: null }),
    limit: async () => ({ data: [], error: null }),
    order: () => query,
    range: async () => ({ data: products, error: null, count: products.length }),
    maybeSingle: async () => ({
      data: { settings: { catalogo: { capacidade: capacityEnabled } } },
      error: null,
    }),
  };
  return {
    organizationId: "22222222-2222-4222-8222-222222222222",
    role: "agent",
    actor: { type: "ai_agent", id: "run-1", agent_id: "agent-1" },
    apiTokenId: "33333333-3333-4333-8333-333333333333",
    requestId: "44444444-4444-4444-8444-444444444444",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: { from: () => query } as any,
  } as McpContext;
}

describe("capability — API schema", () => {
  it("accepts and trims capacity", () => {
    const r = produtoCreateSchema.safeParse({ ...BASE, capacidade: " 256GB " });
    expect(r.success && r.data.capacidade).toBe("256GB");
  });

  it("It is optional: without it the product is the same", () => {
    const r = produtoCreateSchema.safeParse(BASE);
    expect(r.success).toBe(true);
    expect(r.success && "capacidade" in r.data).toBe(false);
  });

  it("refuses more than 60 characters, in creation and PATCH", () => {
    expect(produtoCreateSchema.safeParse({ ...BASE, capacidade: "x".repeat(61) }).success).toBe(false);
    expect(produtoPatchSchema.safeParse({ capacidade: "x".repeat(61) }).success).toBe(false);
    expect(produtoPatchSchema.safeParse({ capacidade: "x".repeat(60) }).success).toBe(true);
  });
});

describe("capability — on-screen editing", () => {
  const t = (s: string) => s;

  it("only sends the capacity when it has changed, and clearing sends it empty", () => {
    const draft = rascunhoDaEdicao(PRODUCT);
    expect(draft.capacidade).toBe("256GB");
    expect(corpoDaEdicao(draft, PRODUCT, t)).toEqual({ corpo: {} });
    expect(corpoDaEdicao({ ...draft, capacidade: "512GB" }, PRODUCT, t)).toEqual({
      corpo: { capacidade: "512GB" },
    });
    expect(corpoDaEdicao({ ...draft, capacidade: "" }, PRODUCT, t)).toEqual({
      corpo: { capacidade: "" },
    });
  });
});

describe("capacity — spreadsheet", () => {
  const ENABLED = { capacidade: true };

  it("reads the column when it exists; empty cell becomes null", () => {
    const r = lerPlanilha("codigo,nome,preco,capacidade\nA,iPhone,10,256GB\nB,Capa,5,\n", undefined, ENABLED);
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos.map((p) => p.capacidade)).toEqual(["256GB", null]);
  });

  it("without the column, the key disappears — reimporting the old spreadsheet does not erase the capacity", () => {
    const r = lerPlanilha("codigo,nome,preco\nA,iPhone,10\n", undefined, ENABLED);
    if ("erro" in r) throw new Error(r.erro);
    expect("capacidade" in r.produtos[0]!).toBe(false);
  });

  it("disconnected in the company, the column is just a column that I didn't use", () => {
    const r = lerPlanilha("codigo,nome,preco,capacidade\nA,iPhone,10,256GB\n");
    if ("erro" in r) throw new Error(r.erro);
    expect("capacidade" in r.produtos[0]!).toBe(false);
    expect(r.colunasIgnoradas).toEqual(["capacidade"]);
  });

  it("60 characters enter integers; 61 refuse the line with the reason, without cutting", () => {
    const of60 = "x".repeat(60);
    const r = lerPlanilha(
      `codigo,nome,preco,capacidade\nA,iPhone,10,${of60}\nB,Capa,5,${of60}y\nC,Fone,7,1TB\n`,
      undefined,
      ENABLED,
    );
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos.map((p) => [p.codigo, p.capacidade])).toEqual([
      ["A", of60],
      ["C", "1TB"],
    ]);
    expect(r.erros).toEqual([{ linha: 3, motivo: "capacity longer than 60 characters" }]);
  });
});

describe("capacity — the agent sees", () => {
  it("returns the capacity and finds 256GB even without it in the name", async () => {
    const other = { ...PRODUCT, id: "55555555-5555-4555-8555-555555555555", capacidade: "512GB" };
    const result = (await crmSearchProducts.handler(
      { termo: "iphone 256gb", limite: 8, somente_disponiveis: true },
      ctxWith([{ ...PRODUCT }, other]),
    )) as { produtos: Array<{ capacidade?: string }> };

    expect(result.produtos.map((p) => p.capacidade)).toEqual(["256GB"]);
  });

  it("disconnected from the company, the value saved does not score or appear in the response", async () => {
    const r = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxWith([{ ...PRODUCT }], false),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(r.produtos[0]).not.toHaveProperty("capacidade");

    const byCapacity = (await crmSearchProducts.handler(
      { termo: "256gb", limite: 8, somente_disponiveis: true },
      ctxWith([{ ...PRODUCT }], false),
    )) as { produtos: Array<Record<string, unknown>> };
    expect(byCapacity.produtos).toEqual([]);
  });

  it("product without capacity does not win the field", async () => {
    const result = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxWith([{ ...PRODUCT, capacidade: null }]),
    )) as { produtos: Array<Record<string, unknown>> };

    expect(result.produtos[0]).not.toHaveProperty("capacidade");
  });
});
