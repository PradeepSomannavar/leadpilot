import { describe, expect, it } from "vitest";

import { serializeSteps } from "./serialize";

const SENTINEL = "__SENTINELA_WOOCOMMERCE_42__";

describe("serializeSteps — D8 scope rule (external database records)", () => {
  it("crm_consultar_receita trace contains NO row or search values (sentinel)", () => {
    const steps = [
      {
        stepNumber: 1,
        toolCalls: [
          {
            toolName: "crm_consultar_receita",
            input: { acao: "executar", instancia_id: "inst-1", busca: { busca: SENTINEL, preco_max: 100 } },
          },
        ],
        toolResults: [
          {
            toolName: "crm_consultar_receita",
            output: {
              instancia: { id: "inst-1", receita: "woocommerce-produtos", rotulo: "Products" },
              colunas: ["id", "titulo", "preco"],
              linhas: [
                { id: "1", titulo: `Camisa ${SENTINEL}`, preco: 49.9 },
                { id: "2", titulo: "Calça", preco: 89.9 },
              ],
              linhas_devolvidas: 2,
              truncado: false,
            },
          },
        ],
      },
    ];

    const serialized = serializeSteps(steps);
    const json = JSON.stringify(serialized);


    expect(json).not.toContain(SENTINEL);
    expect(json).not.toContain("Camisa");
    expect(json).not.toContain("49.9");


    expect(json).toContain("busca");
    expect(json).not.toContain(SENTINEL);


    expect(json).toContain("linhas_devolvidas");
    expect(json).toContain("2");
    expect(json).toContain("colunas");
    expect(json).toContain("id");
    expect(json).toContain("titulo");
    expect(json).toContain("[{\"step\":1,\"tool_calls\":[{\"tool_name\":\"crm_consultar_receita\",\"args\":{\"acao\":\"executar\",\"instancia_id\":\"inst-1\",\"busca\":[\"busca\",\"preco_max\"]},\"result\":{\"instancia\":{\"id\":\"inst-1\",\"receita\":\"woocommerce-produtos\",\"rotulo\":\"Products\"},\"colunas\":[\"id\",\"titulo\",\"preco\"],\"linhas\":\"[2 items summarized by the trail]");
  });

  it("other tools still serialize results normally (tool-name-specific rule)", () => {
    const steps = [
      {
        stepNumber: 1,
        toolCalls: [{ toolName: "crm_query_external_data", input: { tabela: "clientes" } }],
        toolResults: [
          {
            toolName: "crm_query_external_data",
            output: { linhas: [{ id: "1", nome: "Ana" }], linhas_devolvidas: 1 },
          },
        ],
      },
    ];

    const serialized = serializeSteps(steps);
    const json = JSON.stringify(serialized);


    expect(json).toContain("Ana");
    expect(json).toContain("clientes");
  });
});
