import { describe, expect, it } from "vitest";

import { leadLabels } from "./etiquetas-do-lead";

describe("etiquetasDoLead", () => {
  it("junta a etiqueta do negócio com a do contato — a da campanha não some", () => {
    expect(leadLabels(["vip"], ["dentista"])).toEqual(["vip", "dentista"]);
  });

  it("não repete a mesma etiqueta nas duas caixas", () => {
    expect(leadLabels(["dentista"], ["dentista"])).toEqual(["dentista"]);
  });

  it("card sem etiqueta e contato etiquetado pela campanha devolve a do contato", () => {
    expect(leadLabels([], ["dentista"])).toEqual(["dentista"]);
  });

  it("contato antigo sem `tags` não quebra nem inventa etiqueta", () => {
    expect(leadLabels(["vip"], null)).toEqual(["vip"]);
    expect(leadLabels(undefined, undefined)).toEqual([]);
    expect(leadLabels(null, [])).toEqual([]);
  });

  it("descarta vazio e o que não é texto em vez de propagar para a comparação", () => {
    expect(leadLabels([""], ["dentista", null as unknown as string])).toEqual(["dentista"]);
  });
});
