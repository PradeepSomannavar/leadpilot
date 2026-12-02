import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/external-db/acesso", () => ({ abrirAcesso: vi.fn() }));

import type { McpContext } from "@/lib/mcp/types";
import { crmConsultarReceita } from "./receitas-externas";

const CONNECTION = "11111111-1111-4111-8111-111111111111";
const INSTANCE = "55555555-5555-4555-8555-555555555555";

function ctxWith(recipes: unknown[]): McpContext {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { id: CONNECTION, db_type: "mysql", receitas: recipes }, error: null }),
  };
  return {
    organizationId: "org-1",
    role: "agent",
    actor: { type: "ai_agent", id: "a" },
    apiTokenId: "t",
    requestId: "r",
    supabase: {
      from: (table: string) => {
        if (table !== "external_db_connections") {
          throw new Error(`tabela inesperada: ${table}`);
        }
        return chain;
      },
    },
  } as unknown as McpContext;
}

describe("crm_consultar_receita listar: tipos of the parâmetros (Zod 4)", () => {
  it("woocommerce-produtos returns tipos reais of the parâmetros (NEVER 'unknown')", async () => {
    const ctx = ctxWith([
      {
        id: INSTANCE,
        receita: "woocommerce-produtos",
        rotulo: "WooCommerce store products",
        descricao: "",
        fixos: { prefixo: "wp_" },
        ativa: true,
      },
    ]);
    const r = (await crmConsultarReceita.handler({ acao: "listar", connection_id: CONNECTION }, ctx)) as {
      receitas: Array<{ parametrosDaBusca: { campos: Array<{ nome: string; tipo: string }> } }>;
    };
    const fields = Object.fromEntries(r.receitas[0]!.parametrosDaBusca.campos.map((c) => [c.nome, c.tipo]));
    expect(fields.termos).toBe("array");
    expect(fields.preco_max).toBe("number");
    expect(fields.so_em_estoque).toBe("boolean");
    expect(fields.limite).toBe("number");
    expect(Object.values(fields)).not.toContain("desconhecido");
  });
});

describe("crm_consultar_receita listar: the filtros of each instância", () => {
  it("the instância of the WordPress diz quais filtros aceita, the partir of the that foi mapeado", async () => {
    const ctx = ctxWith([
      {
        id: INSTANCE,
        receita: "wordpress-conteudo",
        rotulo: "Carros",
        descricao: "",
        fixos: {
          prefixo: "wp_",
          post_type: "veiculo",
          campos: [
            { chave: "ano", rotulo: "Ano", meta_key: "ano", tipo: "numero", filtro: "minimo" },
            { chave: "preco", rotulo: "Price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
            { chave: "cambio", rotulo: "Câmbio", meta_key: "cambio", tipo: "texto", filtro: "nenhum" },
          ],
          categorias: [
            {
              chave: "marca",
              rotulo: "Branding",
              taxonomia: "marca_veiculo",
              nivel: "qualquer",
              filtro: "contem",
            },
          ],
        },
        ativa: true,
      },
    ]);

    const r = (await crmConsultarReceita.handler({ acao: "listar", connection_id: CONNECTION }, ctx)) as {
      receitas: Array<{ filtros?: string }>;
    };

    const filters = r.receitas[0]!.filtros ?? "";
    expect(filters).toContain("available filters:");
    expect(filters).toContain("ano (Ano, mínimo)");
    expect(filters).toContain("preco (Preço, máximo)");
    expect(filters).toContain("marca (Marca, contém)");


    expect(filters).not.toContain("cambio");
  });

  it("the instância without none filtro diz isso (in vez of lista vazia)", async () => {
    const ctx = ctxWith([
      {
        id: INSTANCE,
        receita: "wordpress-conteudo",
        rotulo: "Content",
        descricao: "",
        fixos: {
          prefixo: "wp_",
          post_type: "imovel",
          campos: [
            { chave: "codigo", rotulo: "Code", meta_key: "codigo", tipo: "texto", filtro: "nenhum" },
          ],
          categorias: [],
        },
        ativa: true,
      },
    ]);

    const r = (await crmConsultarReceita.handler({ acao: "listar", connection_id: CONNECTION }, ctx)) as {
      receitas: Array<{ filtros?: string }>;
    };

    expect(r.receitas[0]!.filtros).toBe("available filters: no filter set up");
  });
});
