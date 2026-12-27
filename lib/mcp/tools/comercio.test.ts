import { describe, expect, it } from "vitest";

import { crmSearchProducts } from "./comercio";
import type { McpContext } from "../types";


interface ResponseSearch {
  produtos: Array<{ preco: string }>;
}

function ctxWith(products: Array<Record<string, unknown>>): McpContext {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: async () => ({ data: products, error: null, count: products.length }),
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


/** O `Intl` emite NBSP (U+00A0) ou narrow NBSP (U+202F) entre símbolo e número. */
const withoutNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

const PRODUCT_MXN = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "IP15",
  nome: "iPhone 15",
  descricao: null,
  marca: null,
  categoria: null,
  preco_cents: 24990,
  moeda: "MXN",
  controla_estoque: false,
  quantidade: 0,
  ativo: true,
};

describe("crm_search_products — preçthe in the convençãthe of the moeda", () => {
  it("cota the preçthe in MXN how the comerciante mexicano lê, nãthe in pt-BR", async () => {
    const result = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxWith([PRODUCT_MXN]),
    )) as ResponseSearch;

    expect(result.produtos).toHaveLength(1);


    expect(result.produtos[0]!.preco).toBe("$249.90");
    expect(result.produtos[0]!.preco).not.toContain("MXN 249,90");
  });

  it("continues certo in BRL — the troca nãthe pode mudar what já funcionava", async () => {
    const result = (await crmSearchProducts.handler(
      { termo: "iphone", limite: 8, somente_disponiveis: true },
      ctxWith([{ ...PRODUCT_MXN, moeda: "BRL" }]),
    )) as ResponseSearch;

    expect(withoutNbsp(result.produtos[0]!.preco)).toBe("R$ 249,90");
  });
});
