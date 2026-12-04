import { describe, expect, it } from "vitest";

import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

describe("termSemAcento: the accent fold used by the in-memory comparison", () => {
  it("remove the accent and the box: 'Budget sent' becomes 'budget sent'", () => {
    expect(termoSemAcento("Orçamento enviado")).toBe("orcamento enviado");
  });

  it("capital letter without accent is also doubled", () => {
    expect(termoSemAcento("ORCAMENTO")).toBe("orcamento");
    expect(termoSemAcento("Pode mandar o ORÇAMENTO?")).toBe("pode mandar o orcamento?");
  });

  it("ç, ã and á fall to c, a and a", () => {
    expect(termoSemAcento("ç")).toBe("c");
    expect(termoSemAcento("ã")).toBe("a");
    expect(termoSemAcento("á")).toBe("a");
    expect(termoSemAcento("Coração Ação")).toBe("coracao acao");
  });

  it("with accent and without accent give the SAME result", () => {
    expect(termoSemAcento("orçamento")).toBe(termoSemAcento("orcamento"));
    expect(termoSemAcento("Orçamento enviado")).toBe(termoSemAcento("orcamento enviado"));
  });

  it("empty string remains empty — the search floor is not bypassed here", () => {
    expect(termoSemAcento("")).toBe("");
  });

  it("the two spellings are found in a search for `includes`, in BOTH directions", () => {
    const label = termoSemAcento("Orçamento enviado");

    expect(label.includes(termoSemAcento("orcamento"))).toBe(true);


    expect(label.includes(termoSemAcento("orçamento"))).toBe(true);
    expect(termoSemAcento("Pode mandar o orçamento?").includes(termoSemAcento("orcamento"))).toBe(
      true,
    );
  });
});
