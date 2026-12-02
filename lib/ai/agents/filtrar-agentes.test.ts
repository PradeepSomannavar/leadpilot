import { describe, expect, it } from "vitest";

import { filtrarAgentes } from "./filtrar-agentes";

const AGENTS = [
  { name: "Atendimento Pós-venda" },
  { name: "Pós Venda" },
  { name: "Suporte técnico" },
  { name: "Finance" },
];

const names = (term: string) => filtrarAgentes(AGENTS, term).map((a) => a.name);

describe("Agents: \"pos-venda\" finds \"Pós-venda\" (#4165)", () => {
  it("without accents, the accented agent stays in the list", () => {
    expect(names("pos-venda")).toEqual(["Atendimento Pós-venda"]);
  });

  it("uppercase without accents finds the space-separated variant", () => {
    expect(names("PÓS VENDA")).toEqual(["Pós Venda"]);
  });

  it("typing the accent yields the same result", () => {
    expect(names("pós-venda")).toEqual(["Atendimento Pós-venda"]);
  });

  it("a nonexistent term returns an empty list", () => {
    expect(names("juridico")).toEqual([]);
  });

  it("an empty term returns the whole list with the same reference", () => {
    expect(filtrarAgentes(AGENTS, "")).toBe(AGENTS);
    expect(filtrarAgentes(AGENTS, "   ")).toBe(AGENTS);
  });

  it("finds matches inside the name, not just at the start", () => {
    expect(names("venda")).toEqual(["Atendimento Pós-venda", "Pós Venda"]);
  });
});

const WITH_DESCRIPTION = [
  { name: "Kelly", description: "Retomada de pré-vendas por WhatsApp" },
  { name: "Suporte técnico", description: null },
  { name: "Finance", description: "Cobrança e segunda via de boleto" },
  { name: "Sem descrição" },
];

const foundItems = (term: string) => filtrarAgentes(WITH_DESCRIPTION, term).map((a) => a.name);

describe("Agents: the term also matches the description (#4593)", () => {
  it("a term present only in the description finds the agent", () => {
    expect(foundItems("boleto")).toEqual(["Finance"]);
  });

  it("description uses the same accent- and case-insensitive matching as the name", () => {
    expect(foundItems("pre-vendas")).toEqual(["Kelly"]);
    expect(foundItems("cobranca")).toEqual(["Finance"]);
    expect(foundItems("SEGUNDA VIA")).toEqual(["Finance"]);
  });

  it("a term present in the name still finds the agent", () => {
    expect(foundItems("kelly")).toEqual(["Kelly"]);
    expect(foundItems("financeiro")).toEqual(["Finance"]);
  });

  it("a nonexistent term returns an empty list", () => {
    expect(foundItems("juridico")).toEqual([]);
  });

  it("null or absent descriptions do not crash the function", () => {
    expect(() => filtrarAgentes(WITH_DESCRIPTION, "suporte")).not.toThrow();
    expect(foundItems("suporte")).toEqual(["Suporte técnico"]);
    expect(foundItems("sem descricao")).toEqual(["Sem descrição"]);
  });
});
