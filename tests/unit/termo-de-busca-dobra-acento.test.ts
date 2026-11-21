import { describe, expect, it } from "vitest";

import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

describe("termoSemAcento: a dobra de acento usada pela comparação em memória", () => {
  it("tira o acento e a caixa: 'Orçamento enviado' vira 'orcamento enviado'", () => {
    expect(termoSemAcento("Orçamento enviado")).toBe("orcamento enviado");
  });

  it("maiúscula sem acento também é dobrada", () => {
    expect(termoSemAcento("ORCAMENTO")).toBe("orcamento");
    expect(termoSemAcento("Pode mandar o ORÇAMENTO?")).toBe("pode mandar o orcamento?");
  });

  it("ç, ã e á caem para c, a e a", () => {
    expect(termoSemAcento("ç")).toBe("c");
    expect(termoSemAcento("ã")).toBe("a");
    expect(termoSemAcento("á")).toBe("a");
    expect(termoSemAcento("Coração Ação")).toBe("coracao acao");
  });

  it("com acento e sem acento dão o MESMO resultado", () => {
    expect(termoSemAcento("orçamento")).toBe(termoSemAcento("orcamento"));
    expect(termoSemAcento("Orçamento enviado")).toBe(termoSemAcento("orcamento enviado"));
  });

  it("string vazia continua vazia — o piso de busca não é burlado por aqui", () => {
    expect(termoSemAcento("")).toBe("");
  });

  it("as duas grafias se acham numa busca por `includes`, nos DOIS sentidos", () => {
    const etiqueta = termoSemAcento("Orçamento enviado");
    // Quem digita sem acento acha a etiqueta com acento…
    expect(etiqueta.includes(termoSemAcento("orcamento"))).toBe(true);
    // …e quem digita com acento continua achando (o caminho de antes não pode
    // ter sido perdido no conserto).
    expect(etiqueta.includes(termoSemAcento("orçamento"))).toBe(true);
    expect(termoSemAcento("Pode mandar o orçamento?").includes(termoSemAcento("orcamento"))).toBe(
      true,
    );
  });
});
