import { describe, expect, it } from "vitest";

import {
  PISO_DA_BUSCA,
  buscaValeConsulta,
  normalizarTermoDeBusca,
} from "@/lib/inbox/termo-de-busca";

describe("the search term tolerates how people type", () => {
  it("simple space becomes wildcard", () => {
    expect(normalizarTermoDeBusca("Paulo Jr")).toBe("Paulo*Jr");
  });

  it("DOUBLE space does not become two wild cards or break", () => {
    expect(normalizarTermoDeBusca("Paulo  Lima")).toBe("Paulo*Lima");
  });

  it("comma and space together collapse into a single wildcard", () => {
    expect(normalizarTermoDeBusca("Paulo, Jr")).toBe("Paulo*Jr");
  });

  it("all three forms produce the SAME term, and it is the wildcard", () => {
    const a = normalizarTermoDeBusca("Paulo Jr");
    expect(normalizarTermoDeBusca("Paulo  Jr")).toBe(a);
    expect(normalizarTermoDeBusca("Paulo, Jr")).toBe(a);
    expect(normalizarTermoDeBusca("Paulo;Jr")).toBe(a);
    expect(a).toContain("*");
  });

  it("CONTROL: the term continues FILTERING — does not become a universal wildcard", () => {

    const s = normalizarTermoDeBusca("Paulo, Jr");
    expect(s).toContain("Paulo");
    expect(s).toContain("Jr");
    expect(s.replace(/\*/g, "").trim()).not.toBe("");
  });

  it("CONTROL: a single word does not win any wildcard", () => {
    expect(normalizarTermoDeBusca("Paulo")).toBe("Paulo");
  });

  it("edges are trimmed, they do not become wildcards", () => {
    expect(normalizarTermoDeBusca("  Paulo Jr  ")).toBe("Paulo*Jr");
  });
});

describe("term that has nothing left after normalization is not worth consulting", () => {
  it("Only punctuation is NOT worth a consultation, even if you exceed the minimum number of characters", () => {
    expect(", ,".length).toBeGreaterThan(PISO_DA_BUSCA);
    expect(normalizarTermoDeBusca(", ,")).toBe("");
    expect(buscaValeConsulta(", ,")).toBe(false);
  });

  it("space alone is not worth consultation", () => {
    expect(buscaValeConsulta("     ")).toBe(false);
  });

  it("below the floor is not worth consultation", () => {
    expect(buscaValeConsulta("a")).toBe(false);
  });

  it("CONTROL: term of truth VALE consultation", () => {

    expect(buscaValeConsulta("Paulo Jr")).toBe(true);
    expect(buscaValeConsulta("ab")).toBe(true);
  });

  it("CONTROL: phone with score is still valid", () => {


    expect(buscaValeConsulta("(15) 99259-4261")).toBe(true);
    expect(buscaValeConsulta("+55 15 99259-4261")).toBe(true);
  });
});

describe("search term does not return the entire list through the parenthesis (#1895)", () => {
  it("'()' is NOT worth a query", () => {
    expect(buscaValeConsulta("()")).toBe(false);
  });

  it("open parenthesis is not worth consultation", () => {
    expect(buscaValeConsulta("((")).toBe(false);
    expect(buscaValeConsulta("(a")).toBe(false);
  });

  it("CONTROL: parenthesis with real content remains valid", () => {

    expect(buscaValeConsulta("paulo (jr)")).toBe(true);
    expect(buscaValeConsulta("(15) 99259")).toBe(true);
  });
});

describe("search term does not return the entire list by asterisk (#1935)", () => {
  it("'**' is NOT valid for consultation", () => {
    expect(buscaValeConsulta("**")).toBe(false);
  });

  it("asterisk with minimal content underneath is not valid", () => {
    expect(buscaValeConsulta("s*")).toBe(false);
    expect(buscaValeConsulta("*")).toBe(false);
  });

  it("CONTROL: name with real content remains valid", () => {

    expect(buscaValeConsulta("sabrina")).toBe(true);
    expect(buscaValeConsulta("paulo jr")).toBe(true);
  });
});
