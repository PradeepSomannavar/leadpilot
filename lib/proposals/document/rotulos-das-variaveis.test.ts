import { describe, expect, it } from "vitest";

import { BASE_TEMPLATES } from "../templates/catalogo-base";
import { extractVariables } from "./variaveis";
import { VARIABLE_LABEL, fillLocation, variableLabel, dealLabels } from "./rotulos-das-variaveis";

describe("rótulos of the variáveis", () => {
  it("every variável usada pelos modelos of the plataforma tem name legível (varre, nãthe lista)", () => {
    const used = new Set(
      Object.values(BASE_TEMPLATES).flatMap((m) => m.sections.flatMap((s) => extractVariables(s.body))),
    );
    const withoutName = [...used].filter((v) => !Object.hasOwn(VARIABLE_LABEL, v));
    expect(withoutName).toEqual([]);

    expect(used.size).toBeGreaterThan(20);
  });

  it("variável desconhecida (model of the company) vira the último pedaçthe, legível", () => {
    expect(variableLabel("scope.tipo_de_imovel")).toBe("Tipo de imovel");
    expect(variableLabel("x")).toBe("X");
  });

  it("variável conhecida returns the name of the vocabulário", () => {
    expect(variableLabel("scope.property_filters")).toBe("Property search filters");
  });

  it("diz where each variável if preenche", () => {
    expect(fillLocation("project.objective")).toBe("briefing");
    expect(fillLocation("client.company")).toBe("briefing");
    expect(fillLocation("included.list")).toBe("briefing");
    expect(fillLocation("schedule.estimated_days")).toBe("campo_prazo");
    expect(fillLocation("investment.total_formatted")).toBe("itens");
    expect(fillLocation("client.name")).toBe("contato");
    expect(fillLocation("client.company_or_name")).toBe("contato");
    expect(fillLocation("commercial_terms.validity_days")).toBe("sistema");
    expect(fillLocation("approval.date")).toBe("sistema");
    expect(fillLocation("numero")).toBe("sistema");
  });

  it("field of the funil homônimo of variável fixa nãthe troca the rótulo dela in the editor (doc 343)", () => {
    const labels = dealLabels([
      { key: "titulo", label: "Título do anúncio" },
      { key: "endereco_do_imovel", label: "Endereço do imóvel" },
    ]);
    expect(labels["lead.titulo"]).toBe("Deal title");
    expect(labels["lead.endereco_do_imovel"]).toBe("Endereço do imóvel");
  });
});
