import { describe, expect, it } from "vitest";

import {
  MIN_SEARCH_LENGTH,
  isSearchWorthQuerying,
  normalizeSearchTerm,
} from "@/lib/inbox/termo-de-busca";

describe("the search term tolerates how people type", () => {
  it("simple space becomes wildcard", () => {
    expect(normalizeSearchTerm("Paulo Jr")).toBe("Paulo*Jr");
  });

  it("DOUBLE space does not become two wild cards or break", () => {
    expect(normalizeSearchTerm("Paulo  Lima")).toBe("Paulo*Lima");
  });

  it("comma and space together collapse into a single wildcard", () => {
    expect(normalizeSearchTerm("Paulo, Jr")).toBe("Paulo*Jr");
  });

  it("all three forms produce the SAME term, and it is the wildcard", () => {
    const a = normalizeSearchTerm("Paulo Jr");
    expect(normalizeSearchTerm("Paulo  Jr")).toBe(a);
    expect(normalizeSearchTerm("Paulo, Jr")).toBe(a);
    expect(normalizeSearchTerm("Paulo;Jr")).toBe(a);
    expect(a).toContain("*");
  });

  it("CONTROL: the term continues FILTERING — does not become a universal wildcard", () => {

    const s = normalizeSearchTerm("Paulo, Jr");
    expect(s).toContain("Paulo");
    expect(s).toContain("Jr");
    expect(s.replace(/\*/g, "").trim()).not.toBe("");
  });

  it("CONTROL: a single word does not win any wildcard", () => {
    expect(normalizeSearchTerm("Paulo")).toBe("Paulo");
  });

  it("edges are trimmed, they do not become wildcards", () => {
    expect(normalizeSearchTerm("  Paulo Jr  ")).toBe("Paulo*Jr");
  });
});

describe("term that has nothing left after normalization is not worth consulting", () => {
  it("Only punctuation is NOT worth a consultation, even if you exceed the minimum number of characters", () => {
    expect(", ,".length).toBeGreaterThan(MIN_SEARCH_LENGTH);
    expect(normalizeSearchTerm(", ,")).toBe("");
    expect(isSearchWorthQuerying(", ,")).toBe(false);
  });

  it("space alone is not worth consultation", () => {
    expect(isSearchWorthQuerying("     ")).toBe(false);
  });

  it("below the floor is not worth consultation", () => {
    expect(isSearchWorthQuerying("a")).toBe(false);
  });

  it("CONTROL: term of truth VALE consultation", () => {

    expect(isSearchWorthQuerying("Paulo Jr")).toBe(true);
    expect(isSearchWorthQuerying("ab")).toBe(true);
  });

  it("CONTROL: phone with score is still valid", () => {


    expect(isSearchWorthQuerying("(15) 99259-4261")).toBe(true);
    expect(isSearchWorthQuerying("+55 15 99259-4261")).toBe(true);
  });
});

describe("search term does not return the entire list through the parenthesis (#1895)", () => {
  it("'()' is NOT worth a query", () => {
    expect(isSearchWorthQuerying("()")).toBe(false);
  });

  it("open parenthesis is not worth consultation", () => {
    expect(isSearchWorthQuerying("((")).toBe(false);
    expect(isSearchWorthQuerying("(a")).toBe(false);
  });

  it("CONTROL: parenthesis with real content remains valid", () => {

    expect(isSearchWorthQuerying("paulo (jr)")).toBe(true);
    expect(isSearchWorthQuerying("(15) 99259")).toBe(true);
  });
});

describe("search term does not return the entire list by asterisk (#1935)", () => {
  it("'**' is NOT valid for consultation", () => {
    expect(isSearchWorthQuerying("**")).toBe(false);
  });

  it("asterisk with minimal content underneath is not valid", () => {
    expect(isSearchWorthQuerying("s*")).toBe(false);
    expect(isSearchWorthQuerying("*")).toBe(false);
  });

  it("CONTROL: name with real content remains valid", () => {

    expect(isSearchWorthQuerying("sabrina")).toBe(true);
    expect(isSearchWorthQuerying("paulo jr")).toBe(true);
  });
});
