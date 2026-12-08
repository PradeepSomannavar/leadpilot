import { describe, expect, it } from "vitest";

import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";

describe("termSemAcento: the accent fold used by the in-memory comparison", () => {
  it("remove the accent and the box: 'Budget sent' becomes 'budget sent'", () => {
    expect(termWithoutAccents("Orçamento enviado")).toBe("orcamento enviado");
  });

  it("capital letter without accent is also doubled", () => {
    expect(termWithoutAccents("ORCAMENTO")).toBe("orcamento");
    expect(termWithoutAccents("Pode mandar o ORÇAMENTO?")).toBe("pode mandar o orcamento?");
  });

  it("ç, ã and á fall to c, a and a", () => {
    expect(termWithoutAccents("ç")).toBe("c");
    expect(termWithoutAccents("ã")).toBe("a");
    expect(termWithoutAccents("á")).toBe("a");
    expect(termWithoutAccents("Coração Ação")).toBe("coracao acao");
  });

  it("with accent and without accent give the SAME result", () => {
    expect(termWithoutAccents("orçamento")).toBe(termWithoutAccents("orcamento"));
    expect(termWithoutAccents("Orçamento enviado")).toBe(termWithoutAccents("orcamento enviado"));
  });

  it("empty string remains empty — the search floor is not bypassed here", () => {
    expect(termWithoutAccents("")).toBe("");
  });

  it("the two spellings are found in a search for `includes`, in BOTH directions", () => {
    const label = termWithoutAccents("Orçamento enviado");

    expect(label.includes(termWithoutAccents("orcamento"))).toBe(true);


    expect(label.includes(termWithoutAccents("orçamento"))).toBe(true);
    expect(termWithoutAccents("Pode mandar o orçamento?").includes(termWithoutAccents("orcamento"))).toBe(
      true,
    );
  });
});
