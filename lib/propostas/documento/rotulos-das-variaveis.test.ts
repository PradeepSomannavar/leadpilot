import { describe, expect, it } from "vitest";

import { MODELOS_BASE } from "../modelos/catalogo-base";
import { extrairVariaveis } from "./variaveis";
import { ROTULO_DA_VARIAVEL, ondePreencher, rotuloDaVariavel, rotulosDoNegocio } from "./rotulos-das-variaveis";

describe("rótulos of the variáveis", () => {
  it("every variável usada pelos modelos of the plataforma tem name legível (varre, nãthe lista)", () => {
    const used = new Set(
      Object.values(MODELOS_BASE).flatMap((m) => m.sections.flatMap((s) => extrairVariaveis(s.body))),
    );
    const withoutName = [...used].filter((v) => !Object.hasOwn(ROTULO_DA_VARIAVEL, v));
    expect(withoutName).toEqual([]);

    expect(used.size).toBeGreaterThan(20);
  });

  it("variável desconhecida (model of the company) vira the último pedaçthe, legível", () => {
    expect(rotuloDaVariavel("scope.tipo_de_imovel")).toBe("Tipo de imovel");
    expect(rotuloDaVariavel("x")).toBe("X");
  });

  it("variável conhecida returns the name of the vocabulário", () => {
    expect(rotuloDaVariavel("scope.property_filters")).toBe("Property search filters");
  });

  it("diz where each variável if preenche", () => {
    expect(ondePreencher("project.objective")).toBe("briefing");
    expect(ondePreencher("client.company")).toBe("briefing");
    expect(ondePreencher("included.list")).toBe("briefing");
    expect(ondePreencher("schedule.estimated_days")).toBe("campo_prazo");
    expect(ondePreencher("investment.total_formatted")).toBe("itens");
    expect(ondePreencher("client.name")).toBe("contato");
    expect(ondePreencher("client.company_or_name")).toBe("contato");
    expect(ondePreencher("commercial_terms.validity_days")).toBe("sistema");
    expect(ondePreencher("approval.date")).toBe("sistema");
    expect(ondePreencher("numero")).toBe("sistema");
  });

  it("field of the funil homônimo of variável fixa nãthe troca the rótulo dela in the editor (doc 343)", () => {
    const labels = rotulosDoNegocio([
      { key: "titulo", label: "Título do anúncio" },
      { key: "endereco_do_imovel", label: "Endereço do imóvel" },
    ]);
    expect(labels["lead.titulo"]).toBe("Deal title");
    expect(labels["lead.endereco_do_imovel"]).toBe("Endereço do imóvel");
  });
});
