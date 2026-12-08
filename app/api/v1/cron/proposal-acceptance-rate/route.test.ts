import { describe, expect, it } from "vitest";
import { calculateAcceptanceRate, organizationsWithProposals } from "./route";

describe("calcularTaxaDeAceite", () => {
  it("3 accepted out of 10 decided (accepted+refused): 30%", () => {
    const proposals = [
      ...Array(3).fill({ status: "aceita" }),
      ...Array(7).fill({ status: "recusada" }),
      ...Array(2).fill({ status: "enviada" }), // not yet decided — excluded from the denominator
    ];
    expect(calculateAcceptanceRate(proposals as never)).toBe(0.3);
  });

  it("zero decided: null (not enough data, it is not zero)", () => {
    expect(calculateAcceptanceRate([{ status: "enviada" }] as never)).toBeNull();
  });

  it("a rate below the floor (30%) fires; above it, it does not", () => {
    expect(calculateAcceptanceRate(Array(2).fill({ status: "aceita" }).concat(Array(8).fill({ status: "recusada" })) as never)).toBeLessThan(0.3);
    expect(calculateAcceptanceRate(Array(8).fill({ status: "aceita" }).concat(Array(2).fill({ status: "recusada" })) as never)).toBeGreaterThan(0.3);
  });
});

describe("organizacoesComPropostas", () => {
  const orgs = [
    { id: "a", settings: { proposals: { enabled: true } } },
    { id: "b", settings: { proposals: { enabled: false } } },
    { id: "c", settings: null },
  ];
  it("only organizations with the capability on enter the run", () => {
    expect(organizationsWithProposals(orgs, ["propostas"])).toEqual(["a"]);
  });
  it("with the module off at the installation, none enters (doc 79)", () => {
    expect(organizationsWithProposals(orgs, [])).toEqual([]);
  });
});
